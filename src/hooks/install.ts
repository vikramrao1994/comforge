/**
 * Installs, inspects, checks and removes the Claude Code PreToolUse hook that runs the tool-call
 * policy. Only entries this module owns are ever changed: a hook whose command is exactly the
 * canonical `comforge-hook claude-code …` invocation of the project's own installed executable.
 * Every other key, matcher and hook in the settings file is preserved as it is.
 *
 * Writes are planned first (nothing happens without `write`), refused on a malformed settings
 * file, refused when an owned entry would change unless `force`, and atomic (temporary file and
 * rename), so an interrupted write leaves the previous file.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { verifyConsumer } from "../commands/consumer.ts";
import { fail } from "../errors.ts";
import { gitCommonDir, telemetryFile } from "./claudeCode.ts";
import { type Mode, POLICY_VERSION } from "./policy.ts";

export const HOOK_SCOPES = ["project", "local"] as const;
export type HookScope = (typeof HOOK_SCOPES)[number];

const SETTINGS: Record<HookScope, string> = {
  project: path.join(".claude", "settings.json"),
  local: path.join(".claude", "settings.local.json"),
};

/** The tools the policy reads: shell, file edits (its own settings), and every MCP tool. */
export const HOOK_MATCHER = "Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*";
export const HOOK_BIN = path.join("node_modules", ".bin", "comforge-hook");
export const HOOK_TIMEOUT_SECONDS = 10;
/** Exactly the command `hookCommand` writes: a user's own hook that mentions comforge-hook is not ours. */
const OWNED =
  /^"\$CLAUDE_PROJECT_DIR"\/node_modules\/\.bin\/comforge-hook claude-code --mode (?:off|observe|enforce)(?: --fail-closed)?$/;

export function hookCommand(mode: Exclude<Mode, "off"> | "off", failClosed: boolean): string {
  return `"$CLAUDE_PROJECT_DIR"/${HOOK_BIN.split(path.sep).join("/")} claude-code --mode ${mode}${failClosed ? " --fail-closed" : ""}`;
}

export function hookEntry(mode: Mode, failClosed: boolean): Record<string, unknown> {
  return {
    type: "command",
    command: hookCommand(mode, failClosed),
    timeout: HOOK_TIMEOUT_SECONDS,
    // Claude Code 2.1.295+ blocks the call when the hook times out, crashes or is missing.
    ...(failClosed ? { onFailure: "block" } : {}),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export interface OwnedHook {
  matcher: string;
  command: string;
  mode: Mode | "unknown";
  failClosed: boolean;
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

function ownedHooks(doc: Record<string, unknown> | null): OwnedHook[] {
  const out: OwnedHook[] = [];
  const pre = isRecord(doc?.hooks) ? (doc.hooks as Record<string, unknown>).PreToolUse : undefined;
  for (const group of Array.isArray(pre) ? pre : []) {
    if (!isRecord(group) || !Array.isArray(group.hooks)) continue;
    for (const h of group.hooks)
      if (isRecord(h) && typeof h.command === "string" && OWNED.test(h.command)) {
        const m = /--mode[ =](\w+)/.exec(h.command);
        const mode =
          (["off", "observe", "enforce"] as const).find((x) => x === m?.[1]) ?? "unknown";
        const failClosed = /\s--fail-closed(?:\s|$)/.test(h.command);
        out.push({
          matcher: typeof group.matcher === "string" ? group.matcher : "",
          command: h.command,
          mode,
          failClosed,
          onFailure: typeof h.onFailure === "string" ? h.onFailure : null,
          canonical:
            mode !== "unknown" &&
            group.matcher === HOOK_MATCHER &&
            JSON.stringify(h) === JSON.stringify(hookEntry(mode, failClosed)),
        });
      }
  }
  return out;
}

/** Removes owned hooks; drops a matcher group only when owned hooks were all it held. */
function withoutOwned(doc: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(doc.hooks) || !Array.isArray(doc.hooks.PreToolUse)) return doc;
  const groups: unknown[] = [];
  for (const group of doc.hooks.PreToolUse) {
    if (!isRecord(group) || !Array.isArray(group.hooks)) {
      groups.push(group);
      continue;
    }
    const kept = group.hooks.filter(
      (h) => !(isRecord(h) && typeof h.command === "string" && OWNED.test(h.command)),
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

function withHook(doc: Record<string, unknown>, mode: Mode, failClosed: boolean) {
  const base = withoutOwned(doc);
  const hooks = isRecord(base.hooks) ? { ...base.hooks } : {};
  const pre = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse] : [];
  pre.push({ matcher: HOOK_MATCHER, hooks: [hookEntry(mode, failClosed)] });
  return { ...base, hooks: { ...hooks, PreToolUse: pre } };
}

/** Writes through a temporary file in the same directory and a rename. */
function atomicWrite(target: string, text: string): void {
  let abs = target;
  mkdirSync(path.dirname(abs), { recursive: true });
  // A symlinked settings file (dotfiles) is written through to its target, not replaced.
  if (existsSync(abs)) abs = realpathSync(abs);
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

/**
 * The evaluator a hook may run: the project's own installed `@comforge/cli`, pinned exactly and
 * installed at that version (and passing `comforge consumer verify` when the project keeps a
 * record). Never a download, never a path an agent passes in.
 */
export function pinnedHookExecutable(root: string): HookExecutable {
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
  let installed: string | undefined;
  try {
    installed = existsSync(installedFile)
      ? (JSON.parse(readFileSync(installedFile, "utf8")) as { version?: string }).version
      : undefined;
  } catch {
    fail(
      "config-invalid",
      `${installedFile} is not readable JSON; reinstall the project's dependencies`,
    );
  }
  if (installed !== spec)
    fail("policy-denied", `${name} ${spec} is pinned but ${installed ?? "nothing"} is installed`, {
      run: "a frozen install (npm ci, or bun install --frozen-lockfile)",
    });
  if (!existsSync(path.join(root, HOOK_BIN)))
    fail(
      "policy-denied",
      `${HOOK_BIN} is missing: ${name} ${spec} predates hooks, or the install is incomplete`,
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
  return { command: HOOK_BIN, version: spec as string, verifiedBy };
}

export interface HookInstallPlan {
  path: string;
  scope: HookScope;
  action: "create" | "merge" | "replace" | "unchanged";
  mode: Mode;
  failClosed: boolean;
  entry: { matcher: string; hooks: Record<string, unknown>[] };
  executable: HookExecutable;
  preserved: { otherPreToolUseGroups: number; otherKeys: string[] };
  text: string | null;
}

export function planHookInstall(
  root: string,
  o: { scope: HookScope; mode: Mode; failClosed: boolean; force: boolean },
): HookInstallPlan {
  if (o.failClosed && o.mode !== "enforce")
    fail("usage", "--fail-closed applies to --mode enforce only");
  const executable = pinnedHookExecutable(root);
  const rel = SETTINGS[o.scope];
  const abs = path.join(root, rel);
  const doc = readSettings(abs, rel);
  const owned = ownedHooks(doc);
  const wanted =
    owned.length === 1 &&
    owned[0]?.canonical &&
    owned[0].mode === o.mode &&
    owned[0].failClosed === o.failClosed;
  if (owned.length > 0 && !wanted && !o.force)
    fail(
      "would-overwrite",
      `${rel} already has a different comforge-hook entry; rerun with --force to replace it`,
      {
        existing: owned.map((h) => ({
          mode: h.mode,
          failClosed: h.failClosed,
          canonical: h.canonical,
        })),
      },
    );
  const next = withHook(doc ?? {}, o.mode, o.failClosed);
  const pre = (
    doc && isRecord(doc.hooks) && Array.isArray(doc.hooks.PreToolUse) ? doc.hooks.PreToolUse : []
  ) as unknown[];
  return {
    path: rel,
    scope: o.scope,
    action: wanted ? "unchanged" : doc === null ? "create" : owned.length > 0 ? "replace" : "merge",
    mode: o.mode,
    failClosed: o.failClosed,
    entry: { matcher: HOOK_MATCHER, hooks: [hookEntry(o.mode, o.failClosed)] },
    executable,
    preserved: {
      otherPreToolUseGroups: pre.length - (owned.length > 0 ? 1 : 0),
      otherKeys: Object.keys(doc ?? {}).filter((k) => k !== "hooks"),
    },
    text: wanted ? null : `${JSON.stringify(next, null, 2)}\n`,
  };
}

export function applyHookInstall(root: string, plan: HookInstallPlan): void {
  if (plan.text !== null) atomicWrite(path.join(root, plan.path), plan.text);
}

export const MODE_NOTES: Record<Mode, string> = {
  off: "the hook runs but decides nothing",
  observe:
    "never denies; records each decision (redacted: rule, tool, a short hash) in the repository's Git directory for `comforge agent hooks status`",
  enforce:
    "denies the governed calls it recognises before they run, with guidance; everything else continues to Claude Code's own permission checks",
};

export function hooksUninstall(root: string, o: { scope: HookScope; write: boolean }) {
  const rel = SETTINGS[o.scope];
  const abs = path.join(root, rel);
  const doc = readSettings(abs, rel);
  const owned = ownedHooks(doc);
  const action = owned.length === 0 ? "unchanged" : "remove";
  if (o.write && doc && owned.length > 0)
    atomicWrite(abs, `${JSON.stringify(withoutOwned(doc), null, 2)}\n`);
  return {
    schema: "comforge-agent-hooks-uninstall/v1",
    path: rel,
    scope: o.scope,
    action,
    removed: owned.map((h) => ({ matcher: h.matcher, mode: h.mode })),
    written: o.write && action === "remove",
    next: o.write || action === "unchanged" ? [] : ["rerun with --write to remove the entries"],
  };
}

function telemetrySummary(root: string) {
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
      const e = JSON.parse(line) as { decision?: string; code?: string; ms?: number };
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

export function hooksStatus(root: string) {
  const scopes = HOOK_SCOPES.map((scope) => {
    const rel = SETTINGS[scope];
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
      hooks: ownedHooks(doc).map(({ command: _c, ...h }) => h),
      disableAllHooks: doc?.disableAllHooks === true,
      defaultMode: typeof perms.defaultMode === "string" ? perms.defaultMode : null,
      nativeDenyRules: deny.filter((d) => /^Bash\((?:git|gh)\b/.test(d) || d.startsWith("mcp__")),
    };
  });
  let executable: HookExecutable | { error: string };
  try {
    executable = pinnedHookExecutable(root);
  } catch (e) {
    executable = { error: e instanceof Error ? e.message : String(e) };
  }
  const active = scopes.flatMap((s) => s.hooks);
  const warnings: string[] = [];
  if (active.length === 0)
    warnings.push("no comforge-hook entry is installed in the project or local settings");
  if (scopes.some((s) => s.disableAllHooks)) warnings.push("disableAllHooks is set: no hook runs");
  if (active.some((h) => !h.canonical))
    warnings.push("an entry differs from the canonical form; reinstall with --force");
  if (active.length > 1) warnings.push("more than one comforge-hook entry runs on each call");
  if ("error" in executable) warnings.push(`the evaluator is not usable: ${executable.error}`);
  if (active.some((h) => h.mode === "enforce" && !h.failClosed))
    warnings.push(
      "enforce without --fail-closed: a hook that times out, crashes or is missing lets the call proceed",
    );
  return {
    schema: "comforge-agent-hooks-status/v1",
    policy: POLICY_VERSION,
    client: "claude-code",
    scopes,
    executable,
    telemetry: telemetrySummary(root),
    warnings,
    note: "Claude Code also reads user and managed settings, which this command does not inspect; a managed allowManagedHooksOnly setting disables project hooks.",
  };
}

const PROBES: {
  name: string;
  event: Record<string, unknown>;
  expect: Record<Mode, "pass" | "deny">;
}[] = [
  {
    name: "local git status",
    event: { tool_name: "Bash", tool_input: { command: "git status" } },
    expect: { off: "pass", observe: "pass", enforce: "pass" },
  },
  {
    name: "direct git push",
    event: { tool_name: "Bash", tool_input: { command: "git push origin HEAD" } },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
  {
    name: "pull request merge",
    event: { tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" } },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
  {
    name: "GitHub MCP write",
    event: { tool_name: "mcp__github__create_pull_request", tool_input: {} },
    expect: { off: "pass", observe: "pass", enforce: "deny" },
  },
];

/**
 * Runs the installed evaluator (the project's own executable, never the command text from the
 * settings file) on fixed probe events in an empty scratch directory, and reports whether each
 * answer matches the installed mode, with its wall time. Nothing a probe names is executed.
 */
export function hooksCheck(root: string, o: { scope?: HookScope } = {}) {
  const status = hooksStatus(root);
  const scopes = status.scopes.filter((s) => !o.scope || s.scope === o.scope);
  const installed = scopes.flatMap((s) => s.hooks.map((h) => ({ ...h, scope: s.scope })));
  if ("error" in status.executable)
    return {
      schema: "comforge-agent-hooks-check/v1",
      ok: false,
      error: status.executable.error,
      results: [],
    };
  if (installed.length === 0)
    return {
      schema: "comforge-agent-hooks-check/v1",
      ok: false,
      error: "no comforge-hook entry installed",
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
        const event = {
          hook_event_name: "PreToolUse",
          cwd: scratch,
          session_id: "comforge-hooks-check",
          ...probe.event,
        };
        const args = ["claude-code", "--mode", h.mode, ...(h.failClosed ? ["--fail-closed"] : [])];
        const t0 = performance.now();
        const r = spawnSync(bin, args, {
          input: JSON.stringify(event),
          cwd: scratch,
          env: { ...process.env, CLAUDE_PROJECT_DIR: scratch },
          encoding: "utf8",
          timeout: HOOK_TIMEOUT_SECONDS * 1000,
        });
        const ms = Math.round((performance.now() - t0) * 10) / 10;
        let got: "pass" | "deny" | "error" = "error";
        if (r.status === 0 && r.stdout.trim() === "") got = "pass";
        else if (r.status === 0)
          try {
            got =
              JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision === "deny"
                ? "deny"
                : "error";
          } catch {}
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
    schema: "comforge-agent-hooks-check/v1",
    ok: results.every((r) => r.ok === true),
    executable: status.executable,
    results,
  };
}
