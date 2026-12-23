import type { AgentEntry } from "../config.ts";
import { type AgentOutcome } from "../model.ts";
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
    secrets?: {
        clientLogin: readonly string[];
    };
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
    mcpProxy?: {
        executable: string;
        script: string;
    };
    /**
     * 0.8.0 (issue #206 R5): the attempt's MCP broker. Present, each proxied server is given to the
     * client as a relay to it (its token only: the server's own variables stay with the broker).
     */
    mcpBroker?: {
        socket: string;
        tokens: Readonly<Record<string, string>>;
    };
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
export declare const PROVIDER_FAILURES: readonly ["usage-limit", "auth-lost", "provider-outage"];
export type ProviderFailure = (typeof PROVIDER_FAILURES)[number];
/**
 * Reads a failed run's text for a provider refusal. A heuristic over the client's own error
 * wording: it is consulted only for a run that already failed (a non-zero exit), it decides only
 * when and on which authorized agent the job is tried again, and anything it does not recognise
 * stays an ordinary failed exit. The first match in this order wins.
 */
export declare function providerFailureIn(text: string, patterns: Readonly<Record<ProviderFailure, readonly (RegExp | string)[]>>): ProviderFailure | null;
/**
 * Wording of the built-in clients' own provider errors. Phrases, and a status code only next to
 * the word that makes it one: a bare number or a word such as "unauthorized" appears in any
 * project's failing tests.
 */
export declare const COMMON_PROVIDER_PATTERNS: Readonly<Record<ProviderFailure, readonly RegExp[]>>;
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
    judgeAuth(result: {
        code: number | null;
        stdout: string;
        stderr: string;
    }, accepted: readonly string[]): AuthJudgement;
    launch(input: LaunchInput): Launch;
    readOutcome(result: ProcessResult, readScratch: (name: string) => string | null): AgentOutcome | null;
    /**
     * Optional: whether a failed run (non-zero exit) was the provider refusing: a usage limit, a
     * lost sign-in, an outage. Null when the failure is anything else or cannot be told.
     */
    classifyFailure?(result: ProcessResult): ProviderFailureFinding | null;
    /** 0.9.0, optional: the token usage the client reported for the run. Counts only. */
    readUsage?(result: ProcessResult): ObservedUsage;
}
/** `1.2.3` comparison; anything unparsable compares as older (fail closed). */
export declare function versionAtLeast(version: string | null, min: string): boolean;
export declare const firstSemver: (text: string) => string | null;
/** The line an agent may print to report its outcome when the client has no structured output. */
export declare const OUTCOME_LINE = "COMFORGE-OUTCOME ";
/** Finds the last `COMFORGE-OUTCOME {json}` in text and validates it. */
export declare function outcomeFromText(text: string): AgentOutcome | null;
export declare function validOutcome(value: unknown): AgentOutcome | null;
export declare const OUTCOME_EXAMPLE: string;
export declare class AgentRegistry {
    private readonly adapters;
    constructor(adapters: readonly AgentAdapter[]);
    /** Trusted input only: built-in code, or a definition from the trusted local configuration. */
    register(adapter: AgentAdapter): void;
    get(id: string): AgentAdapter | null;
    ids(): string[];
}
export declare class ExecutableRefusal extends Error {
    constructor(message: string);
}
/**
 * The real path of the client executable: the configured absolute path, or the first match on
 * PATH. Refused when it is not a regular executable file, is writable by group or others, or lies
 * inside a repository checkout (a repository must never choose the program that runs it).
 */
export declare function resolveExecutable(adapter: AgentAdapter, entry: AgentEntry, options: {
    pathVariable: string;
    forbiddenRoots: readonly string[];
}): string;
/**
 * The agent's whole environment: a short allowlist, a PATH of the client's own directory, the
 * configured directories and the system ones, and nothing secret. GitHub and model API
 * credentials are never passed: the agent cannot push (the lifecycle delivers), and the client
 * signs in with its own stored subscription login, not an API key the dispatcher might hold.
 */
export declare function agentEnvironment(source: Readonly<Record<string, string | undefined>>, executable: string, entry: AgentEntry, extra?: Readonly<Record<string, string>>): Record<string, string>;
