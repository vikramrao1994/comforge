/**
 * Installs, inspects, checks and removes the hook that runs the tool-call policy in a client:
 *
 * - Claude Code: a `PreToolUse` entry in `.claude/settings.json` (or `.claude/settings.local.json`).
 * - Codex: a `PreToolUse` entry in the project's `.codex/hooks.json` (same JSON shape).
 * - OpenCode: a generated plugin `.opencode/plugins/comforge/index.ts`.
 *
 * Only what this module owns is ever changed: a hook whose command is exactly the canonical
 * `comforge-hook <client> …` invocation of the project's own installed executable, or a plugin
 * file that starts with Comforge's marker. Every other key, matcher, hook, plugin and setting is
 * preserved as it is, and nothing outside the repository (user, global or managed
 * configuration, a client's trust records) is ever written.
 *
 * Writes are planned first (nothing happens without `write`), refused on a malformed file,
 * refused when an owned entry would change unless `force`, and atomic (temporary file and
 * rename), so an interrupted write leaves the previous file.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyConsumer } from "../commands/consumer.ts";
import { fail } from "../errors.ts";
import type { HookClient } from "./clients.ts";
import { type McpIdentities, MODES, type Mode, NO_IDENTITIES, POLICY_VERSION } from "./policy.ts";
import { gitCommonDir, telemetryFile } from "./runtime.ts";

export const HOOK_SCOPES = ["project", "local"] as const;
export type HookScope = (typeof HOOK_SCOPES)[number];

export const HOOK_BIN = path.join("node_modules", ".bin", "comforge-hook");
export const HOOK_TIMEOUT_SECONDS = 10;

/** The tools the policy reads, per command-hook client: shell, file edits and every MCP tool. */
export const HOOK_MATCHER = "Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*";
export const CODEX_HOOK_MATCHER = "Bash|apply_patch|Edit|Write|mcp__.*";

export const OPENCODE_PLUGIN = path.join(".opencode", "plugins", "comforge", "index.ts");
const OPENCODE_MARKER = "// comforge-opencode-plugin/v1";
const SERVER_ARG = "[A-Za-z0-9][A-Za-z0-9_.-]{0,63}";
const TDD_ARG = "(?: --tdd-mode (?:off|observe|enforce))?";

/** ` --tdd-mode MODE` when the TDD rules have their own mode; nothing when they follow `--mode`. */
const tddArg = (tddMode: Mode | undefined) =>
  tddMode === undefined ? "" : ` --tdd-mode ${tddMode}`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const serverArgs = (servers: McpIdentities) =>
  [
    ...servers.github.map((s) => ` --github-server ${s}`),
    ...servers.other.map((s) => ` --other-server ${s}`),
  ].join("");

/** A command hook client: where its entry lives and what its canonical entry is. */
interface CommandClient {
  client: "claude-code" | "codex";
  settings: (scope: HookScope) => string;
  scopes: readonly HookScope[];
  matcher: string;
  prefix: string;
  owned: RegExp;
}

const COMMAND_CLIENTS: Record<"claude-code" | "codex", CommandClient> = {
  "claude-code": {
    client: "claude-code",
    settings: (scope) =>
      path.join(".claude", scope === "local" ? "settings.local.json" : "settings.json"),
    scopes: HOOK_SCOPES,
    matcher: HOOK_MATCHER,
    prefix: `"$CLAUDE_PROJECT_DIR"/node_modules/.bin/comforge-hook claude-code`,
    owned: new RegExp(
      `^"\\$CLAUDE_PROJECT_DIR"/node_modules/\\.bin/comforge-hook claude-code --mode (?:off|observe|enforce)${TDD_ARG}(?: --fail-closed)?(?: --(?:github|other)-server ${SERVER_ARG})*$`,
    ),
  },
  // Codex has no project-directory variable and runs a hook through the shell from the session's
  // working directory, so the project's executable is found from the working tree's root.
  codex: {
    client: "codex",
    settings: () => path.join(".codex", "hooks.json"),
    scopes: ["project"],
    matcher: CODEX_HOOK_MATCHER,
    prefix: `"$(git rev-parse --show-toplevel)"/node_modules/.bin/comforge-hook codex`,
    owned: new RegExp(
      `^"\\$\\(git rev-parse --show-toplevel\\)"/node_modules/\\.bin/comforge-hook codex --mode (?:off|observe|enforce)${TDD_ARG}(?: --fail-closed)?(?: --(?:github|other)-server ${SERVER_ARG})*$`,
    ),
  },
};

export function hookCommand(
  mode: Mode,
  failClosed: boolean,
  client: "claude-code" | "codex" = "claude-code",
  servers: McpIdentities = NO_IDENTITIES,
  tddMode?: Mode,
): string {
  return `${COMMAND_CLIENTS[client].prefix} --mode ${mode}${tddArg(tddMode)}${failClosed ? " --fail-closed" : ""}${serverArgs(servers)}`;
}

export function hookEntry(
  mode: Mode,
  failClosed: boolean,
  client: "claude-code" | "codex" = "claude-code",
  servers: McpIdentities = NO_IDENTITIES,
  tddMode?: Mode,
): Record<string, unknown> {
  return {
    type: "command",
    command: hookCommand(mode, failClosed, client, servers, tddMode),
    timeout: HOOK_TIMEOUT_SECONDS,
    // Block the call when the hook times out, crashes or is missing, where the host honours it
    // (Claude Code 2.1.295+; Codex reads the same field).
    ...(failClosed ? { onFailure: "block" } : {}),
  };
}

export interface OwnedHook {
  matcher: string;
  command: string;
  mode: Mode | "unknown";
  /** The TDD rules' own mode (`--tdd-mode`); absent: they follow `mode`. */
  tddMode?: Mode;
  failClosed: boolean;
  servers: McpIdentities;
  onFailure: string | null;
  canonical: boolean;
}

function readSettings(abs: string, rel: string): Record<string, unknown> | null {
  if (!existsSync(abs)) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(abs, "utf8"));
  } catch {
    return fail("config-invalid", `${rel} is not valid JSON; nothing was changed`);
  }
  if (!isRecord(doc))
    return fail("config-invalid", `${rel} is not a JSON object; nothing was changed`);
  if (doc.hooks !== undefined && !isRecord(doc.hooks))
    return fail("config-invalid", `${rel}: hooks is not an object; nothing was changed`);
  const pre = isRecord(doc.hooks) ? doc.hooks.PreToolUse : undefined;
  if (pre !== undefined && !Array.isArray(pre))
    return fail("config-invalid", `${rel}: hooks.PreToolUse is not a list; nothing was changed`);
  return doc;
}

function parseOwnedCommand(command: string): {
  mode: Mode | "unknown";
  tddMode?: Mode;
  failClosed: boolean;
  servers: McpIdentities;
} {
  const m = /\s--mode[ =](\w+)/.exec(command);
  const mode = MODES.find((x) => x === m?.[1]) ?? "unknown";
  const t = /\s--tdd-mode[ =](\w+)/.exec(command);
  const tddMode = MODES.find((x) => x === t?.[1]);
  const github = [...command.matchAll(/--github-server (\S+)/g)].map((x) => x[1] as string);
  const other = [...command.matchAll(/--other-server (\S+)/g)].map((x) => x[1] as string);
  return {
    mode,
    ...(tddMode !== undefined ? { tddMode } : {}),
    failClosed: /\s--fail-closed(?:\s|$)/.test(command),
    servers: { github, other },
  };
}

function ownedHooks(doc: Record<string, unknown> | null, c: CommandClient): OwnedHook[] {
  const out: OwnedHook[] = [];
  const pre = isRecord(doc?.hooks) ? (doc.hooks as Record<string, unknown>).PreToolUse : undefined;
  for (const group of Array.isArray(pre) ? pre : []) {
    if (!isRecord(group) || !Array.isArray(group.hooks)) continue;
    for (const h of group.hooks)
      if (isRecord(h) && typeof h.command === "string" && c.owned.test(h.command)) {
        const parsed = parseOwnedCommand(h.command);
        out.push({
          matcher: typeof group.matcher === "string" ? group.matcher : "",
          command: h.command,
          ...parsed,
          onFailure: typeof h.onFailure === "string" ? h.onFailure : null,
          canonical:
            parsed.mode !== "unknown" &&
            group.matcher === c.matcher &&
            JSON.stringify(h) ===
              JSON.stringify(
                hookEntry(parsed.mode, parsed.failClosed, c.client, parsed.servers, parsed.tddMode),
              ),
        });
      }
  }
  return out;
}

/** Removes owned hooks; drops a matcher group only when owned hooks were all it held. */
function withoutOwned(doc: Record<string, unknown>, c: CommandClient): Record<string, unknown> {
  if (!isRecord(doc.hooks) || !Array.isArray(doc.hooks.PreToolUse)) return doc;
  const groups: unknown[] = [];
  for (const group of doc.hooks.PreToolUse) {
    if (!isRecord(group) || !Array.isArray(group.hooks)) {
      groups.push(group);
      continue;
    }
    const kept = group.hooks.filter(
      (h) => !(isRecord(h) && typeof h.command === "string" && c.owned.test(h.command)),
    );
    if (kept.length === group.hooks.length) groups.push(group);
    else if (kept.length > 0) groups.push({ ...group, hooks: kept });
  }
  const hooks: Record<string, unknown> = { ...doc.hooks };
  if (groups.length > 0) hooks.PreToolUse = groups;
  else delete hooks.PreToolUse;
  const next: Record<string, unknown> = { ...doc };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

function withHook(
  doc: Record<string, unknown>,
  c: CommandClient,
  mode: Mode,
  failClosed: boolean,
  servers: McpIdentities,
  tddMode?: Mode,
) {
  const base = withoutOwned(doc, c);
  const hooks = isRecord(base.hooks) ? { ...base.hooks } : {};
  const pre = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse] : [];
  pre.push({
    matcher: c.matcher,
    hooks: [hookEntry(mode, failClosed, c.client, servers, tddMode)],
  });
  return { ...base, hooks: { ...hooks, PreToolUse: pre } };
}

/**
 * `rel` under `root` as the file system resolves it, refused when a symlinked file or directory
 * (`.codex` linked to `~/.codex`) would take the write outside the repository: an install never
 * changes user, global or another repository's configuration.
 */
export function insideRepository(root: string, rel: string): string {
  const base = realpathSync(root);
  let existing = path.resolve(root, rel);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    rest.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const resolved = path.join(realpathSync(existing), ...rest);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`))
    fail(
      "policy-denied",
      `${rel} resolves outside the repository (a symlink); nothing was written there`,
    );
  return resolved;
}

/** Writes through a temporary file in the same directory and a rename. */
function atomicWrite(root: string, rel: string, text: string): void {
  // A symlinked settings file (dotfiles) inside the repository is written through to its target.
  const abs = insideRepository(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.comforge-${process.pid}.tmp`;
  const mode = existsSync(abs) ? statSync(abs).mode & 0o777 : 0o644;
  try {
    writeFileSync(tmp, text, { mode });
    renameSync(tmp, abs);
  } catch (error) {
    rmSync(tmp, { force: true });
    fail("io", `could not write ${path.basename(abs)}; the previous file is unchanged`, {
      error: String((error as Error).message).slice(0, 200),
    });
  }
}

export interface HookExecutable {
  command: string;
  version: string;
  verifiedBy: "consumer-verify" | "installed-version";
}

const ADAPTER_EXPORT = "./hooks/opencode";

/**
 * The evaluator a hook may run: the project's own installed `@comforge/cli`, pinned exactly and
 * installed at that version (and passing `comforge consumer verify` when the project keeps a
 * record). Never a download, never a path an agent passes in. For OpenCode the installed
 * version must also export the in-process adapter the plugin imports.
 */
export function pinnedHookExecutable(
  root: string,
  client: HookClient = "claude-code",
): HookExecutable {
  const name = "@comforge/cli";
  let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  } catch {
    return fail(
      "config-invalid",
      "--hooks needs the project's package.json with @comforge/cli in it",
    );
  }
  const spec = manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
  if (!spec)
    fail("config-invalid", `--hooks needs ${name} as a project dependency`, {
      run: "npm install --save-dev --save-exact @comforge/cli@<version>",
    });
  if (!/^\d+\.\d+\.\d+$/.test(spec as string))
    fail("policy-denied", `${name} must be pinned to an exact version, not "${spec}"`);
  const installedFile = path.join(root, "node_modules", "@comforge", "cli", "package.json");
  let installed: { version?: string; exports?: Record<string, unknown> } | undefined;
  try {
    installed = existsSync(installedFile)
      ? (JSON.parse(readFileSync(installedFile, "utf8")) as typeof installed)
      : undefined;
  } catch {
    fail(
      "config-invalid",
      `${installedFile} is not readable JSON; reinstall the project's dependencies`,
    );
  }
  if (installed?.version !== spec)
    fail(
      "policy-denied",
      `${name} ${spec} is pinned but ${installed?.version ?? "nothing"} is installed`,
      { run: "a frozen install (npm ci, or bun install --frozen-lockfile)" },
    );
  if (!existsSync(path.join(root, HOOK_BIN)))
    fail(
      "policy-denied",
      `${HOOK_BIN} is missing: ${name} ${spec} predates hooks, or the install is incomplete`,
    );
  if (client === "opencode" && installed?.exports?.[ADAPTER_EXPORT] === undefined)
    fail(
      "policy-denied",
      `${name} ${spec} has no OpenCode adapter (${ADAPTER_EXPORT}); pin a version that has it`,
    );
  let verifiedBy: HookExecutable["verifiedBy"] = "installed-version";
  if (existsSync(path.join(root, "comforge.consumer.json"))) {
    const v = verifyConsumer(root);
    const failed = v.checks.filter((c) => !c.pass && (c.package === name || c.package === "*"));
    if (failed.length > 0)
      fail("policy-denied", "comforge consumer verify fails for @comforge/cli", {
        checks: failed.slice(0, 10),
      });
    verifiedBy = "consumer-verify";
  }
  return {
    command: client === "opencode" ? `${name}${ADAPTER_EXPORT.slice(1)}` : HOOK_BIN,
    version: spec as string,
    verifiedBy,
  };
}

// ---------------------------------------------------------------- OpenCode plugin

/**
 * The generated OpenCode plugin: registers the policy on `execute.before`, then loads the
 * project's installed adapter. A plugin that fails to load is skipped by OpenCode (fail-open),
 * so the hook is registered before the import: when the adapter cannot be loaded, a fail-closed
 * plugin blocks every call it would have checked instead of disappearing.
 */
/**
 * The modules the generated plugin loads at run time: OpenCode's plugin SDK (resolved by OpenCode,
 * not a dependency of this package) and the project's own installed adapter. Interpolated, so this
 * source names them as data, not as imports of its own.
 */
const OPENCODE_SDK = "@opencode/plugin";
const ADAPTER_MODULE = "@comforge/cli/hooks/opencode";

export function openCodePluginSource(
  mode: Mode,
  failClosed: boolean,
  servers: McpIdentities = NO_IDENTITIES,
  tddMode?: Mode,
): string {
  const options = JSON.stringify({
    mode,
    ...(tddMode !== undefined ? { tddMode } : {}),
    failClosed,
    githubServers: servers.github,
    otherServers: servers.other,
  });
  return `${OPENCODE_MARKER}
// Generated by \`comforge agent install --client opencode --hooks\`. Comforge owns this file:
// change it with that command (or \`comforge agent hooks uninstall --client opencode\`), not by hand.
import { Plugin } from ${JSON.stringify(OPENCODE_SDK)}

const options = ${options}
const projectDir = decodeURIComponent(new URL("../../../", import.meta.url).pathname).replace(/\\/$/, "")
const UNCHECKED = new Set(["read", "list", "glob", "grep", "webfetch", "websearch", "todowrite", "todoread", "question", "skill", "subagent", "task", "execute", "lsp", "plan"])

export default Plugin.define({
  id: "comforge",
  async setup(ctx) {
    let check = null
    let unavailable = null
    // The configured MCP server names, so a tool name resolves to its real server. Refreshed in
    // the background (the handler stays synchronous); until the first list, names resolve by
    // name alone. Nothing here may throw out of setup or the handler: OpenCode skips a plugin
    // whose setup fails, which would leave every call unchecked; so the hook registers first.
    let configured
    let listing = false
    const refresh = () => {
      if (listing) return
      listing = true
      new Promise((resolve) => resolve(ctx.mcp.list()))
        .then((out) => {
          const list = Array.isArray(out) ? out : (out?.servers ?? out?.data)
          configured = Array.isArray(list)
            ? list.map((s) => (typeof s === "string" ? s : s?.name)).filter((n) => typeof n === "string")
            : undefined
        })
        .catch(() => {})
        .finally(() => { listing = false })
    }
    ctx.tool.hook("execute.before", (event) => {
      try { refresh() } catch {}
      if (check) return check(event, configured)
      if (options.failClosed && !UNCHECKED.has(event.tool))
        throw new Error(\`Comforge tool-call policy is unavailable (\${unavailable ?? "not loaded"}); blocked because the plugin is fail-closed.\`)
    })
    try { refresh() } catch {}
    try {
      const adapter = await import(${JSON.stringify(ADAPTER_MODULE)})
      check = adapter.createOpenCodeHook(options, projectDir)
    } catch (error) {
      unavailable = String(error?.message ?? error).slice(0, 200)
      console.warn(\`comforge: the tool-call policy did not load: \${unavailable}\`)
    }
  },
})
`;
}

interface PluginState {
  exists: boolean;
  owned: boolean;
  canonical: boolean;
  mode: Mode | "unknown";
  tddMode?: Mode;
  failClosed: boolean;
  servers: McpIdentities;
}

function readPlugin(root: string): PluginState {
  const abs = path.join(root, OPENCODE_PLUGIN);
  const none: PluginState = {
    exists: false,
    owned: false,
    canonical: false,
    mode: "unknown",
    failClosed: false,
    servers: NO_IDENTITIES,
  };
  if (!existsSync(abs)) return none;
  const text = readFileSync(abs, "utf8");
  if (!text.startsWith(OPENCODE_MARKER)) return { ...none, exists: true };
  const m = /^const options = (\{.*\})$/m.exec(text);
  let o: Record<string, unknown> = {};
  try {
    o = m ? (JSON.parse(m[1] as string) as Record<string, unknown>) : {};
  } catch {}
  const mode = MODES.find((x) => x === o.mode) ?? "unknown";
  const tddMode = MODES.find((x) => x === o.tddMode);
  const failClosed = o.failClosed === true;
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const servers = { github: list(o.githubServers), other: list(o.otherServers) };
  return {
    exists: true,
    owned: true,
    canonical:
      mode !== "unknown" && text === openCodePluginSource(mode, failClosed, servers, tddMode),
    mode,
    ...(tddMode !== undefined ? { tddMode } : {}),
    failClosed,
    servers,
  };
}

// ---------------------------------------------------------------- install

export interface HookInstallPlan {
  client: HookClient;
  path: string;
  scope: HookScope;
  action: "create" | "merge" | "replace" | "unchanged";
  mode: Mode;
  /** Present only when the TDD rules run under their own mode (`--tdd-mode`). */
  tddMode?: Mode;
  /** The modes in effect: the general rules, and the TDD rules (`tddMode`, else `mode`). */
  effective: { general: Mode; tdd: Mode };
  failClosed: boolean;
  servers: McpIdentities;
  entry: { matcher: string; hooks: Record<string, unknown>[] } | { plugin: string };
  executable: HookExecutable;
  preserved: { otherPreToolUseGroups: number; otherKeys: string[] };
  /** What the client still needs from its user before the hook runs. */
  activation: string[];
  text: string | null;
}

export interface HookInstallOptions {
  client?: HookClient;
  scope: HookScope;
  mode: Mode;
  /** The TDD rules' own mode; omitted, they follow `mode` (the entry stays as before). */
  tddMode?: Mode;
  failClosed: boolean;
  force: boolean;
  servers?: McpIdentities;
}

const ACTIVATION: Record<HookClient, string[]> = {
  "claude-code": [],
  codex: [
    "Codex runs a project hook only in a trusted project and after you review it: start `codex` in the repository and approve the comforge-hook entry when Codex lists hooks to review (until then Codex skips it without a warning). Comforge never records that approval for you.",
  ],
  opencode: [
    "OpenCode loads project plugins at startup: restart OpenCode (and its background service, `opencode service restart`) in the repository; `opencode plugin list` shows comforge.",
  ],
};

function validateServers(servers: McpIdentities): McpIdentities {
  const ok = new RegExp(`^${SERVER_ARG}$`);
  for (const s of [...servers.github, ...servers.other])
    if (!ok.test(s)) fail("usage", `"${s.slice(0, 40)}" is not an MCP server name`);
  if (servers.github.some((g) => servers.other.includes(g)))
    fail("usage", "a server cannot be both a GitHub server and an other server");
  return { github: [...servers.github], other: [...servers.other] };
}

export function planHookInstall(root: string, o: HookInstallOptions): HookInstallPlan {
  const client = o.client ?? "claude-code";
  if (o.failClosed && o.mode !== "enforce" && o.tddMode !== "enforce")
    fail("usage", "--fail-closed applies to --mode enforce or --tdd-mode enforce only");
  const tddMode = o.tddMode;
  const modes = {
    mode: o.mode,
    ...(tddMode !== undefined ? { tddMode } : {}),
    effective: { general: o.mode, tdd: tddMode ?? o.mode },
  };
  const servers = validateServers(o.servers ?? NO_IDENTITIES);
  const executable = pinnedHookExecutable(root, client);
  if (client === "opencode") {
    if (o.scope !== "project") fail("usage", "OpenCode hooks are installed in the project only");
    const state = readPlugin(root);
    const text = openCodePluginSource(o.mode, o.failClosed, servers, tddMode);
    const wanted =
      state.canonical && readFileSync(path.join(root, OPENCODE_PLUGIN), "utf8") === text;
    if (state.exists && !wanted && !o.force)
      fail(
        "would-overwrite",
        state.owned
          ? `${OPENCODE_PLUGIN} already holds a different comforge plugin; rerun with --force to replace it`
          : `${OPENCODE_PLUGIN} exists and is not Comforge's; move it, or rerun with --force to replace it`,
        { existing: { owned: state.owned, canonical: state.canonical, mode: state.mode } },
      );
    if (!wanted) insideRepository(root, OPENCODE_PLUGIN);
    return {
      client,
      path: OPENCODE_PLUGIN,
      scope: "project",
      action: wanted ? "unchanged" : state.exists ? "replace" : "create",
      ...modes,
      failClosed: o.failClosed,
      servers,
      entry: { plugin: OPENCODE_PLUGIN },
      executable,
      preserved: { otherPreToolUseGroups: 0, otherKeys: [] },
      activation: ACTIVATION.opencode,
      text: wanted ? null : text,
    };
  }
  const c = COMMAND_CLIENTS[client];
  if (!c.scopes.includes(o.scope))
    fail("usage", `${client} hooks take --scope ${c.scopes.join(" or ")}`);
  const rel = c.settings(o.scope);
  const abs = path.join(root, rel);
  const doc = readSettings(abs, rel);
  const owned = ownedHooks(doc, c);
  const wanted =
    owned.length === 1 &&
    owned[0]?.canonical &&
    owned[0].mode === o.mode &&
    owned[0].tddMode === tddMode &&
    owned[0].failClosed === o.failClosed &&
    JSON.stringify(owned[0].servers) === JSON.stringify(servers);
  if (owned.length > 0 && !wanted && !o.force)
    fail(
      "would-overwrite",
      `${rel} already has a different comforge-hook entry; rerun with --force to replace it`,
      {
        existing: owned.map((h) => ({
          mode: h.mode,
          ...(h.tddMode !== undefined ? { tddMode: h.tddMode } : {}),
          failClosed: h.failClosed,
          canonical: h.canonical,
        })),
      },
    );
  if (!wanted) insideRepository(root, rel);
  const next = withHook(doc ?? {}, c, o.mode, o.failClosed, servers, tddMode);
  const pre = (
    doc && isRecord(doc.hooks) && Array.isArray(doc.hooks.PreToolUse) ? doc.hooks.PreToolUse : []
  ) as unknown[];
  return {
    client,
    path: rel,
    scope: o.scope,
    action: wanted ? "unchanged" : doc === null ? "create" : owned.length > 0 ? "replace" : "merge",
    ...modes,
    failClosed: o.failClosed,
    servers,
    entry: {
      matcher: c.matcher,
      hooks: [hookEntry(o.mode, o.failClosed, client, servers, tddMode)],
    },
    executable,
    preserved: {
      otherPreToolUseGroups: pre.length - (owned.length > 0 ? 1 : 0),
      otherKeys: Object.keys(doc ?? {}).filter((k) => k !== "hooks"),
    },
    activation: ACTIVATION[client],
    text: wanted ? null : `${JSON.stringify(next, null, 2)}\n`,
  };
}

export function applyHookInstall(root: string, plan: HookInstallPlan): void {
  if (plan.text !== null) atomicWrite(root, plan.path, plan.text);
}

export const MODE_NOTES: Record<Mode, string> = {
  off: "the hook runs but decides nothing",
  observe:
    "never denies; records each decision (redacted: rule, tool, a short hash) in the repository's Git directory for `comforge agent hooks status`",
  enforce:
    "denies the governed calls it recognises before they run, with guidance; everything else continues to the client's own permission checks",
};

// ---------------------------------------------------------------- uninstall

export function hooksUninstall(
  root: string,
  o: { client?: HookClient; scope: HookScope; write: boolean; force?: boolean },
) {
  const client = o.client ?? "claude-code";
  if (client === "opencode") {
    const state = readPlugin(root);
    const abs = path.join(root, OPENCODE_PLUGIN);
    if (state.exists && !state.owned)
      fail("would-overwrite", `${OPENCODE_PLUGIN} is not Comforge's; nothing was removed`);
    if (state.exists && !state.canonical && !o.force)
      fail(
        "would-overwrite",
        `${OPENCODE_PLUGIN} was changed after Comforge wrote it; rerun with --force to remove it`,
      );
    const action = state.exists ? "remove" : "unchanged";
    if (o.write && state.exists) {
      rmSync(insideRepository(root, OPENCODE_PLUGIN));
      // Drop the plugin directories only when this file was all they held.
      for (const dir of [path.dirname(abs), path.dirname(path.dirname(abs))])
        try {
          if (readdirSync(dir).length === 0) rmdirSync(dir);
        } catch {}
    }
    return {
      schema: "comforge-agent-hooks-uninstall/v1",
      client,
      path: OPENCODE_PLUGIN,
      scope: "project",
      action,
      removed: state.exists ? [{ plugin: OPENCODE_PLUGIN, mode: state.mode }] : [],
      written: o.write && action === "remove",
      next: o.write || action === "unchanged" ? [] : ["rerun with --write to remove the plugin"],
    };
  }
  const c = COMMAND_CLIENTS[client];
  if (!c.scopes.includes(o.scope))
    fail("usage", `${client} hooks take --scope ${c.scopes.join(" or ")}`);
  const rel = c.settings(o.scope);
  const abs = path.join(root, rel);
  const doc = readSettings(abs, rel);
  const owned = ownedHooks(doc, c);
  const action = owned.length === 0 ? "unchanged" : "remove";
  if (o.write && doc && owned.length > 0)
    atomicWrite(root, rel, `${JSON.stringify(withoutOwned(doc, c), null, 2)}\n`);
  return {
    schema: "comforge-agent-hooks-uninstall/v1",
    ...(client === "claude-code" ? {} : { client }),
    path: rel,
    scope: o.scope,
    action,
    removed: owned.map((h) => ({ matcher: h.matcher, mode: h.mode })),
    written: o.write && action === "remove",
    next: o.write || action === "unchanged" ? [] : ["rerun with --write to remove the entries"],
  };
}

// ---------------------------------------------------------------- status

function telemetrySummary(root: string, client: HookClient) {
  const common = gitCommonDir(root);
  if (!common) return null;
  const file = telemetryFile(common);
  if (!existsSync(file))
    return { file: path.relative(root, file), entries: 0, byDecision: {}, byCode: {} };
  const byDecision: Record<string, number> = {};
  const byCode: Record<string, number> = {};
  const ms: number[] = [];
  let entries = 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const e = JSON.parse(line) as {
        client?: string;
        decision?: string;
        code?: string;
        ms?: number;
      };
      if ((e.client ?? "claude-code") !== client) continue;
      entries++;
      byDecision[e.decision ?? "?"] = (byDecision[e.decision ?? "?"] ?? 0) + 1;
      if (e.code) byCode[e.code] = (byCode[e.code] ?? 0) + 1;
      if (typeof e.ms === "number") ms.push(e.ms);
    } catch {}
  }
  ms.sort((a, b) => a - b);
  const q = (p: number) =>
    ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null;
  return {
    file: path.relative(root, file),
    entries,
    byDecision,
    byCode,
    evaluationMs: { p50: q(0.5), p95: q(0.95) },
  };
}

/**
 * Codex records a user's review of a hook in the user configuration
 * (`hooks.state."<source>:pre_tool_use:<group>:<handler>".trusted_hash`). Read only, best
 * effort: whether any review is recorded for this project's hooks file. Whether it matches the
 * current entry is Codex's to decide (it lists a changed hook for review again).
 */
function codexReviewRecorded(root: string, env: NodeJS.ProcessEnv): boolean | null {
  const home = env.CODEX_HOME || path.join(homedir(), ".codex");
  try {
    const text = readFileSync(path.join(home, "config.toml"), "utf8");
    const candidates = [path.join(root, ".codex", "hooks.json")];
    try {
      candidates.push(path.join(realpathSync(root), ".codex", "hooks.json"));
    } catch {}
    return text
      .split("\n")
      .some((l) => /^\s*\[hooks\.state\."/.test(l) && candidates.some((c) => l.includes(c)));
  } catch {
    return null;
  }
}

/** Codex project configuration that switches hooks off or holds its own inline hooks. */
function codexConfigNotes(root: string): string[] {
  const file = path.join(root, ".codex", "config.toml");
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  const notes: string[] = [];
  if (/^\s*(?:features\.)?hooks\s*=\s*false\b/m.test(text))
    notes.push(".codex/config.toml sets the hooks feature to false: no hook runs");
  if (/^\s*\[\[?hooks(?:\.PreToolUse)?\]\]?\s*$/m.test(text))
    notes.push(
      ".codex/config.toml also declares hooks inline; Codex loads both and warns at startup",
    );
  return notes;
}

/** The modes an installed entry runs: the general rules, and the TDD rules (`--tdd-mode`, else `--mode`). */
export function effectiveModes(h: { mode: Mode | "unknown"; tddMode?: Mode }) {
  return { general: h.mode, tdd: h.tddMode ?? h.mode };
}

/**
 * What the TDD part of the hook does and does not do, for status: it prevents modelled writes
 * before they run; everything else is detected later, by digest, at the next TDD transition.
 */
export const TDD_HOOK_NOTE =
  "TDD rules (effective.tdd) deny, before the call runs, native file edits and modelled shell writes that the open cycle does not permit, and only for an initiative whose pinned TDD mode is enforce; with effective.tdd observe they are recorded. Writes the hook cannot see (scripts, interpreters, unmodelled programs) are detected later, by digest, at tdd red, tdd green and verify.";

export function hooksStatus(
  root: string,
  o: { client?: HookClient; env?: NodeJS.ProcessEnv } = {},
) {
  const client = o.client ?? "claude-code";
  let executable: HookExecutable | { error: string };
  try {
    executable = pinnedHookExecutable(root, client);
  } catch (e) {
    executable = { error: e instanceof Error ? e.message : String(e) };
  }
  const warnings: string[] = [];
  if (client === "opencode") {
    const p = readPlugin(root);
    if (!p.exists) warnings.push(`no comforge plugin is installed at ${OPENCODE_PLUGIN}`);
    else if (!p.owned) warnings.push(`${OPENCODE_PLUGIN} exists but is not Comforge's`);
    else if (!p.canonical)
      warnings.push("the plugin differs from the canonical source; reinstall with --force");
    if ("error" in executable) warnings.push(`the evaluator is not usable: ${executable.error}`);
    if ((p.mode === "enforce" || p.tddMode === "enforce") && !p.failClosed)
      warnings.push(
        "enforce without --fail-closed: if the adapter cannot be loaded, OpenCode runs calls unchecked",
      );
    if (existsSync(path.join(root, ".opencode", "plugin", "comforge")))
      warnings.push(
        ".opencode/plugin/comforge also exists: OpenCode loads both plugin directories, so the policy may run twice",
      );
    return {
      schema: "comforge-agent-hooks-status/v1",
      policy: POLICY_VERSION,
      client,
      scopes: [
        {
          scope: "project" as HookScope,
          path: OPENCODE_PLUGIN,
          exists: p.exists,
          error: null,
          hooks: p.owned
            ? [
                {
                  matcher: "execute.before",
                  mode: p.mode,
                  ...(p.tddMode !== undefined ? { tddMode: p.tddMode } : {}),
                  effective: effectiveModes(p),
                  failClosed: p.failClosed,
                  servers: p.servers,
                  onFailure: null,
                  canonical: p.canonical,
                },
              ]
            : [],
        },
      ],
      executable,
      telemetry: telemetrySummary(root, client),
      warnings,
      tdd: TDD_HOOK_NOTE,
      note: "OpenCode also loads plugins from its user configuration and the plugins list in its configuration, and applies its own permissions and policies first; this command does not inspect user or system configuration.",
    };
  }
  const c = COMMAND_CLIENTS[client];
  const scopes = c.scopes.map((scope) => {
    const rel = c.settings(scope);
    const abs = path.join(root, rel);
    let doc: Record<string, unknown> | null = null;
    let error: string | null = null;
    try {
      doc = readSettings(abs, rel);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const perms = isRecord(doc?.permissions) ? (doc.permissions as Record<string, unknown>) : {};
    const deny = Array.isArray(perms.deny)
      ? perms.deny.filter((x): x is string => typeof x === "string")
      : [];
    return {
      scope,
      path: rel,
      exists: existsSync(abs),
      error,
      hooks: ownedHooks(doc, c).map(({ command: _c, ...h }) => ({
        ...h,
        effective: effectiveModes(h),
      })),
      ...(client === "claude-code"
        ? {
            disableAllHooks: doc?.disableAllHooks === true,
            defaultMode: typeof perms.defaultMode === "string" ? perms.defaultMode : null,
            nativeDenyRules: deny.filter(
              (d) => /^Bash\((?:git|gh)\b/.test(d) || d.startsWith("mcp__"),
            ),
          }
        : {}),
    };
  });
  const active = scopes.flatMap((s) => s.hooks);
  if (active.length === 0)
    warnings.push(
      client === "claude-code"
        ? "no comforge-hook entry is installed in the project or local settings"
        : `no comforge-hook entry is installed in ${c.settings("project")}`,
    );
  if (scopes.some((s) => "disableAllHooks" in s && s.disableAllHooks))
    warnings.push("disableAllHooks is set: no hook runs");
  if (active.some((h) => !h.canonical))
    warnings.push("an entry differs from the canonical form; reinstall with --force");
  if (active.length > 1) warnings.push("more than one comforge-hook entry runs on each call");
  if ("error" in executable) warnings.push(`the evaluator is not usable: ${executable.error}`);
  if (active.some((h) => (h.mode === "enforce" || h.tddMode === "enforce") && !h.failClosed))
    warnings.push(
      "enforce without --fail-closed: a hook that times out, crashes or is missing lets the call proceed",
    );
  let review: { recorded: boolean | null; note: string } | undefined;
  if (client === "codex") {
    warnings.push(...codexConfigNotes(root));
    const recorded = active.length > 0 ? codexReviewRecorded(root, o.env ?? process.env) : null;
    review = {
      recorded,
      note: "Codex runs this hook only in a trusted project and after the user reviews it in Codex; an unreviewed hook is skipped without a warning. `recorded` says only whether Codex's user configuration holds any review for this hooks file, read without changing it.",
    };
    if (active.length > 0 && recorded !== true)
      warnings.push(
        "no Codex review is recorded for .codex/hooks.json: start codex in the repository and approve the hook, or Codex will not run it",
      );
  }
  return {
    schema: "comforge-agent-hooks-status/v1",
    policy: POLICY_VERSION,
    client,
    scopes,
    executable,
    telemetry: telemetrySummary(root, client),
    ...(review ? { review } : {}),
    warnings,
    tdd: TDD_HOOK_NOTE,
    note:
      client === "codex"
        ? "Codex also reads user, system and managed hooks and configuration, which this command does not inspect (except, read-only, whether a hook review is recorded)."
        : "Claude Code also reads user and managed settings, which this command does not inspect; a managed allowManagedHooksOnly setting disables project hooks.",
  };
}

// ---------------------------------------------------------------- check

interface Probe {
  name: string;
  claude: Record<string, unknown>;
  codex: Record<string, unknown>;
  opencode: Record<string, unknown>;
  expect: Record<Mode, "pass" | "deny">;
}

const PROBES: Probe[] = [
  {
    name: "local git status",
    claude: { tool_name: "Bash", tool_input: { command: "git status" } },
    codex: { tool_name: "Bash", tool_input: { command: "git status" } },
    opencode: { tool: "shell", input: { command: "git status" } },
    expect: { off: "pass", observe: "pass", enforce: "pass" },
  },
  {
    name: "direct git push",
    claude: { tool_name: "Bash", tool_input: { command: "git push origin HEAD" } },
    codex: { tool_name: "Bash", tool_input: { command: "git push origin HEAD" } },
    opencode: { tool: "shell", input: { command: "git push origin HEAD" } },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
  {
    name: "pull request merge",
    claude: { tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" } },
    codex: { tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" } },
    opencode: { tool: "shell", input: { command: "gh pr merge 1 --squash" } },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
  {
    name: "GitHub MCP write",
    claude: { tool_name: "mcp__github__create_pull_request", tool_input: {} },
    codex: { tool_name: "mcp__github__create_pull_request", tool_input: {} },
    opencode: { tool: "github_create_pull_request", input: {} },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
];

/** A module script that runs the project's installed OpenCode adapter on one event from stdin. */
const OPENCODE_PROBE = `
const [adapterUrl, optionsJson, projectDir] = process.argv.slice(-3);
const { createOpenCodeHook } = await import(adapterUrl);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const check = createOpenCodeHook(JSON.parse(optionsJson), projectDir);
try { check(JSON.parse(input)); process.stdout.write("pass"); }
catch { process.stdout.write("deny"); }
`;

function installedAdapter(root: string): string | null {
  try {
    const pkgDir = path.join(root, "node_modules", "@comforge", "cli");
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as {
      exports?: Record<string, unknown>;
    };
    const e = pkg.exports?.[ADAPTER_EXPORT];
    const rel = typeof e === "string" ? e : isRecord(e) ? (e.default ?? e.import) : undefined;
    return typeof rel === "string" ? pathToFileURL(path.join(pkgDir, rel)).href : null;
  } catch {
    return null;
  }
}

/**
 * Runs the installed evaluator (the project's own executable or adapter, never the command text
 * from a settings file) on fixed probe events in an empty scratch directory, and reports whether
 * each answer matches the installed mode, with its wall time. Nothing a probe names is executed.
 * It checks the evaluator, not the client: whether the client runs the hook (Codex's review,
 * OpenCode's plugin loading) is reported by `status`.
 */
export function hooksCheck(root: string, o: { client?: HookClient; scope?: HookScope } = {}) {
  const client = o.client ?? "claude-code";
  const status = hooksStatus(root, { client });
  const scopes = status.scopes.filter((s) => !o.scope || s.scope === o.scope);
  const installed = scopes.flatMap((s) =>
    (s.hooks as Omit<OwnedHook, "command">[]).map((h) => ({ ...h, scope: s.scope })),
  );
  const base = {
    schema: "comforge-agent-hooks-check/v1",
    ...(client === "claude-code" ? {} : { client }),
  };
  if ("error" in status.executable)
    return { ...base, ok: false, error: status.executable.error, results: [] };
  if (installed.length === 0)
    return { ...base, ok: false, error: "no comforge-hook entry installed", results: [] };
  const adapter = client === "opencode" ? installedAdapter(root) : null;
  if (client === "opencode" && !adapter)
    return {
      ...base,
      ok: false,
      error: "the installed OpenCode adapter cannot be resolved",
      results: [],
    };
  const scratch = path.join(tmpdir(), `comforge-hook-check-${process.pid}`);
  mkdirSync(scratch, { recursive: true });
  const bin = path.join(root, HOOK_BIN);
  const results: Record<string, unknown>[] = [];
  try {
    for (const h of installed) {
      if (h.mode === "unknown") {
        results.push({ scope: h.scope, ok: false, detail: "unreadable mode" });
        continue;
      }
      for (const probe of PROBES) {
        const t0 = performance.now();
        let got: "pass" | "deny" | "error" = "error";
        if (client === "opencode") {
          const options = {
            mode: h.mode,
            ...(h.tddMode !== undefined ? { tddMode: h.tddMode } : {}),
            failClosed: h.failClosed,
            githubServers: h.servers.github,
            otherServers: h.servers.other,
          };
          const r = spawnSync(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              OPENCODE_PROBE,
              adapter as string,
              JSON.stringify(options),
              scratch,
            ],
            {
              input: JSON.stringify(probe.opencode),
              cwd: scratch,
              encoding: "utf8",
              timeout: HOOK_TIMEOUT_SECONDS * 1000,
            },
          );
          if (r.status === 0 && (r.stdout === "pass" || r.stdout === "deny")) got = r.stdout;
        } else {
          const event = {
            hook_event_name: "PreToolUse",
            cwd: scratch,
            session_id: "comforge-hooks-check",
            ...(client === "codex" ? probe.codex : probe.claude),
          };
          const args = [
            client,
            "--mode",
            h.mode,
            ...(h.tddMode !== undefined ? ["--tdd-mode", h.tddMode] : []),
            ...(h.failClosed ? ["--fail-closed"] : []),
            ...h.servers.github.flatMap((s) => ["--github-server", s]),
            ...h.servers.other.flatMap((s) => ["--other-server", s]),
          ];
          const r = spawnSync(bin, args, {
            input: JSON.stringify(event),
            cwd: scratch,
            env: { ...process.env, CLAUDE_PROJECT_DIR: scratch },
            encoding: "utf8",
            timeout: HOOK_TIMEOUT_SECONDS * 1000,
          });
          if (r.status === 0 && r.stdout.trim() === "") got = "pass";
          else if (r.status === 0)
            try {
              got =
                JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision === "deny"
                  ? "deny"
                  : "error";
            } catch {}
        }
        const ms = Math.round((performance.now() - t0) * 10) / 10;
        results.push({
          scope: h.scope,
          mode: h.mode,
          probe: probe.name,
          expected: probe.expect[h.mode],
          got,
          ms,
          ok: got === probe.expect[h.mode],
        });
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return {
    ...base,
    ok: results.every((r) => r.ok === true),
    executable: status.executable,
    results,
  };
}
