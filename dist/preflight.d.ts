import type { Reason } from "./model.ts";
import { type EffectivePolicy } from "./policy.ts";
/**
 * 0.4.0 (issue #175 revision, R2): the launch preflight, in the launch's own context: the
 * governed checkout the agent will work in, the PATH and policy it will have. The dispatcher runs
 * it on the launch path after the checkout is prepared and before a launch is recorded, so a
 * failure here spends nothing; `doctor` reports the parts it can check without a checkout.
 *
 * Passive only: programs are resolved on the agent's PATH (never run), the checkout's committed
 * client settings are read as data, and the one probe is `git ls-files` in the fresh checkout,
 * run by the supervisor, never by the agent. Nothing from the repository is executed. Findings
 * carry names and closed codes, never file contents, values or paths outside the checkout.
 */
export declare const PREFLIGHT_CHECKS: readonly [
/** The repository's agent policy can be enforced by this client (or is acknowledged). */
"policy", 
/** Programs the operator declared the agent's work needs (`agentPolicy.requires`). */
"required-programs", 
/** The client's project hooks: each hook's program resolves on the agent's PATH. */
"hook-commands", 
/** The repository's validation commands: present, and allowed by an enforced policy. */
"validation-commands", 
/** Each command an enforced policy allows: its program resolves. */
"policy-commands", 
/** Each MCP server the policy gives: a regular executable outside any checkout. */
"mcp-servers", 
/** No `.env` file provisioned into the checkout (a committed one is the repository's own). */
"env-files", 
/** The checkout's client settings do not allow more than an enforced policy. */
"client-settings", 
/** An owner's answer to the agent's request can be handed to the next launch. */
"answer-input", 
/**
 * 0.5.0 (issue #178): the repository's named secrets: the client can carry them, the grant
 * approves their scope, none is a control-plane credential, each required one has a value.
 */
"secrets", 
/**
 * Issue #181 (5): what the repository's verification needs beyond its commands is installed
 * where the lifecycle runs (the validation engine of `verification.security`).
 */
"verification"];
export type PreflightCheckId = (typeof PREFLIGHT_CHECKS)[number];
export interface PreflightFinding {
    check: PreflightCheckId;
    ok: boolean;
    /** The job's reason when it fails. */
    reason: Reason | null;
    /** Where the fix belongs. */
    source: "repository-policy" | "dispatch-config" | "repository" | "checkout-setup"
    /** 0.5.0 (issue #178): the job's authorization does not cover it; a new grant does. */
     | "authorization";
    /** True: fixing the named cause and retrying can succeed with the same authorization. */
    retryable: boolean;
    /** One sentence for a person. */
    remediation: string;
    /** Names and codes only. */
    detail: Record<string, string | number | boolean | null>;
}
export interface PreflightInput {
    checkout: string;
    policy: EffectivePolicy;
    /** The PATH the agent will have (`agentEnvironment` under the policy). */
    agentPath: string;
    /** Whether the client runs the checkout's project hooks (`.claude/settings.json`). */
    projectHooks: boolean;
    /** Under an enforced policy: the client's allowlist, to compare its project settings with. */
    allowedTools?: readonly string[];
    /** The repository's validation commands, from the lifecycle's trusted configuration. */
    validation: readonly {
        name: string;
        run: readonly string[];
        requires?: {
            programs?: readonly string[];
        };
    }[] | null;
    /** `.env*` regular files the boundary scan found (names inside the checkout). */
    envFiles: readonly string[];
    /** Roots an MCP server's program must not lie in (the primary and governed checkouts). */
    forbiddenRoots: readonly string[];
    /** Revision 2 (R8): the dispatcher's MCP proxy (runtime and script), checked like a server. */
    mcpProxy?: {
        executable: string;
        script: string;
    };
    /**
     * 0.8.0 (issue #206 R5): names set in the dispatcher's environment (values never), to check a
     * remote MCP server's credential before a launch is spent.
     */
    dispatcherEnv?: readonly string[];
    /** Which of `names` the checkout tracks; null when Git cannot say. Injectable for tests. */
    tracked?: (checkout: string, names: readonly string[]) => Set<string> | null;
}
/** Where a program word resolves: on the agent's PATH, or (with a slash) in the checkout. */
export declare function resolveProgram(word: string, checkout: string, agentPath: string): string | null;
/** A hook's command as words: the project-dir variable filled in, quotes and assignments dropped. */
export declare function hookWords(command: string, checkout: string): string[] | null;
/**
 * Issue #181 (10): `env` keys in a repository's committed client settings that choose a model, a
 * token budget or what the client reports about itself, and so grant nothing: no tool, command,
 * directory, endpoint, proxy or credential. Under an enforced policy an `env` block of only these
 * (string values, bounded) is not a widening; any other key still is, and is named.
 */
export declare const BENIGN_SETTINGS_ENV: Set<string>;
/** Git's own answer, in the fresh checkout, with a minimal environment. */
export declare function gitTracked(checkout: string, names: readonly string[]): Set<string> | null;
export declare function runPreflight(input: PreflightInput): PreflightFinding[];
/** The first failure, which decides the job's reason; null when every check passed. */
export declare const firstFailure: (findings: readonly PreflightFinding[]) => PreflightFinding | null;
