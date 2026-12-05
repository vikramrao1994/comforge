/**
 * What every client adapter of the tool-call policy shares: the hook's arguments, the decision
 * over one or more calls, and the redacted local decision log. An adapter only turns its client's
 * event into `ToolCall`s and the outcome into its client's answer; nothing here knows a client.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import {
  decide,
  fingerprint,
  type McpIdentities,
  MODES,
  type Mode,
  type Outcome,
  POLICY_VERSION,
  type ToolCall,
} from "./policy.ts";

export const MAX_EVENT_BYTES = 1024 * 1024;
const TELEMETRY_CAP_BYTES = 1024 * 1024;
/** A server name the hook arguments may declare: what an MCP configuration key can hold. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAX_DECLARED_SERVERS = 32;

export interface HookOptions {
  mode: Mode;
  failClosed: boolean;
  /** Owner-declared MCP server identities, fixed by the hook's own configuration. */
  servers: McpIdentities;
}

/**
 * Parses the hook's arguments, which the owner's configuration fixes: nothing in an event, the
 * environment or the repository can change the mode or the declared server identities.
 */
export function parseHookArgs(argv: readonly string[]): HookOptions | { error: string } {
  let mode: string | undefined;
  let failClosed = false;
  const github: string[] = [];
  const other: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--mode") mode = argv[++i];
    else if (a.startsWith("--mode=")) mode = a.slice(7);
    else if (a === "--fail-closed") failClosed = true;
    else if (a === "--github-server" || a === "--other-server") {
      const name = argv[++i] ?? "";
      if (!SERVER_NAME.test(name)) return { error: `${a} takes an MCP server name` };
      (a === "--github-server" ? github : other).push(name);
    } else return { error: `unknown argument ${JSON.stringify(a.slice(0, 40))}` };
  }
  if (!(MODES as readonly string[]).includes(mode ?? ""))
    return { error: `--mode takes ${MODES.join(", ")}` };
  if (github.length + other.length > MAX_DECLARED_SERVERS)
    return { error: `at most ${MAX_DECLARED_SERVERS} declared MCP servers` };
  if (github.some((g) => other.includes(g)))
    return { error: "a server cannot be declared both --github-server and --other-server" };
  return { mode: mode as Mode, failClosed, servers: { github, other } };
}

/** The repository's Git directory shared by its worktrees, found without running git. */
export function gitCommonDir(start: string): string | null {
  let dir = path.resolve(start || ".");
  for (let i = 0; i < 64; i++) {
    const dotgit = path.join(dir, ".git");
    if (existsSync(dotgit)) {
      try {
        if (statSync(dotgit).isDirectory()) return dotgit;
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotgit, "utf8"));
        if (!m) return null;
        const gitdir = path.resolve(dir, (m[1] as string).trim());
        const common = path.join(gitdir, "commondir");
        return existsSync(common)
          ? path.resolve(gitdir, readFileSync(common, "utf8").trim())
          : gitdir;
      } catch {
        return null;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/** The working tree root above `start` (the directory holding `.git`), found without running git. */
export function worktreeRoot(start: string): string | null {
  let dir = path.resolve(start || ".");
  for (let i = 0; i < 64; i++) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

export const telemetryFile = (commonDir: string) =>
  path.join(commonDir, "comforge", "hook-decisions.jsonl");

/**
 * One redacted line per decision in the repository's Git directory: never the command, the
 * file path or an argument, only a short hash and length of the call. Local only; nothing is
 * sent anywhere. Bounded: past 1 MiB the file is rotated once.
 */
function record(projectDir: string, entry: Record<string, unknown>): void {
  try {
    const common = gitCommonDir(projectDir);
    if (!common) return;
    const file = telemetryFile(common);
    mkdirSync(path.dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > TELEMETRY_CAP_BYTES)
      renameSync(file, `${file}.1`);
    appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    // Telemetry never changes a decision.
  }
}

const RANK = { prohibited: 3, redirect: 2, opaque: 1 } as const;

/**
 * The outcome for one client tool call, which may hold several policy calls (a patch that
 * touches several files): the most severe denial wins, otherwise the first outcome. Records the
 * decision like the single-call path.
 */
export function decideEvent(
  client: string,
  tool: string,
  calls: readonly ToolCall[],
  projectDir: string,
  options: HookOptions,
  started: number,
  now: () => number,
): Outcome {
  const outcomes = calls.map((c) => decide(c, options.mode, options.servers));
  const denying = outcomes.filter((o) => o.decision.action === "deny");
  const rank = (o: Outcome) =>
    o.decision.action === "deny" ? RANK[o.decision.class] : Number.NEGATIVE_INFINITY;
  const outcome = denying.length
    ? (denying.sort((a, b) => rank(b) - rank(a))[0] as Outcome)
    : (outcomes[0] as Outcome);
  const d = outcome.decision;
  const first = calls[0] as ToolCall;
  if (options.mode === "observe" || d.action === "deny")
    record(projectDir, {
      schema: "comforge-hook-decision/v1",
      policy: POLICY_VERSION,
      at: new Date().toISOString(),
      client,
      mode: options.mode,
      tool: first.kind === "mcp" ? `mcp:${first.server}` : tool,
      decision: outcome.effect === "deny" ? "deny" : d.action === "deny" ? "would-deny" : "pass",
      ...(d.action === "deny" ? { code: d.code, class: d.class, matched: d.matched } : {}),
      call: fingerprint(
        calls.length === 1 ? first : { kind: "other", tool: JSON.stringify(calls) },
      ),
      ms: Math.round((now() - started) * 100) / 100,
    });
  return outcome;
}

export { patchTargets } from "./policy.ts";
