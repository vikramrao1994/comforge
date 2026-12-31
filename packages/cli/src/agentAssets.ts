import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { verifyConsumer } from "./commands/consumer.ts";
import { fail } from "./errors.ts";
import { insideRepository } from "./hooks/install.ts";
import { linkIn } from "./localState.ts";
import {
  parseSkillsManifest,
  SKILLS,
  SKILLS_MANIFEST,
  semverLess,
  skillFile,
  skillsManifest,
} from "./skills.ts";

/**
 * Portable agent integration assets, compiled into the package so an install needs nothing
 * else. Each skill is small and task-shaped: a client lists only its name and description at
 * session start and loads the body when the task matches. Every skill says when NOT to use
 * Comforge, and none of them grants, authorizes or requires anything.
 */

export const AGENT_CLIENTS = ["claude-code", "codex", "opencode"] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];

export { SKILLS, type Skill, skillFile } from "./skills.ts";

export interface PinnedExecutable {
  command: string;
  version: string;
  /** How the version was established: the consumer record, or the install matching the pin. */
  verifiedBy: "consumer-verify" | "installed-version";
}

/**
 * The MCP server a generated configuration may start: the project's own installed
 * `@comforge/mcp`, declared at an exact version, installed at that version, and passing
 * `comforge consumer verify` when the project keeps a consumer record. Anything else is refused
 * with what to run, before any file is written.
 */
export function pinnedMcpExecutable(root: string): PinnedExecutable {
  const name = "@comforge/mcp";
  let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) ?? {};
  } catch {
    return fail(
      "config-invalid",
      "--mcp needs the project's package.json with @comforge/mcp in it",
    );
  }
  const spec = manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
  if (!spec)
    fail("config-invalid", `--mcp needs ${name} as a project dependency`, {
      run: "npm install --save-dev --save-exact @comforge/mcp@<version>",
    });
  if (!/^\d+\.\d+\.\d+$/.test(spec as string))
    fail(
      "policy-denied",
      `${name} must be pinned to an exact version, not ${/^[~^<>=.\dxX* |-]{1,40}$/.test(spec as string) ? `"${spec}"` : "a tag or an address"}`,
      {
        run: "npm install --save-dev --save-exact @comforge/mcp@<version>",
      },
    );
  const installedFile = path.join(root, "node_modules", "@comforge", "mcp", "package.json");
  const installed = existsSync(installedFile)
    ? (JSON.parse(readFileSync(installedFile, "utf8")) as { version?: string }).version
    : undefined;
  if (installed !== spec)
    fail("policy-denied", `${name} ${spec} is pinned but ${installed ?? "nothing"} is installed`, {
      run: "a frozen install (npm ci, or bun install --frozen-lockfile)",
    });
  const bin = path.join("node_modules", ".bin", "comforge-mcp");
  if (!existsSync(path.join(root, bin)))
    fail("policy-denied", `${bin} is missing; reinstall the project's dependencies`);
  let verifiedBy: PinnedExecutable["verifiedBy"] = "installed-version";
  if (existsSync(path.join(root, "comforge.consumer.json"))) {
    const v = verifyConsumer(root);
    const failed = v.checks.filter((c) => !c.pass && (c.package === name || c.package === "*"));
    if (failed.length > 0)
      fail("policy-denied", "comforge consumer verify fails for @comforge/mcp", {
        checks: failed.slice(0, 10),
      });
    verifiedBy = "consumer-verify";
  }
  return { command: bin, version: spec as string, verifiedBy };
}

export interface AgentInstallPlan {
  schema: "comforge-agent-install/v1";
  client: AgentClient;
  written: boolean;
  files: { path: string; action: "create" | "replace" | "unchanged"; bytes: number }[];
  mcp: {
    path: string;
    action: "create" | "merge" | "unchanged";
    server: Record<string, unknown>;
    executable: PinnedExecutable;
  } | null;
  /** 0.32.0: the skills manifest beside them (name, version and digest of each skill). */
  manifest: { path: string; action: "create" | "replace" | "unchanged" };
  startupChars: { skillListing: number; note: string };
  next: string[];
}

/** Where each client discovers project skills (the one directory Comforge writes). */
export const SKILL_DIRS: Record<AgentClient, string> = {
  "claude-code": path.join(".claude", "skills"),
  codex: path.join(".agents", "skills"),
  opencode: path.join(".agents", "skills"),
};
/**
 * Where a client's Comforge skills are in this repository: its own directory, or for OpenCode, which reads
 * Claude Code's as well, that one where only it has them.
 */
export function skillDirOf(root: string, client: AgentClient): string {
  const has = (dir: string) => {
    try {
      return readdirSync(path.join(root, dir)).some((n) => n.startsWith("comforge-"));
    } catch {
      return false;
    }
  };
  const own = SKILL_DIRS[client];
  const other = SKILL_DIRS["claude-code"];
  return client === "opencode" && !has(own) && has(other) ? other : own;
}
/** OpenCode also reads these, so skills already there are reused rather than copied. */
const OPENCODE_SKILL_DIRS = [
  path.join(".agents", "skills"),
  path.join(".claude", "skills"),
  path.join(".opencode", "skills"),
];

const STARTUP_NOTES: Record<AgentClient, string> = {
  "claude-code":
    "Claude Code lists each skill's name and description at session start and loads a body only when it is used",
  codex:
    "Codex lists each skill's name and description (within its skill-listing budget) and loads a body only when it is used",
  opencode:
    "OpenCode lists each skill's name and description and loads a body only when it is used",
};

/**
 * The server arguments every client starts: the project's own install of the exact pinned
 * version, never npx, never a download.
 */
function serverArgs(o: { toolset?: string; offline?: boolean }, repository: string): string[] {
  return [
    "--repository",
    repository,
    "--profile",
    "read-only",
    "--compact-discovery",
    ...(o.toolset ? ["--toolset", o.toolset] : []),
    ...(o.offline ? ["--offline"] : []),
  ];
}

/**
 * Codex and OpenCode start an MCP server from the session's working directory, which may be a
 * subdirectory or another worktree: the server is found from the working tree's root.
 */
const ROOT = `"$(git rev-parse --show-toplevel)"`;
const shellQuote = (a: string) =>
  /^[A-Za-z0-9_./:=@%+,-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`;
function rootLaunch(o: { toolset?: string; offline?: boolean }): string[] {
  const args = serverArgs(o, "__ROOT__").map((a) => (a === "__ROOT__" ? ROOT : shellQuote(a)));
  return ["sh", "-c", `exec ${ROOT}/node_modules/.bin/comforge-mcp ${args.join(" ")}`];
}

const CODEX_CONFIG = path.join(".codex", "config.toml");
const CODEX_BEGIN =
  "# comforge:mcp:begin — written by `comforge agent install --client codex --mcp`; Comforge owns this block";
const CODEX_END = "# comforge:mcp:end";

/** The owned TOML block; values are JSON strings, which are valid TOML basic strings. */
function codexBlock(launch: string[], eol: string): string {
  const [command, ...args] = launch;
  return [
    CODEX_BEGIN,
    "[mcp_servers.comforge]",
    `command = ${JSON.stringify(command)}`,
    `args = [${args.map((a) => JSON.stringify(a)).join(", ")}]`,
    CODEX_END,
    "",
  ].join(eol);
}

const COMFORGE_KEY = `(?:comforge|"comforge"|'comforge')`;

/**
 * Plans the Codex MCP entry in `.codex/config.toml` without parsing or rewriting the rest of the
 * file (comments and layout stay as they are): only Comforge's own marked block is appended or
 * replaced, as a `[mcp_servers.comforge]` table at the end. Where that would not be valid TOML or
 * would meet a `comforge` server defined another way (`mcp_servers` as an inline table, a
 * `[mcp_servers]` table, dotted `mcp_servers.` keys, any quoting of `comforge`), the plan refuses
 * and names the entry to add by hand.
 */
function planCodexMcp(root: string, launch: string[], force: boolean) {
  const abs = path.join(root, CODEX_CONFIG);
  const text = existsSync(abs) ? readFileSync(abs, "utf8") : null;
  const eol = text?.includes("\r\n") ? "\r\n" : "\n";
  const block = codexBlock(launch, eol);
  const begin = text?.indexOf(CODEX_BEGIN) ?? -1;
  const end = begin >= 0 ? (text as string).indexOf(CODEX_END, begin) : -1;
  if (begin >= 0 && end < 0)
    fail(
      "config-invalid",
      `${CODEX_CONFIG} has a comforge block without its end marker; nothing was written`,
    );
  const blockEnd =
    end >= 0
      ? end +
        CODEX_END.length +
        ((text as string).startsWith(eol, end + CODEX_END.length) ? eol.length : 0)
      : -1;
  const outside =
    begin >= 0 ? (text as string).slice(0, begin) + (text as string).slice(blockEnd) : (text ?? "");
  const conflict =
    new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*${COMFORGE_KEY}\\s*[\\].]`, "m").test(outside) ||
    new RegExp(`^\\s*mcp_servers\\s*\\.\\s*${COMFORGE_KEY}\\s*[.=]`, "m").test(outside);
  if (conflict)
    fail(
      "would-overwrite",
      `${CODEX_CONFIG} already defines a comforge MCP server outside Comforge's block; remove it or keep it, nothing was written`,
    );
  const unsafe =
    /^\s*mcp_servers\s*=/m.test(outside) ||
    /^\s*\[\s*mcp_servers\s*\]/m.test(outside) ||
    /^\s*mcp_servers\s*\./m.test(outside);
  if (unsafe)
    fail(
      "would-overwrite",
      `${CODEX_CONFIG} defines mcp_servers in a form an appended [mcp_servers.comforge] table could conflict with; add the entry by hand, nothing was written`,
      { entry: block },
    );
  const current = begin >= 0 ? (text as string).slice(begin, blockEnd) : null;
  const same =
    current !== null &&
    current.replace(/\r\n/g, "\n").replace(/\n?$/, "\n") === block.replace(/\r\n/g, "\n");
  if (current !== null && !same && !force)
    fail(
      "would-overwrite",
      `${CODEX_CONFIG} has a different comforge block; rerun with --force to replace it`,
    );
  const next =
    text === null
      ? block
      : current !== null
        ? (text as string).slice(0, begin) + block + (text as string).slice(blockEnd)
        : `${text}${text === "" || text.endsWith("\n") ? "" : eol}${text === "" ? "" : eol}${block}`;
  return {
    path: CODEX_CONFIG,
    action: (same ? "unchanged" : text === null ? "create" : "merge") as
      | "create"
      | "merge"
      | "unchanged",
    text: same ? null : next,
  };
}

const OPENCODE_CONFIGS = [
  "opencode.json",
  "opencode.jsonc",
  path.join(".opencode", "opencode.json"),
  path.join(".opencode", "opencode.jsonc"),
];

/** JSON with comments and trailing commas, as OpenCode reads it, reduced to JSON. */
export function stripJsonc(text: string): { json: string; comments: boolean } {
  let out = "";
  let comments = false;
  /** The index of the next character that is neither white space nor inside a comment. */
  const next = (from: number) => {
    let j = from;
    for (;;) {
      while (j < text.length && /\s/.test(text[j] as string)) j++;
      if (text.startsWith("//", j)) while (j < text.length && text[j] !== "\n") j++;
      else if (text.startsWith("/*", j)) {
        const e = text.indexOf("*/", j + 2);
        j = e < 0 ? text.length : e + 2;
      } else return j;
    }
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      comments = true;
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      comments = true;
      const j = text.indexOf("*/", i + 2);
      i = j < 0 ? text.length : j + 1;
    } else if (c === ",") {
      // A trailing comma, outside strings only.
      const n = text[next(i + 1)];
      if (n !== "}" && n !== "]") out += c;
    } else out += c;
  }
  return { json: out, comments };
}

/**
 * Plans the OpenCode MCP entry (`mcp.servers.comforge`, the OpenCode 2 layout) in the project's
 * configuration: the first existing of opencode.json(c) and .opencode/opencode.json(c), or a new
 * opencode.json. A file with comments is never rewritten (they would be lost): the plan says so
 * and gives the entry to add by hand.
 */
function planOpenCodeMcp(root: string, launch: string[], force: boolean) {
  const rel = OPENCODE_CONFIGS.find((f) => existsSync(path.join(root, f))) ?? "opencode.json";
  const abs = path.join(root, rel);
  const server = { type: "local", command: launch };
  if (!existsSync(abs))
    return {
      path: rel,
      action: "create" as const,
      server,
      text: `${JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { servers: { comforge: server } } }, null, 2)}\n`,
    };
  const raw = readFileSync(abs, "utf8");
  const { json, comments } = stripJsonc(raw);
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return fail("config-invalid", `${rel} is not valid JSON or JSONC; nothing was written`);
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc))
    return fail("config-invalid", `${rel} is not an object; nothing was written`);
  const mcp = doc.mcp as Record<string, unknown> | undefined;
  if (mcp !== undefined && (typeof mcp !== "object" || mcp === null || Array.isArray(mcp)))
    return fail("config-invalid", `${rel}: mcp is not an object; nothing was written`);
  const v1 = mcp && Object.keys(mcp).some((k) => k !== "servers" && k !== "timeout");
  if (v1)
    fail(
      "would-overwrite",
      `${rel} uses the OpenCode 1 mcp layout (servers directly under mcp); move them under mcp.servers first, nothing was written`,
    );
  const servers = (mcp?.servers ?? {}) as Record<string, unknown>;
  const existing = servers.comforge;
  const same = JSON.stringify(existing) === JSON.stringify(server);
  if (existing !== undefined && !same && !force)
    fail(
      "would-overwrite",
      `${rel} already has a different comforge server; rerun with --force to replace that entry`,
    );
  if (!same && comments)
    fail(
      "would-overwrite",
      `${rel} has comments, which rewriting would drop; add the entry under mcp.servers by hand, nothing was written`,
      { entry: { comforge: server } },
    );
  return {
    path: rel,
    action: (same ? "unchanged" : "merge") as "merge" | "unchanged",
    server,
    text: same
      ? null
      : `${JSON.stringify({ ...doc, mcp: { ...(mcp ?? {}), servers: { ...servers, comforge: server } } }, null, 2)}\n`,
  };
}

/** The tool sets of a server entry (`agent install --toolset`). */
export const MCP_TOOLSETS = [
  "knowledge",
  "investigation",
  "review",
  "execution",
  "maintenance",
] as const;

/** The manifest beside a client's skills, with the entries of other versions' skills kept. */
export function planSkillsManifest(
  root: string,
  dir: string,
  names?: readonly string[],
  decided: readonly { name: string; digest: string }[] = [],
) {
  const rel = path.join(dir, SKILLS_MANIFEST);
  const abs = path.join(root, rel);
  const there = lstatSync(abs, { throwIfNoEntry: false });
  const current = there?.isFile() ? readFileSync(abs, "utf8") : null;
  const ours = skillsManifest(names);
  const before = parseSkillsManifest(current);
  // Something else has that name (a link, or a file that is no manifest): it is not ours to replace.
  if (there && !before) return { path: rel, action: "unchanged", text: null } as const;
  const keeps = [
    ...(before?.kept ?? []).filter((k) => !decided.some((d) => d.name === k.name)),
    ...decided,
  ].sort((x, y) => x.name.localeCompare(y.name));
  const kept = (before?.skills ?? []).filter((s) => !ours.skills.some((o) => o.name === s.name));
  const skills = [...ours.skills, ...kept].sort((x, y) => x.name.localeCompare(y.name));
  const text = `${JSON.stringify({ schema: ours.schema, skills, ...(keeps.length ? { kept: keeps } : {}) }, null, 2)}\n`;
  const action = current === null ? "create" : current === text ? "unchanged" : "replace";
  return { path: rel, action, text: action === "unchanged" ? null : text } as const;
}

/**
 * The `comforge` server entry of a client's project configuration: what it would be and the file's
 * new text (null when it is already there). Refuses, with the reason, instead of guessing; writes
 * nothing. `agent install --mcp` and `onboarding plan` both use it.
 */
export function planMcpEntry(
  root: string,
  o: {
    client: AgentClient;
    force: boolean;
    toolset?: string;
    offline?: boolean;
    /** Judge an entry that is there, where the server itself is not installed. Never to write one. */
    judge?: true;
  },
): { mcp: NonNullable<AgentInstallPlan["mcp"]>; text: string | null } {
  const executable: PinnedExecutable = o.judge
    ? {
        command: path.join("node_modules", ".bin", "comforge-mcp"),
        version: "999.0.0",
        verifiedBy: "installed-version",
      }
    : pinnedMcpExecutable(root);
  // A flag the pinned version does not know would make the server refuse to start.
  const since: [boolean, string, string][] = [
    [Boolean(o.toolset), "--toolset", "0.8.0"],
    [Boolean(o.offline), "--offline", "0.9.0"],
  ];
  for (const [used, flag, version] of since)
    if (used && semverLess(executable.version, version))
      fail(
        "policy-denied",
        `${flag} needs @comforge/mcp ${version} or later; the project pins ${executable.version}`,
      );
  if (o.client === "codex") {
    const launch = rootLaunch(o);
    const plan = planCodexMcp(root, launch, o.force);
    const mcp = {
      path: plan.path,
      action: plan.action,
      server: { command: launch[0], args: launch.slice(1) },
      executable,
    };
    return { mcp, text: plan.text };
  }
  if (o.client === "opencode") {
    const plan = planOpenCodeMcp(root, rootLaunch(o), o.force);
    const mcp = { path: plan.path, action: plan.action, server: plan.server, executable };
    return { mcp, text: plan.text };
  }
  const rel = ".mcp.json";
  const abs = path.join(root, rel);
  const server = {
    type: "stdio",
    // The project's own install of the exact pinned version: never npx, never a download.
    command: executable.command,
    args: serverArgs(o, "."),
  };
  let config: { mcpServers?: Record<string, unknown> } = {};
  if (existsSync(abs))
    try {
      config = JSON.parse(readFileSync(abs, "utf8"));
    } catch {
      fail("config-invalid", `${rel} is not valid JSON; nothing was written`);
    }
  const object = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!object(config) || (config.mcpServers !== undefined && !object(config.mcpServers)))
    fail("config-invalid", `${rel} is not an object with mcpServers; nothing was written`);
  const existing = config.mcpServers?.comforge;
  const same = JSON.stringify(existing) === JSON.stringify(server);
  if (existing !== undefined && !same && !o.force)
    fail(
      "would-overwrite",
      `${rel} already has a different comforge server; rerun with --force to replace that entry`,
    );
  const mcp = {
    path: rel,
    action: (same ? "unchanged" : existsSync(abs) ? "merge" : "create") as
      | "create"
      | "merge"
      | "unchanged",
    server,
    executable,
  };
  const text = same
    ? null
    : `${JSON.stringify({ ...config, mcpServers: { ...(config.mcpServers ?? {}), comforge: server } }, null, 2)}\n`;
  return { mcp, text };
}

/**
 * Plans, and with `write` performs, a client's integration: the task-shaped skills in the
 * client's skill directory, and with `mcp` a `comforge` server entry in its project MCP
 * configuration (`.mcp.json`, `.codex/config.toml`, or OpenCode's `opencode.json`). An existing
 * file that differs is replaced only with `force`; another server entry is never touched, and
 * nothing outside the repository is written.
 */
export function agentInstall(
  root: string,
  o: {
    client: AgentClient;
    write: boolean;
    force: boolean;
    mcp: boolean;
    toolset?: string;
    offline?: boolean;
  },
): AgentInstallPlan {
  // OpenCode reads several skill directories: identical skills already in one are reused.
  const reuse =
    o.client === "opencode"
      ? OPENCODE_SKILL_DIRS.find((dir) =>
          SKILLS.every((s) => {
            const f = path.join(root, dir, s.name, "SKILL.md");
            return existsSync(f) && readFileSync(f, "utf8") === skillFile(s);
          }),
        )
      : undefined;
  const dir = reuse ?? SKILL_DIRS[o.client];
  const files = SKILLS.map((s) => {
    const rel = path.join(dir, s.name, "SKILL.md");
    const text = skillFile(s);
    const abs = path.join(root, rel);
    const current = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    const action = current === null ? "create" : current === text ? "unchanged" : "replace";
    return { rel, abs, text, action } as const;
  });
  const replaced = files.filter((f) => f.action === "replace");
  if (replaced.length > 0 && !o.force)
    fail(
      "would-overwrite",
      "a skill file differs from this version. To keep an edited one, use agent skills update instead; --force replaces it",
      {
        action: `comforge agent skills update --client ${o.client}`,
        files: replaced.map((f) => f.rel),
      },
    );

  const planned = o.mcp ? planMcpEntry(root, o) : null;
  const mcp = planned?.mcp ?? null;
  const mcpText = planned?.text ?? null;
  const manifest = planSkillsManifest(root, dir);
  // Every check above ran before this point: a refusal writes nothing.
  for (const rel of [
    ...(manifest.text !== null ? [manifest.path] : []),
    ...files.filter((f) => f.action !== "unchanged").map((f) => f.rel),
    ...(mcp && mcpText !== null ? [mcp.path] : []),
  ])
    insideRepository(root, rel);
  const linked = [
    ...files.filter((f) => f.action !== "unchanged").map((f) => f.rel),
    ...(manifest.text !== null ? [manifest.path] : []),
    ...(mcp && mcpText !== null ? [mcp.path] : []),
  ].find((rel) => linkIn(root, rel));
  if (linked)
    fail("would-overwrite", `${linked} is behind a symbolic link; nothing is written through one`, {
      reason: "SYMLINK",
      path: linked,
    });
  const written: string[] = [];
  if (o.write)
    try {
      for (const f of files)
        if (f.action !== "unchanged") {
          const abs = insideRepository(root, f.rel);
          mkdirSync(path.dirname(abs), { recursive: true });
          writeFileSync(abs, f.text);
          written.push(f.rel);
        }
      if (manifest.text !== null) {
        writeFileSync(insideRepository(root, manifest.path), manifest.text);
        written.push(manifest.path);
      }
      if (mcp && mcpText !== null) {
        const abs = insideRepository(root, mcp.path);
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, mcpText);
        written.push(mcp.path);
      }
    } catch (error) {
      fail("io", "the integration was written only in part", {
        written,
        error: String((error as Error).message).slice(0, 200),
      });
    }
  const listing = SKILLS.reduce((a, s) => a + s.name.length + s.description.length, 0);
  const approve: Record<AgentClient, string> = {
    "claude-code": "start claude in the repository and approve the comforge server when asked",
    codex:
      "Codex starts project MCP servers only in a trusted project: trust the repository in Codex (your decision; Comforge never records it), then `codex mcp list` shows comforge",
    opencode:
      "restart OpenCode in the repository; `opencode mcp list` shows comforge (OpenCode may list MCP tools inside its code mode unless the server sets codemode: false)",
  };
  return {
    schema: "comforge-agent-install/v1",
    client: o.client,
    written: o.write,
    files: files.map((f) => ({ path: f.rel, action: f.action, bytes: Buffer.byteLength(f.text) })),
    mcp,
    manifest: { path: manifest.path, action: manifest.action },
    startupChars: { skillListing: listing, note: STARTUP_NOTES[o.client] },
    next: o.write
      ? [
          "review the files like code and commit them with the repository",
          ...(o.mcp ? [approve[o.client]] : []),
        ]
      : ["rerun with --write to create the files"],
  };
}
