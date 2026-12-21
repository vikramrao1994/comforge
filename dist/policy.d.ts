import type { AgentAdapter } from "./agents/adapter.ts";
import type { AgentEntry, AgentPolicy, DispatchConfig } from "./config.ts";
import type { RemoteAuth } from "./mcpRemote.ts";
import { type SecretSource } from "./secrets.ts";
/**
 * 0.4.0 (issue #175 revision, R1): the agent policy in force for one repository and one client,
 * computed from the trusted local configuration only. Nothing read from a checkout, a
 * specification, an issue, a comment or an agent is an input here, so none of them can widen it.
 *
 * `inherit` is 0.3.0's behaviour, made explicit: the client's global settings
 * (`agents.clients.<id>`), its own MCP configuration and its user settings. `enforce` replaces
 * them with the repository's policy and default-denies the rest, and refuses a client that cannot
 * enforce a part of it unless the operator acknowledged that part for that client.
 *
 * What enforcement means here: the client's own permission system, configured by the dispatcher
 * (Claude Code's tool allowlist, its strict MCP configuration, its setting sources). It is not an
 * operating-system boundary and does not confine the network or what a permitted command reads.
 */
/** How a client enforces each part of a policy (adapter feature negotiation). */
export interface PolicySupport {
    /** `allowlist`: a per-command allowlist; `sandbox`: only an OS sandbox of its own; `none`. */
    commands: "allowlist" | "sandbox" | "none";
    /** `strict-config`: exactly the MCP servers the dispatcher gives it, and no others. */
    mcp: "strict-config" | "none";
    /** `excludable`: user-level settings can be left out, so they cannot widen the policy. */
    userSettings: "excludable" | "always";
    /**
     * 0.7.0 (issue #198): `allowlist`: its research tools are on or off as the policy says (absent:
     * `none`, its own defaults apply).
     */
    research?: "allowlist" | "none";
}
export declare const NO_POLICY_SUPPORT: PolicySupport;
export type Enforcement = 
/** The client enforces it (configured by the dispatcher for this launch). */
"enforced"
/** The operator acknowledged that this client cannot enforce it. */
 | "acknowledged-unenforced"
/** `inherit`: the client's own global settings decide, as before. */
 | "inherited"
/** This client cannot enforce it and nobody acknowledged that: the launch is refused. */
 | "unenforceable";
export interface PolicyRefusal {
    capability: "commands" | "mcp" | "user-settings" | "research" | "evidence";
    /** `evidence-unprotected` (0.8.0, issue #206 R5): protected evidence asked, same-user runtime. */
    reason: "policy-unenforceable" | "evidence-unprotected";
    agent: string;
}
/** One MCP server as the client is given it: arguments with `{checkout}` filled in. */
export interface EffectiveMcpServer {
    id: string;
    /** A local server's program; empty for a remote one. */
    command: string;
    /** 0.8.0 (issue #206 R5): a remote server, reached by the broker over Streamable HTTP. */
    url?: string;
    auth?: RemoteAuth;
    allowPrivate?: boolean;
    args: string[];
    env: string[];
    tools: string[];
    /** Revision 2 (R8): behind the dispatcher's MCP proxy, or the operator's word only. */
    mode: "proxied" | "declared";
    pins: Record<string, string>;
}
export interface EffectivePolicy {
    repository: string;
    agent: string;
    mode: AgentPolicy["mode"];
    /** Where it comes from: the repository's policy, or the client's global defaults. */
    source: "repository" | "client-defaults";
    commands: {
        allowed: string[];
        enforcement: Enforcement;
    };
    mcp: {
        servers: EffectiveMcpServer[];
        enforcement: Enforcement;
    };
    userSettings: Enforcement;
    /** Variable names and PATH directories the agent gets (beyond the dispatcher's base set). */
    env: string[];
    path: string[];
    /** Programs the operator declared the work needs (checked by the preflight in both modes). */
    requires: string[];
    /** Parts this client cannot enforce and nobody acknowledged: the launch is refused. */
    refusals: PolicyRefusal[];
    /**
     * 0.5.0 (issue #178): the development credentials this client would be given, by name only,
     * where they are read, the scope digest a grant must approve, and whether this client can carry
     * them (`conflict`: a name would change its own sign-in). Part of the digest only when it names
     * something, so a policy without secrets keeps its earlier digest.
     */
    secrets: {
        names: string[];
        /** 0.5.0 (issue #178 revision): the names verification is given too (the rest: agent only). */
        verify: string[];
        source: SecretSource | null;
        scope: string | null;
        client: "none" | "supported" | "unsupported" | "conflict";
        conflicts: string[];
    };
    /**
     * 0.7.0 (issue #198): the research tools this client is given, and how that is enforced. Null
     * when the policy says nothing about them; part of the digest only when set.
     */
    research: {
        webSearch: boolean;
        webFetch: boolean;
        enforcement: Enforcement;
    } | null;
    /**
     * 0.7.0 (issue #198): the test-first mode the dispatcher asks the lifecycle for (it can only
     * raise the repository's committed mode). Null: the committed mode alone; in the digest when set.
     */
    tdd: "observe" | "enforce" | null;
    /** 0.8.0 (issue #206 R5): the evidence the policy demands; absent: telemetry is accepted. */
    evidence?: "telemetry" | "protected";
    /** A digest of everything above but `refusals`: recorded with each launch. */
    digest: string;
}
/** The policy of one repository key for one client; `checkout` fills `{checkout}` in MCP args. */
export declare function effectivePolicy(config: DispatchConfig, repositoryKey: string, adapter: Pick<AgentAdapter, "id" | "capabilities">, checkout?: string | null): EffectivePolicy;
/**
 * 0.7.0 (issue #198): the digest an authorization binds for one client: the effective policy with
 * no checkout filled in, so the digest seen when authorizing is the one recomputed at launch.
 */
export declare function policyDigest(config: DispatchConfig, repositoryKey: string, adapter: Pick<AgentAdapter, "id" | "capabilities">): string;
/** The client settings a launch uses under a policy: `enforce` replaces PATH and variables. */
export declare function entryUnder(entry: AgentEntry, policy: EffectivePolicy): AgentEntry;
/** Whether a command line (as words) is allowed by a policy's command prefixes. */
export declare function commandAllowed(words: readonly string[], allowed: readonly string[]): boolean;
/** A short, identifier-only view for events and `doctor` (no paths, no arguments). */
export declare function policySummary(p: EffectivePolicy): Record<string, string | number | boolean>;
/**
 * Issue #181 (6): allow rules in the legacy `Bash(<words>:*)` form, with the rules that say what
 * was meant. Claude Code matches `Bash(bun run test:*)` against `bun run test` and `bun run test
 * <args>` only: never `bun run test:affected`, so a colon-named script it seems to allow is denied
 * (under `dontAsk`, without a prompt). The space-wildcard form says the same thing visibly, and a
 * colon-named script gets its own rule.
 */
export declare function colonWildcardRules(rules: readonly string[]): {
    rule: string;
    suggest: string[];
}[];
