/**
 * PreToolUse hook for this repository's Claude Code subagents: `bun tooling/agents/roleGuard.ts`.
 * Run by .claude/settings.json for every tool call (matcher `.*`) and again by the frontmatter of
 * each guarded agent. The decision is `decide` of tooling/agents/policy.ts.
 *
 * Fail-closed on its own: Claude Code treats a hook that crashes or exits 1 as a non-blocking
 * error (and honours `onFailure: "block"` only from v2.1.295), so every error here exits 2. A call
 * without a guarded `agent_type` (the primary session) exits 0 immediately and adds nothing.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Context,
  type Contract,
  decide,
  type HookEvent,
  IMPLEMENTER,
  isGuardedRole,
  normalizeAbsolute,
  type PathFacts,
  parseContract,
} from "./policy.ts";

/** Where the primary keeps delegation contracts: the Git common directory, outside any worktree. */
export function contractsDir(gitCommonDir: string): string {
  return path.join(gitCommonDir, "comforge-agents", "contracts");
}

export function gitCommonDir(cwd: string): string | null {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd,
    encoding: "utf8",
  });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function gitTopLevel(cwd: string): string | null {
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function loadContracts(
  dir: string,
  now: Date,
): { contracts: Contract[]; problems: string[] } {
  const contracts: Contract[] = [];
  const problems: string[] = [];
  if (!existsSync(dir)) return { contracts, problems };
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(dir, name);
    let parsed: Contract | string;
    try {
      parsed = lstatSync(file).isSymbolicLink()
        ? "is a symbolic link"
        : parseContract(JSON.parse(readFileSync(file, "utf8")), now);
    } catch (e) {
      parsed = `unreadable (${(e as Error).message.split("\n")[0]})`;
    }
    if (typeof parsed === "string") problems.push(`${name}: ${parsed}`);
    else if (`${parsed.task}.json` !== name)
      problems.push(`${name}: task ${parsed.task} does not match the file name`);
    else {
      try {
        // The contract binds a real directory, not a link to one.
        if (realpathSync(parsed.worktree) !== parsed.worktree)
          problems.push(`${name}: worktree is not a canonical path`);
        else contracts.push(parsed);
      } catch {
        problems.push(`${name}: worktree ${parsed.worktree} does not exist`);
      }
    }
  }
  return { contracts, problems };
}

/** Resolves the deepest existing ancestor through symlinks; a dangling link cannot be resolved. */
export function pathFacts(absolutePath: string): PathFacts {
  let isSymlink = false;
  try {
    isSymlink = lstatSync(absolutePath).isSymbolicLink();
  } catch {}
  let head = absolutePath;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(head);
      return { realPath: normalizeAbsolute(path.join(real, ...tail.reverse())), isSymlink };
    } catch {
      if (head === "/" || isSymlink) return { realPath: null, isSymlink };
      tail.push(path.basename(head));
      head = path.dirname(head);
    }
  }
}

function canonical(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

export function buildContext(event: HookEvent, now = new Date()): Context {
  const cwd = event.cwd && path.isAbsolute(event.cwd) ? event.cwd : process.cwd();
  const top = gitTopLevel(cwd);
  const common = gitCommonDir(cwd);
  const loaded =
    event.agent_type === IMPLEMENTER && common
      ? loadContracts(contractsDir(common), now)
      : { contracts: [], problems: common ? [] : ["not inside a Git repository"] };
  const roots = [
    top,
    process.env.CLAUDE_PROJECT_DIR,
    canonical(tmpdir()),
    ...loaded.contracts.map((c) => c.worktree),
  ]
    .filter((r): r is string => typeof r === "string" && r.length > 0)
    .map(canonical);
  return {
    readRoots: [...new Set(roots)],
    contracts: loaded.contracts,
    contractProblems: loaded.problems,
    facts: pathFacts,
  };
}

function main(): number {
  let event: HookEvent;
  try {
    event = JSON.parse(readFileSync(0, "utf8")) as HookEvent;
  } catch {
    process.stderr.write(
      "role guard: the hook event is not JSON, so the call is blocked (fail-closed).\n",
    );
    return 2;
  }
  if (!isGuardedRole(event.agent_type)) return 0;
  const decision = decide(event, buildContext(event));
  if (decision.allow) return 0;
  process.stderr.write(`${decision.reason}\n`);
  return 2;
}

if (import.meta.main) {
  let code = 2;
  try {
    code = main();
  } catch (e) {
    process.stderr.write(
      `role guard: internal error, so the call is blocked (fail-closed): ${(e as Error).message}\n`,
    );
  }
  process.exit(code);
}
