/**
 * Role policies for this repository's Claude Code subagents (issue #107).
 *
 * Pure: no I/O. `tooling/agents/roleGuard.ts` reads the hook event, loads the delegation
 * contracts and the file facts this module needs, and calls `decide`. One decision function per
 * role; the session-level PreToolUse hook and each agent's frontmatter hook run the same one.
 *
 * What this is and is not:
 * - It only narrows. A call it allows still goes through Claude Code's own permission rules and
 *   the published `comforge-hook` (tooling/agent-hook.sh); any deny wins. It never grants.
 * - Identity comes from the hook event's `agent_type`, which Claude Code sets for subagent calls.
 *   A call without a guarded role (the primary session, built-in agents, or a subagent whose
 *   identity was lost) passes through unchanged: this is not identity-independent enforcement.
 * - It is a policy over tool calls, not a sandbox. Code a permitted command runs (a test file
 *   under `bun test`) is not inspected; the primary's ownership verification after the run
 *   (tooling/agents/contract.ts verify) is the independent acceptance.
 */

export const EXPLORER = "repository-explorer";
export const IMPLEMENTER = "bounded-implementer";
export const GUARDED_ROLES = [EXPLORER, IMPLEMENTER] as const;
export type GuardedRole = (typeof GUARDED_ROLES)[number];

export const CONTRACT_SCHEMA = "comforge-agent-contract/v1";

export type HookEvent = {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  agent_type?: string;
  agent_id?: string;
  cwd?: string;
};

export type Contract = {
  schema: typeof CONTRACT_SCHEMA;
  task: string;
  role: typeof IMPLEMENTER;
  /** Absolute, normalized path of the checkout the worker writes in. */
  worktree: string;
  /** Repository-relative globs (`*` within a segment, `**` across segments). */
  allowedWrites: string[];
  /** Extra exact commands the worker may run, beyond the default validation commands. */
  commands: string[];
  createdAt: string;
  expiresAt: string;
};

/** File facts the I/O layer resolves for a write target (symlinks are never followed blindly). */
export type PathFacts = {
  /** The target with every existing symlinked ancestor resolved; null when it cannot be resolved. */
  realPath: string | null;
  /** The target itself is a symbolic link. */
  isSymlink: boolean;
};

export type Context = {
  /** Directories a guarded role may read: the session's checkout, contract worktrees, the temp dir. */
  readRoots: string[];
  /** Valid, unexpired contracts (already schema-checked by `parseContract`). */
  contracts: Contract[];
  /** Contract files that exist but are malformed or expired, by reason; they never apply. */
  contractProblems: string[];
  /** Resolves a path for a write check. */
  facts: (absolutePath: string) => PathFacts;
};

export type Decision = { allow: true } | { allow: false; reason: string };

const ALLOW: Decision = { allow: true };
const deny = (role: string, reason: string): Decision => ({
  allow: false,
  reason: `${role} guard: ${reason} (tooling/agents/policy.ts; the primary agent owns this decision).`,
});

/**
 * Paths no worker may write, whatever its contract says: agent configuration, hooks, skills and
 * routing, contracts, policies and baselines, the harness, CI and release tooling, release
 * records, deployment configuration, manifests, lockfiles and credentials. Repository-relative.
 */
export const PROTECTED_WRITES = [
  ".git/**",
  ".claude/**",
  ".codex/**",
  ".opencode/**",
  "opencode.json",
  ".mcp.json",
  ".husky/**",
  ".github/**",
  "harness/**",
  "releases/**",
  "release-intents/**",
  "comforge.*.json",
  "CLAUDE.md",
  "AGENTS.md",
  "skills/**",
  "context/**",
  "docs/decisions/**",
  "tooling/agent-hook.sh",
  "tooling/agents/**",
  "tooling/release/**",
  "tooling/ci/**",
  "tooling/disclosure-allow.json",
  "**/package.json",
  "**/bun.lock",
  "**/package-lock.json",
  "biome.json",
  "tsconfig.json",
  "commitlint.config.ts",
  "**/wrangler.jsonc",
  "**/.env",
  "**/.env.*",
  "**/.dev.vars",
  "**/.dev.vars.*",
];

/** Path shapes that hold credentials; no guarded role reads them, by any tool. */
const SECRET_PATH =
  /(^|\/)(\.env(\.[^/]*)?|\.dev\.vars(\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_[a-z0-9]+|[^/]*\.pem|[^/]*\.key|\.ssh|\.aws|\.gnupg|\.docker|\.kube)(\/|$)|(^|\/)\.config\/(gh|gcloud)(\/|$)/i;

// ---------------------------------------------------------------------------------------------
// Paths and globs

/** POSIX normalization without touching the file system; null for a relative or NUL path. */
export function normalizeAbsolute(p: string): string | null {
  if (!p.startsWith("/") || p.includes("\0")) return null;
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

export function within(root: string, p: string): boolean {
  return p === root || p.startsWith(root.endsWith("/") ? root : `${root}/`);
}

export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export const matchesAny = (rel: string, globs: readonly string[]) =>
  globs.some((g) => globToRegExp(g).test(rel));

export const isProtected = (rel: string) => matchesAny(rel, PROTECTED_WRITES);

// ---------------------------------------------------------------------------------------------
// Contracts

const TASK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Validates a contract document; returns the reason it is unusable, or the contract. */
export function parseContract(raw: unknown, now: Date): Contract | string {
  if (!raw || typeof raw !== "object") return "not an object";
  const c = raw as Record<string, unknown>;
  if (c.schema !== CONTRACT_SCHEMA) return `schema is not ${CONTRACT_SCHEMA}`;
  if (typeof c.task !== "string" || !TASK.test(c.task)) return "task is not a plain identifier";
  if (c.role !== IMPLEMENTER) return `role is not ${IMPLEMENTER}`;
  const worktree = typeof c.worktree === "string" ? normalizeAbsolute(c.worktree) : null;
  if (!worktree || worktree === "/") return "worktree is not an absolute directory";
  const globs = c.allowedWrites;
  if (!Array.isArray(globs) || globs.length === 0) return "allowedWrites is empty";
  for (const g of globs) {
    if (
      typeof g !== "string" ||
      g === "" ||
      g.startsWith("/") ||
      g.split("/").includes("..") ||
      g.includes("\0")
    )
      return `allowedWrites entry ${JSON.stringify(g)} is not a repository-relative glob`;
  }
  const commands = c.commands ?? [];
  if (!Array.isArray(commands)) return "commands is not a list";
  for (const cmd of commands) {
    if (typeof cmd !== "string") return "commands holds a non-string";
    const why = hardDeny(cmd);
    if (why) return `command ${JSON.stringify(cmd)} is never permitted: ${why}`;
  }
  const created = typeof c.createdAt === "string" ? Date.parse(c.createdAt) : Number.NaN;
  const expires = typeof c.expiresAt === "string" ? Date.parse(c.expiresAt) : Number.NaN;
  if (!Number.isFinite(created) || !Number.isFinite(expires) || expires <= created)
    return "createdAt/expiresAt are not a valid window";
  if (expires <= now.getTime()) return `expired at ${c.expiresAt}`;
  if (expires - created > 24 * 3600 * 1000) return "a contract lasts at most 24 hours";
  return {
    schema: CONTRACT_SCHEMA,
    task: c.task,
    role: IMPLEMENTER,
    worktree,
    allowedWrites: globs as string[],
    commands: commands as string[],
    createdAt: c.createdAt as string,
    expiresAt: c.expiresAt as string,
  };
}

// ---------------------------------------------------------------------------------------------
// Commands

/** Shell constructs the checker cannot follow: chaining, redirection, substitution, variables. */
const OPAQUE = /[;&<>`$\n\r\\]|\|\|/;

/** Splits on whitespace honouring simple single and double quotes; null when unbalanced. */
export function tokenize(segment: string): string[] | null {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let has = false;
  for (const ch of segment) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else cur += ch;
  }
  if (quote) return null;
  if (has || cur) out.push(cur);
  return out;
}

const READ_COMMANDS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "rg",
  "sort",
  "uniq",
  "cut",
  "tr",
  "nl",
  "file",
  "stat",
  "du",
  "diff",
  "pwd",
  "echo",
  "which",
  "jq",
  "basename",
  "dirname",
  "realpath",
  "tree",
  "sed",
  "find",
  "git",
  "true",
]);

const GIT_READ = new Set([
  "status",
  "diff",
  "log",
  "show",
  "blame",
  "ls-files",
  "ls-tree",
  "rev-parse",
  "grep",
  "cat-file",
  "merge-base",
  "describe",
  "shortlog",
  "branch",
]);

/**
 * Commands no role may run, even when a contract lists them: history and remote mutation,
 * package installation and publication, network clients, deletion and moves, privilege, and
 * interpreters that hide what they do.
 */
export function hardDeny(command: string): string | null {
  if (OPAQUE.test(command.replace(/^cd\s+\S+\s*&&\s*/, "")))
    return "chaining, redirection, substitution or variables";
  for (const segment of command.split("|")) {
    const argv = tokenize(segment.trim());
    if (!argv || argv.length === 0) return "an empty or unbalanced command";
    const [cmd, ...args] = argv as [string, ...string[]];
    const base = cmd.split("/").pop() as string;
    if (["npm", "npx", "pnpm", "yarn", "pip", "pip3", "brew", "cargo", "go"].includes(base))
      return `${base} installs or runs packages`;
    if (["curl", "wget", "gh", "ssh", "scp", "rsync", "nc", "fly", "wrangler"].includes(base))
      return `${base} reaches the network`;
    if (
      [
        "rm",
        "mv",
        "cp",
        "ln",
        "chmod",
        "chown",
        "dd",
        "truncate",
        "mkfifo",
        "install",
        "tee",
      ].includes(base)
    )
      return `${base} changes files outside the edit tools`;
    if (
      ["sudo", "su", "doas", "env", "xargs", "eval", "exec", "nohup", "timeout", "watch"].includes(
        base,
      )
    )
      return `${base} runs another command the checker cannot see`;
    if (
      [
        "sh",
        "bash",
        "zsh",
        "fish",
        "python",
        "python3",
        "node",
        "deno",
        "perl",
        "ruby",
        "osascript",
        "awk",
        "gawk",
      ].includes(base)
    )
      return `${base} is an interpreter whose effects the checker cannot see`;
    if (base === "git") {
      const sub = args.find((a) => !a.startsWith("-"));
      if (args.some((a) => a === "-c" || a.startsWith("--exec-path") || a.startsWith("-C")))
        return "git with -c, -C or --exec-path";
      if (!sub || !GIT_READ.has(sub))
        return `git ${sub ?? ""} is not a read-only Git command`.trim();
      if (args.some((a) => a.startsWith("--output") || a === "-o")) return "git writing to a file";
      if (
        sub === "branch" &&
        args.some((a) => /^-(d|D|m|M|c|C|f)$|^--(delete|move|copy|force|set-upstream)/.test(a))
      )
        return "git branch that changes a branch";
    }
    if (base === "bun" || base === "bunx") {
      if (
        base === "bun" &&
        [
          "add",
          "install",
          "i",
          "remove",
          "rm",
          "update",
          "upgrade",
          "link",
          "unlink",
          "publish",
          "pm",
          "create",
          "init",
          "patch",
        ].includes(args[0] ?? "")
      )
        return `bun ${args[0]} changes dependencies or publishes`;
      if (
        base === "bun" &&
        (args.includes("-e") ||
          args.includes("--eval") ||
          args.includes("-p") ||
          args.includes("--print"))
      )
        return "bun evaluating inline code";
      if (base === "bun" && args[0] === "x") return "bun x runs an arbitrary package";
      if (base === "bunx" && !["biome", "tsc"].includes(args[0] ?? ""))
        return `bunx ${args[0] ?? ""} runs an arbitrary package`.trim();
      if (
        args.includes("--write") ||
        args.includes("--fix") ||
        args.includes("--unsafe") ||
        args.includes("--apply")
      )
        return "a formatter writing files";
      // The script or file bun runs: `bun run <script>` or `bun <file>`; quoted arguments after it
      // are data, not the target.
      const target = base === "bun" ? (args[0] === "run" ? args[1] : args[0]) : undefined;
      if (
        target &&
        (/^(release|deploy|publish)|^harness:install$|^dogfood/.test(target) ||
          /(^|\/)tooling\/release\//.test(target) ||
          /deploy/.test(target))
      )
        return "release, deployment or harness installation";
    }
    if (
      base === "sed" &&
      args.some((a) => a.startsWith("-i") || a === "--in-place" || /(^|[;}\s])[we]\s/.test(a))
    )
      return "sed writing or executing";
    if (
      base === "find" &&
      args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(a))
    )
      return "find executing or writing";
  }
  return null;
}

function cdPrefix(command: string): { dir: string | null; rest: string } {
  const m = /^cd\s+("([^"]+)"|'([^']+)'|(\S+))\s*&&\s*([\s\S]+)$/.exec(command.trim());
  if (!m) return { dir: null, rest: command.trim() };
  return { dir: (m[2] ?? m[3] ?? m[4]) as string, rest: (m[5] as string).trim() };
}

function readOnly(command: string): boolean {
  return command.split("|").every((segment) => {
    const argv = tokenize(segment.trim());
    const base = (argv?.[0] ?? "").split("/").pop() as string;
    return argv !== null && READ_COMMANDS.has(base);
  });
}

const EXPLORER_TOOLING = [
  /^bun tooling\/route\.ts( |$)/,
  /^bun run harness -- (knowledge (search|get|status)|context|status|capabilities|architecture (plan|graph)|hygiene plan)( |$)/,
];

const IMPLEMENTER_VALIDATION = [
  /^bun test --isolate( |$)/,
  /^bun run (lint|typecheck|validate|test|test:packages|test:repo)$/,
  /^bun tooling\/validate\.ts( [a-z-]+)*$/,
  /^bun tooling\/route\.ts( |$)/,
  /^bunx biome check( |$)/,
  /^bunx tsc --noEmit( |$)/,
];

function secretTokens(command: string): boolean {
  return (tokenize(command.replace(/\|/g, " ")) ?? []).some((t) => SECRET_PATH.test(t));
}

// ---------------------------------------------------------------------------------------------
// Decisions

/** Tools a guarded role may use without further checks: reporting back and planning. */
const INERT_TOOLS = new Set(["SubagentHandback", "TodoWrite", "ToolSearch"]);
/** Read-only MCP servers configured from harness/ and the local code index. */
const READ_ONLY_MCP = /^mcp__(comforge|codegraph)__/;
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

function readPaths(input: Record<string, unknown>): string[] {
  return ["file_path", "path", "notebook_path"].flatMap((k) =>
    typeof input[k] === "string" ? [input[k] as string] : [],
  );
}

function checkRead(role: string, event: HookEvent, ctx: Context): Decision {
  const input = event.tool_input ?? {};
  for (const p of readPaths(input)) {
    const abs = normalizeAbsolute(p.startsWith("/") ? p : `${event.cwd ?? "/"}/${p}`);
    if (!abs) return deny(role, `unreadable path ${JSON.stringify(p)}`);
    if (SECRET_PATH.test(abs)) return deny(role, `${p} is a credential path`);
    if (!ctx.readRoots.some((r) => within(r, abs)))
      return deny(role, `${p} is outside the repository checkouts this role may read`);
  }
  for (const k of ["pattern", "glob"]) {
    const v = input[k];
    if (typeof v === "string" && SECRET_PATH.test(v) && event.tool_name === "Glob")
      return deny(role, "a glob for credential paths");
  }
  return ALLOW;
}

function common(role: GuardedRole, event: HookEvent, ctx: Context): Decision | null {
  const tool = event.tool_name ?? "";
  const input = event.tool_input ?? {};
  if (INERT_TOOLS.has(tool)) return ALLOW;
  if (tool === "Agent" || tool === "Task")
    return deny(role, "a guarded role does not start other agents");
  if (tool === "SendMessage")
    return deny(role, "a guarded role does not message or resume other agents");
  if (tool === "Read" || tool === "Grep" || tool === "Glob" || tool === "LS")
    return checkRead(role, event, ctx);
  if (READ_ONLY_MCP.test(tool)) return ALLOW;
  if (tool.startsWith("mcp__"))
    return deny(role, `${tool} is not a read-only server this role may use`);
  if (tool === "Bash" && input.run_in_background === true)
    return deny(role, "background commands are not allowed; run it in the foreground");
  if (tool === "Bash" || WRITE_TOOLS.has(tool)) return null;
  return deny(role, `${tool || "an unnamed tool"} is not on this role's list`);
}

export function decideExplorer(event: HookEvent, ctx: Context): Decision {
  const pre = common(EXPLORER, event, ctx);
  if (pre) return pre;
  if (WRITE_TOOLS.has(event.tool_name ?? "")) return deny(EXPLORER, "the explorer is read-only");
  const raw = String(event.tool_input?.command ?? "");
  const { dir, rest } = cdPrefix(raw);
  if (
    dir &&
    !ctx.readRoots.some((r) =>
      within(
        r,
        normalizeAbsolute(dir.startsWith("/") ? dir : `${event.cwd ?? "/"}/${dir}`) ?? "\0",
      ),
    )
  )
    return deny(EXPLORER, `cd ${dir} leaves the readable checkouts`);
  const why = hardDeny(rest);
  if (why) return deny(EXPLORER, why);
  if (secretTokens(rest)) return deny(EXPLORER, "the command names a credential path");
  if (readOnly(rest) || EXPLORER_TOOLING.some((re) => re.test(rest))) return ALLOW;
  return deny(EXPLORER, "only read-only commands, task routing and knowledge reads are allowed");
}

export function decideImplementer(event: HookEvent, ctx: Context): Decision {
  const tool = event.tool_name ?? "";
  if (ctx.contracts.length === 0) {
    if (tool === "SubagentHandback") return ALLOW;
    const why = ctx.contractProblems.length
      ? ctx.contractProblems.join("; ")
      : "no delegation contract exists";
    return deny(
      IMPLEMENTER,
      `no valid delegation contract, so every call is refused (${why}); return BLOCKED`,
    );
  }
  const pre = common(IMPLEMENTER, event, ctx);
  if (pre) return pre;
  const input = event.tool_input ?? {};
  if (WRITE_TOOLS.has(tool)) {
    const p = readPaths(input)[0];
    if (!p) return deny(IMPLEMENTER, "a write without a path");
    const abs = normalizeAbsolute(p.startsWith("/") ? p : `${event.cwd ?? "/"}/${p}`);
    if (!abs) return deny(IMPLEMENTER, `unresolvable path ${JSON.stringify(p)}`);
    const facts = ctx.facts(abs);
    if (facts.isSymlink)
      return deny(IMPLEMENTER, `${p} is a symbolic link; links are never written through`);
    if (!facts.realPath || facts.realPath !== abs)
      return deny(IMPLEMENTER, `${p} resolves elsewhere through a symbolic link`);
    const owners = ctx.contracts.filter((c) => within(c.worktree, abs));
    if (owners.length === 0) return deny(IMPLEMENTER, `${p} is outside every contracted worktree`);
    for (const c of owners) {
      const rel = abs.slice(c.worktree.length + 1);
      if (isProtected(rel))
        return deny(IMPLEMENTER, `${rel} is a protected path no contract can grant`);
      if (matchesAny(rel, c.allowedWrites)) return ALLOW;
    }
    return deny(IMPLEMENTER, `${p} is not in the contract's allowed writes`);
  }
  // Bash
  const raw = String(input.command ?? "");
  const { dir, rest } = cdPrefix(raw);
  if (dir) {
    const abs = normalizeAbsolute(dir.startsWith("/") ? dir : `${event.cwd ?? "/"}/${dir}`);
    if (!abs || !ctx.contracts.some((c) => within(c.worktree, abs)))
      return deny(IMPLEMENTER, `cd ${dir} leaves the contracted worktree`);
  }
  const why = hardDeny(rest);
  if (why) return deny(IMPLEMENTER, why);
  if (secretTokens(rest)) return deny(IMPLEMENTER, "the command names a credential path");
  if (readOnly(rest) || IMPLEMENTER_VALIDATION.some((re) => re.test(rest))) return ALLOW;
  if (ctx.contracts.some((c) => c.commands.includes(rest))) return ALLOW;
  return deny(
    IMPLEMENTER,
    "the command is neither read-only, a default validation command nor listed in the contract",
  );
}

export const ROLE_POLICIES: Record<GuardedRole, (event: HookEvent, ctx: Context) => Decision> = {
  [EXPLORER]: decideExplorer,
  [IMPLEMENTER]: decideImplementer,
};

export const isGuardedRole = (t: unknown): t is GuardedRole =>
  typeof t === "string" && (GUARDED_ROLES as readonly string[]).includes(t);

/**
 * The session-level decision. A call without a guarded `agent_type` passes through: this guard
 * adds nothing for it, and Claude Code's permissions and the published hook still apply.
 */
export function decide(event: HookEvent, ctx: Context): Decision {
  return isGuardedRole(event.agent_type) ? ROLE_POLICIES[event.agent_type](event, ctx) : ALLOW;
}
