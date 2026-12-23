import { accessSync, constants, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { AgentEntry } from "../config.ts";
import { type AgentOutcome, OutcomeSchema, SCHEMAS, SECRET_ENV } from "../model.ts";
import type { EffectivePolicy, PolicySupport } from "../policy.ts";
import type { LaunchProfile, ProfileSupport } from "../profiles.ts";
import type { ProcessResult } from "../supervisor.ts";
import type { ObservedUsage } from "../usage.ts";

/**
 * An agent adapter: how one locally installed coding-agent client is checked and launched
 * headless. The built-in adapters are code, registered by the embedding program
 * (`new AgentRegistry([...])`); for them the dispatch configuration can only choose and narrow,
 * never name a flag, a shell line or a prompt. A declared adapter (`./declared.ts`) is the one
 * exception: its fixed argument list is data in that same trusted local configuration.
 *
 * Every adapter launches with the client's own permission system and hooks in force. None passes
 * a permission bypass (`--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`,
 * OpenCode's `--auto`) or a mode that skips hooks or the client's own sign-in (`--bare`).
 */

export interface AgentCapabilities {
  /** `inspectable`: the client reports its sign-in method without revealing a secret. */
  auth: "inspectable" | "unverifiable";
  /** The client validates its final answer against a JSON schema. */
  structuredOutput: boolean;
  /** How the prompt reaches the client. */
  prompt: "stdin" | "argument";
  /**
   * When the repository's installed Comforge hooks run in headless mode: `always` (Claude Code's
   * project settings), `trusted-only` (Codex runs project hooks only after the person trusted
   * them), `plugin` (OpenCode's plugin, when installed). Reported by `doctor`; the hooks are a
   * check, never a sandbox.
   */
  hooks: "always" | "trusted-only" | "plugin";
  /** Cancellation is the dispatcher's: the process group is ended. */
  cancellation: "process-group";
  /** The client never waits for a person: anything that would prompt is refused or ends. */
  interactive: false;
  /**
   * 0.4.0 (issue #175 revision, R1): which parts of a repository's agent policy this client can
   * enforce. Absent: none (a repository in `enforce` mode refuses it unless acknowledged).
   */
  policy?: PolicySupport;
  /**
   * 0.4.0 (issue #175 revision, R3): how a person's answer reaches the agent. `checkpoint`: the
   * run ends blocked with a typed request in its outcome, and an answer continues it as a new
   * launch. Absent (`none`): a request in the outcome is not acted on (the job is `agent-blocked`).
   * No adapter offers live pause and resume.
   */
  intervention?: "checkpoint" | "none";
  /**
   * 0.5.0 (issue #178): this client can be given a repository's named development secrets in its
   * process environment. `clientLogin`: patterns of the variables that would change the client's
   * own sign-in or provider (an API key that replaces its subscription login); a secret named by
   * one is refused for it. Absent: the client is refused any secret (a client that reads provider
   * keys from its environment for its own model calls cannot keep the two apart).
   */
  secrets?: { clientLogin: readonly string[] };
  /**
   * 0.9.0 (issue #216, R2): the model, effort and token options the client documents. Absent: a
   * launch uses the client's own defaults and a request for anything else is refused.
   */
  profile?: ProfileSupport;
}

export interface LaunchInput {
  prompt: string;
  cwd: string;
  /** A private directory for files the client reads or writes (schemas, last message). */
  scratch: string;
  entry: AgentEntry;
  /** Git metadata directories a commit in `cwd` writes (absolute); for sandboxed clients. */
  gitWritable?: readonly string[];
  /**
   * 0.4.0: the repository's effective agent policy. In `enforce` mode an adapter that declares
   * support configures its client to enforce it (and must not widen it); `entry` already carries
   * the policy's PATH and variables.
   */
  policy?: EffectivePolicy;
  /** 0.9.0: the approved model, effort and limits, already checked against `capabilities.profile`. */
  profile?: LaunchProfile;
  /** Values of the variables the policy's MCP servers name (never a secret-looking name). */
  mcpEnv?: Readonly<Record<string, string>>;
  /** Revision 2 (R8): how to start the dispatcher's MCP proxy (its runtime and script). */
  mcpProxy?: { executable: string; script: string };
  /**
   * 0.8.0 (issue #206 R5): the attempt's MCP broker. Present, each proxied server is given to the
   * client as a relay to it (its token only: the server's own variables stay with the broker).
   */
  mcpBroker?: { socket: string; tokens: Readonly<Record<string, string>> };
}

export interface Launch {
  args: string[];
  stdin?: string;
  /** Files to write into `scratch` before the launch (name → content). */
  files?: Record<string, string>;
}

export interface AuthJudgement {
  ok: boolean;
  /** The sign-in method as the client names it (never an account or a secret). */
  method: string | null;
  reason?: "agent-auth-missing" | "agent-auth-unaccepted";
}

/** Why a provider refused a run, when the client's failure says so. */
export const PROVIDER_FAILURES = ["usage-limit", "auth-lost", "provider-outage"] as const;
export type ProviderFailure = (typeof PROVIDER_FAILURES)[number];

/**
 * Reads a failed run's text for a provider refusal. A heuristic over the client's own error
 * wording: it is consulted only for a run that already failed (a non-zero exit), it decides only
 * when and on which authorized agent the job is tried again, and anything it does not recognise
 * stays an ordinary failed exit. The first match in this order wins.
 */
export function providerFailureIn(
  text: string,
  patterns: Readonly<Record<ProviderFailure, readonly (RegExp | string)[]>>,
): ProviderFailure | null {
  const sample = text.slice(-16_384);
  const lower = sample.toLowerCase();
  for (const kind of PROVIDER_FAILURES)
    for (const p of patterns[kind])
      if (typeof p === "string" ? lower.includes(p.toLowerCase()) : p.test(sample)) return kind;
  return null;
}

/**
 * Wording of the built-in clients' own provider errors. Phrases, and a status code only next to
 * the word that makes it one: a bare number or a word such as "unauthorized" appears in any
 * project's failing tests.
 */
export const COMMON_PROVIDER_PATTERNS: Readonly<Record<ProviderFailure, readonly RegExp[]>> = {
  "usage-limit": [
    /usage limit/i,
    /hit your (?:usage |session |weekly |\d+-hour )?limit/i,
    /(?:session|weekly|\d+-hour) limit reached/i,
    /rate[ _-]limit(?:ed|_error| exceeded| reached)/i,
    /quota (?:exceeded|exhausted)|exceeded your current quota|insufficient_quota/i,
    /credit balance is too low/i,
    /too many requests/i,
    /(?:api error|http error)[ :=]{1,3}429\b/i,
  ],
  "auth-lost": [
    /not logged in/i,
    /please run \/login/i,
    /authentication_error/i,
    /invalid api key/i,
    /oauth token (?:has )?expired/i,
    /(?:api error|http error)[ :=]{1,3}401\b/i,
  ],
  "provider-outage": [
    /overloaded_error|\boverloaded\b/i,
    /service unavailable/i,
    /bad gateway/i,
    /stream disconnected/i,
    /(?:api error|http error)[ :=]{1,3}(?:500|502|503|504|529)\b/i,
    /\bE(?:CONNRESET|TIMEDOUT|AI_AGAIN)\b/,
  ],
};

/**
 * A provider failure and how it is known: `structured` from the client's own error envelope,
 * `text` from wording in what it printed. Only structured evidence rests the agent for every
 * job; wording makes this one job wait, so a line an agent printed cannot stall the queue.
 */
export interface ProviderFailureFinding {
  kind: ProviderFailure;
  evidence: "structured" | "text";
}

export interface AgentAdapter {
  readonly id: string;
  readonly title: string;
  /** The executable name looked up on PATH when the configuration names no absolute path. */
  readonly command: string;
  /** The oldest client version whose headless contract this adapter was verified against. */
  readonly minVersion: string;
  readonly capabilities: AgentCapabilities;
  readonly versionArgs: readonly string[];
  parseVersion(output: string): string | null;
  /** Arguments of the client's own sign-in status command; null when it has none safe to run. */
  readonly authArgs: readonly string[] | null;
  /** The methods accepted by default: the client's own subscription sign-in only. */
  readonly defaultAuthMethods: readonly string[];
  judgeAuth(
    result: { code: number | null; stdout: string; stderr: string },
    accepted: readonly string[],
  ): AuthJudgement;
  launch(input: LaunchInput): Launch;
  readOutcome(
    result: ProcessResult,
    readScratch: (name: string) => string | null,
  ): AgentOutcome | null;
  /**
   * Optional: whether a failed run (non-zero exit) was the provider refusing: a usage limit, a
   * lost sign-in, an outage. Null when the failure is anything else or cannot be told.
   */
  classifyFailure?(result: ProcessResult): ProviderFailureFinding | null;
  /** 0.9.0, optional: the token usage the client reported for the run. Counts only. */
  readUsage?(result: ProcessResult): ObservedUsage;
}

/** `1.2.3` comparison; anything unparsable compares as older (fail closed). */
export function versionAtLeast(version: string | null, min: string): boolean {
  if (!version) return false;
  const parse = (v: string) => v.split(".").map((p) => Number.parseInt(p, 10));
  const a = parse(version);
  const b = parse(min);
  if (a.length < 3 || a.some((n) => !Number.isFinite(n))) return false;
  for (let i = 0; i < 3; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    if (x !== y) return x > y;
  }
  return true;
}

export const firstSemver = (text: string): string | null =>
  /(?:^|[^0-9.])v?(\d+\.\d+\.\d+)(?![0-9])/.exec(text)?.[1] ?? null;

/** The line an agent may print to report its outcome when the client has no structured output. */
export const OUTCOME_LINE = "COMFORGE-OUTCOME ";

/** Finds the last `COMFORGE-OUTCOME {json}` in text and validates it. */
export function outcomeFromText(text: string): AgentOutcome | null {
  let found: AgentOutcome | null = null;
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(OUTCOME_LINE);
    if (at < 0) continue;
    try {
      const parsed = OutcomeSchema.safeParse(JSON.parse(line.slice(at + OUTCOME_LINE.length)));
      if (parsed.success) found = parsed.data;
    } catch {
      // Not JSON.
    }
  }
  return found;
}

export function validOutcome(value: unknown): AgentOutcome | null {
  const parsed = OutcomeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const OUTCOME_EXAMPLE = `${OUTCOME_LINE}{"schema":"${SCHEMAS.outcome}","status":"completed","summary":"…"}`;

export class AgentRegistry {
  private readonly adapters = new Map<string, AgentAdapter>();
  constructor(adapters: readonly AgentAdapter[]) {
    for (const a of adapters) this.register(a);
  }
  /** Trusted input only: built-in code, or a definition from the trusted local configuration. */
  register(adapter: AgentAdapter): void {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(adapter.id)) throw new TypeError("invalid agent id");
    if (this.adapters.has(adapter.id))
      throw new TypeError(`agent ${adapter.id} is registered twice`);
    this.adapters.set(adapter.id, adapter);
  }
  get(id: string): AgentAdapter | null {
    return this.adapters.get(id) ?? null;
  }
  ids(): string[] {
    return [...this.adapters.keys()].sort();
  }
}

export class ExecutableRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutableRefusal";
  }
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/**
 * The real path of the client executable: the configured absolute path, or the first match on
 * PATH. Refused when it is not a regular executable file, is writable by group or others, or lies
 * inside a repository checkout (a repository must never choose the program that runs it).
 */
export function resolveExecutable(
  adapter: AgentAdapter,
  entry: AgentEntry,
  options: { pathVariable: string; forbiddenRoots: readonly string[] },
): string {
  const candidates = entry.executable
    ? [entry.executable]
    : options.pathVariable
        .split(path.delimiter)
        .filter((d) => path.isAbsolute(d))
        .map((d) => path.join(d, adapter.command));
  for (const candidate of candidates) {
    let real: string;
    try {
      real = realpathSync(candidate);
      accessSync(real, constants.X_OK);
    } catch {
      if (entry.executable) throw new ExecutableRefusal(`${candidate} is not an executable file`);
      continue;
    }
    const stat = statSync(real);
    if (!stat.isFile()) throw new ExecutableRefusal(`${real} is not a regular file`);
    if ((stat.mode & 0o022) !== 0)
      throw new ExecutableRefusal(`${real} is writable by group or others`);
    for (const root of options.forbiddenRoots) {
      let realRoot = root;
      try {
        realRoot = realpathSync(root);
      } catch {
        // A root that does not exist contains nothing.
      }
      if (inside(real, realRoot))
        throw new ExecutableRefusal(`${real} lies inside a repository checkout`);
    }
    return real;
  }
  throw new ExecutableRefusal(`${adapter.command} was not found on PATH`);
}

/** Variables every agent gets from the dispatcher's own environment, when set. */
const BASE_ENV = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL", "TZ"];

const SYSTEM_PATH = [
  "/usr/local/bin",
  "/opt/homebrew/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
];

/**
 * The agent's whole environment: a short allowlist, a PATH of the client's own directory, the
 * configured directories and the system ones, and nothing secret. GitHub and model API
 * credentials are never passed: the agent cannot push (the lifecycle delivers), and the client
 * signs in with its own stored subscription login, not an API key the dispatcher might hold.
 */
export function agentEnvironment(
  source: Readonly<Record<string, string | undefined>>,
  executable: string,
  entry: AgentEntry,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [...BASE_ENV, ...entry.passEnv]) {
    if (SECRET_ENV.test(name)) continue;
    const value = source[name];
    if (typeof value === "string" && value.length > 0 && value.length < 4096) env[name] = value;
  }
  const dirs = [path.dirname(executable), ...entry.path, ...SYSTEM_PATH];
  env.PATH = [...new Set(dirs)].join(path.delimiter);
  env.TERM = "dumb";
  env.NO_COLOR = "1";
  for (const [k, v] of Object.entries(extra)) if (!SECRET_ENV.test(k)) env[k] = v;
  return env;
}
