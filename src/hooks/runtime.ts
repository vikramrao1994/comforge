/**
 * What every client adapter of the tool-call policy shares: the hook's arguments, the decision
 * over one or more calls, and the redacted local decision log. An adapter only turns its client's
 * event into `ToolCall`s and the outcome into its client's answer; nothing here knows a client.
 */
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { gitCommonDir } from "./paths.ts";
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
import { lookupTdd, tddFindings, tddMessage } from "./tdd.ts";

export const MAX_EVENT_BYTES = 1024 * 1024;
const TELEMETRY_CAP_BYTES = 1024 * 1024;
/** A server name the hook arguments may declare: what an MCP configuration key can hold. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAX_DECLARED_SERVERS = 32;

export interface HookOptions {
  mode: Mode;
  /**
   * The mode for the phase-aware TDD rules alone; omitted, they follow `mode`. Lets a repository
   * keep the general rules in observe while preventing out-of-phase writes of an enforce task.
   * It never lowers a general denial: the general rules are decided first, by `mode` only.
   */
  tddMode?: Mode;
  failClosed: boolean;
  /** Owner-declared MCP server identities, fixed by the hook's own configuration. */
  servers: McpIdentities;
}

/** The mode the TDD rules run under: `--tdd-mode`, or the general mode when it is omitted. */
export const effectiveTddMode = (o: Pick<HookOptions, "mode" | "tddMode">): Mode =>
  o.tddMode ?? o.mode;

/** Whether the hook evaluates anything: off for both the general and the TDD rules is a no-op. */
export const hookActive = (o: Pick<HookOptions, "mode" | "tddMode">): boolean =>
  o.mode !== "off" || effectiveTddMode(o) !== "off";

/** `--fail-closed` needs something that enforces: the general rules or the TDD rules. */
export const mayFailClosed = (o: Pick<HookOptions, "mode" | "tddMode">): boolean =>
  o.mode === "enforce" || effectiveTddMode(o) === "enforce";

/**
 * Parses the hook's arguments, which the owner's configuration fixes: nothing in an event, the
 * environment or the repository can change the mode or the declared server identities.
 */
export function parseHookArgs(argv: readonly string[]): HookOptions | { error: string } {
  let mode: string | undefined;
  let tddMode: string | undefined;
  let failClosed = false;
  const github: string[] = [];
  const other: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--mode") mode = argv[++i];
    else if (a.startsWith("--mode=")) mode = a.slice(7);
    else if (a === "--tdd-mode") tddMode = argv[++i] ?? "";
    else if (a.startsWith("--tdd-mode=")) tddMode = a.slice(11);
    else if (a === "--fail-closed") failClosed = true;
    else if (a === "--github-server" || a === "--other-server") {
      const name = argv[++i] ?? "";
      if (!SERVER_NAME.test(name)) return { error: `${a} takes an MCP server name` };
      (a === "--github-server" ? github : other).push(name);
    } else return { error: `unknown argument ${JSON.stringify(a.slice(0, 40))}` };
  }
  if (!(MODES as readonly string[]).includes(mode ?? ""))
    return { error: `--mode takes ${MODES.join(", ")}` };
  if (tddMode !== undefined && !(MODES as readonly string[]).includes(tddMode))
    return { error: `--tdd-mode takes ${MODES.join(", ")}` };
  if (github.length + other.length > MAX_DECLARED_SERVERS)
    return { error: `at most ${MAX_DECLARED_SERVERS} declared MCP servers` };
  if (github.some((g) => other.includes(g)))
    return { error: "a server cannot be declared both --github-server and --other-server" };
  return {
    mode: mode as Mode,
    ...(tddMode !== undefined ? { tddMode: tddMode as Mode } : {}),
    failClosed,
    servers: { github, other },
  };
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

const mayWrite = (c: ToolCall) => c.kind === "file-write" || c.kind === "shell";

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
  let outcome = denying.length
    ? (denying.sort((a, b) => rank(b) - rank(a))[0] as Outcome)
    : (outcomes[0] as Outcome);
  // The initiative's TDD phase, read only for calls that may write and only when the TDD rules
  // run (`--tdd-mode`, defaulting to `--mode`). A general denial is final: the TDD rules can add
  // a denial, never remove one.
  const tddMode = effectiveTddMode(options);
  let tddWouldDeny = false;
  if (tddMode !== "off" && outcome.effect !== "deny" && calls.some(mayWrite)) {
    const lookup = lookupTdd(projectDir);
    const findings = calls.flatMap((c) => tddFindings(c, projectDir, lookup));
    const top = findings.sort((a, b) => RANK[b.class] - RANK[a.class])[0];
    if (top) {
      const decision = { action: "deny" as const, ...top, findings };
      // Both the hook's TDD mode and the task's pinned TDD policy must enforce for a denial;
      // otherwise it is recorded. No task (state unreadable): the hook's TDD mode decides.
      const enforce =
        tddMode === "enforce" && (lookup.kind !== "active" || lookup.state.mode === "enforce");
      if (enforce)
        outcome = { effect: "deny", decision, message: tddMessage(top.code, top.matched, lookup) };
      else {
        // A general would-deny (observe) stays the recorded decision.
        if (outcome.decision.action === "pass")
          outcome = { effect: tddMode === "observe" ? "observe" : "pass-through", decision };
        tddWouldDeny = true;
      }
    }
  }
  const d = outcome.decision;
  const first = calls[0] as ToolCall;
  if (options.mode === "observe" || tddMode === "observe" || d.action === "deny" || tddWouldDeny)
    record(projectDir, {
      schema: "comforge-hook-decision/v1",
      policy: POLICY_VERSION,
      at: new Date().toISOString(),
      client,
      mode: options.mode,
      ...(options.tddMode !== undefined ? { tddMode: options.tddMode } : {}),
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

export { gitCommonDir, worktreeRoot } from "./paths.ts";
export { patchTargets } from "./policy.ts";
