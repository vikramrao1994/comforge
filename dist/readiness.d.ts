import { type EffectivePolicy } from "./policy.ts";
/**
 * 0.8.0 (issue #206, R1): whether a repository's declared checks can be *attempted* by a job of
 * this dispatcher, before anyone authorizes it. One deterministic planner; clients (Studio, the
 * CLI, MCP) show its findings and decide nothing themselves.
 *
 * Passive, like the launch preflight: a program is resolved on a PATH and never run, a command is
 * matched against the enforced allowlist, a value is a bound *name*. Network and browser needs
 * are declared, not probed: `unknown`, never `ready`. `ready` means "nothing known stands in the
 * way at this time", not that a check will pass, nor that a value works with its provider.
 */
export declare const READINESS_STATUSES: readonly ["ready", "missing", "forbidden", "unknown", "owner-pending"];
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];
/** A declared check, from the repository's trusted configuration (never from the candidate). */
export interface DeclaredCheck {
    name: string;
    run: readonly string[];
    /** `validation.commands` are required; `verification.optional` are not. */
    required: boolean;
    /**
     * 0.8.0: the trusted configuration lets an approval defer it to the owner. A deferrable check
     * that cannot run here is `owner-pending`, not blocking: an approval may name it, and the job
     * then delivers a draft at most, with the check not run.
     */
    defer?: "owner";
    requires?: {
        programs?: readonly string[];
        values?: readonly string[];
        network?: boolean;
        browser?: boolean;
    };
}
export declare const READINESS_REASONS: readonly [
/** A program is not on the PATH of the phase that runs it. */
"program-missing", 
/** An enforced policy does not allow the agent to run the command. */
"command-denied", 
/** The client's own settings decide (policy not enforced): not knowable here. */
"command-unchecked", 
/**
 * Under the client's own settings, Claude Code's rules the dispatcher passes do not allow it:
 * only the person's own client settings could (issue #206, R1 follow-up).
 */
"command-not-in-client-rules", 
/** A declared value is not bound to the verification phase of this repository. */
"value-unbound", 
/** Declared network need: not probed. */
"network-not-probed", 
/** Declared browser runtime: not probed. */
"browser-not-probed", 
/** 0.8.0 (issue #206 R4): the owner's probe could not reach the network from here. */
"network-unreachable", 
/** 0.8.0 (issue #206 R4): the owner's probe found no browser runtime here. */
"browser-missing"];
export type ReadinessReason = (typeof READINESS_REASONS)[number];
export interface ReadinessFinding {
    status: Exclude<ReadinessStatus, "ready">;
    reason: ReadinessReason;
    /** Which run of the check: the agent's (it is told to run checks) or verification's. */
    phase: "agent" | "verification";
    /** A program or variable name, or the check's own command words. Never a path or a value. */
    subject: string;
    /** One sentence for a person: what to change, and where. */
    remedy: string;
}
export interface CheckReadiness {
    name: string;
    required: boolean;
    status: ReadinessStatus;
    findings: ReadinessFinding[];
}
export interface ReadinessInput {
    checks: readonly DeclaredCheck[];
    policy: EffectivePolicy;
    /** The PATH the agent will have (`agentEnvironment` under the policy). */
    agentPath: string;
    /**
     * Under `inherit`, the allow rules the dispatcher passes the client (Claude Code's
     * `allowedTools`), when it passes any; null for a client whose rules are not known here.
     */
    clientRules?: readonly string[] | null;
    /** The PATH verification runs with (the dispatcher's own environment). */
    verificationPath: string;
    /** Names bound to this repository's verification phase (`agentPolicy.secrets.pass`). */
    verifyValues: readonly string[];
    /** Injectable for tests: where a program resolves, or null. */
    resolve?: (program: string, path: string) => string | null;
    /** 0.8.0 (issue #206 R4): what the owner's own probe found, when they ran one. */
    probed?: {
        network: "reachable" | "unreachable";
        browser: "found" | "not-found";
    } | null;
}
/**
 * Whether Claude Code's allow rules allow a command, as the client matches them: `Bash` or
 * `Bash(*)` allows any; `Bash(words)` exactly those words; `Bash(words *)` and the legacy
 * `Bash(words:*)` those words alone or followed by arguments, never a longer word
 * (`Bash(bun run test:*)` does not allow `bun run test:e2e`). Anything else allows nothing here.
 */
export declare function clientRuleAllows(rules: readonly string[], run: readonly string[]): boolean;
export declare function planReadiness(input: ReadinessInput): {
    checks: CheckReadiness[];
    summary: {
        ready: number;
        blocked: number;
        unknown: number;
        optional: number;
        ownerPending: number;
    };
};
/**
 * 0.8.0 (issue #206 R4 §1): whether each MCP server a repository's policy names can start and
 * be held for one agent, before any authorization. Nothing is started: a handshake is the
 * owner's own act (`mcp-probe`).
 */
export interface McpServerReadiness {
    server: string;
    /**
     * ready: it can start and the client is held to it; missing: something it needs is absent;
     * unsupported: this client cannot be given exactly these servers (it gets none);
     * unverified: started as is (`declared`), so its tools and read-only claim are the operator's word.
     */
    status: "ready" | "missing" | "unsupported" | "unverified";
    reasons: ("command-missing" | "env-missing" | "secret-env-withheld" | "client-not-enforceable" | "declared-unverified"
    /** 0.8.0 (R5): a remote server's credential is not in the dispatcher's environment. */
     | "auth-missing")[];
    /** The variable names concerned (never values). */
    env: string[];
    /**
     * 0.8.0 (issue #206 R5): a remote server's probe, when the owner asked for one: the stage it
     * reached (`ok`: it listed its tools), the reason it stopped, and when. A handshake is not a
     * test: it proves the server answers, not that a tool does what a check needs.
     */
    probe?: {
        stage: "policy" | "dns" | "connect" | "auth" | "handshake" | "ok";
        reason: string | null;
        tools: number;
        at: string;
    };
}
/** The stage a remote probe stopped at, from its failure. */
export declare function probeStage(failure: string | null): NonNullable<McpServerReadiness["probe"]>["stage"];
export declare function mcpReadiness(input: {
    servers: readonly {
        id: string;
        command: string;
        env: readonly string[];
        mode: string;
        url?: string;
        auth?: {
            kind: string;
            secret?: string;
            refreshSecret?: string;
        };
    }[];
    enforcement: string;
    env: Readonly<Record<string, string | undefined>>;
    executable(file: string): boolean;
    secretEnv: RegExp;
}): McpServerReadiness[];
