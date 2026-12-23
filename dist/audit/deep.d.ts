import type * as DispatchModule from "@comforge/dispatch";
import { z } from "zod";
import type { Runtime } from "../runtime.ts";
import { type AuditScope } from "./contracts.ts";
import type { DeepResult } from "./deepResult.ts";
import { type Snapshot } from "./snapshot.ts";
/**
 * The optional agent investigation of a deep audit.
 *
 * Isolation is what the client is not given. Claude Code starts with no built-in tool
 * (`--tools ""`), only the snapshot broker as an MCP server (`--strict-mcp-config`), no user or
 * project settings, in an empty directory, with a minimal environment: it has no shell, no write,
 * no network tool and no path outside the snapshot. The client's own first message lists the tools
 * it has; if anything else is in it, the whole result is refused. The client itself still talks to
 * its model. A client that cannot be started so is unavailable: there is no weaker fallback.
 *
 * What the agent says is a claim. Each finding must quote the lines it cites; a claim whose path,
 * lines or quote do not hold at the pinned commit is dropped and counted. A high-risk claim is
 * `confirmed` only when a second, fresh session, shown the claim and the source, agrees.
 */
export type Dispatch = typeof DispatchModule;
export declare const DEEP_CHECK = "deep.investigation";
export declare const DEEP_VERSION = "1";
declare const ClaimSchema: z.ZodObject<{
    scope: z.ZodEnum<{
        "agent-readiness": "agent-readiness";
        architecture: "architecture";
        documentation: "documentation";
        maintainability: "maintainability";
        performance: "performance";
        security: "security";
        validation: "validation";
    }>;
    severity: z.ZodEnum<{
        critical: "critical";
        high: "high";
        info: "info";
        low: "low";
        medium: "medium";
    }>;
    title: z.ZodString;
    explanation: z.ZodString;
    remediation: z.ZodString;
    subject: z.ZodString;
    confidence: z.ZodEnum<{
        high: "high";
        low: "low";
        medium: "medium";
    }>;
    evidence: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        startLine: z.ZodNumber;
        endLine: z.ZodNumber;
        quote: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Claim = z.infer<typeof ClaimSchema>;
export interface DeepAgent {
    dispatch: Dispatch;
    adapter: DispatchModule.AgentAdapter;
    entry: DispatchModule.AgentEntry;
    executable: string;
    version: string;
    profile: DispatchModule.LaunchProfile;
}
export type DeepAvailability = {
    ok: true;
    agent: DeepAgent;
} | {
    ok: false;
    reasonCode: string;
    note: string;
};
export declare function loadDispatch(): Promise<Dispatch | null>;
/**
 * Whether an agent can investigate here, from the owner's local dispatch configuration: this
 * repository must be in it and Claude Code allowed. Nothing in the repository decides it.
 */
export declare function deepAvailability(rt: Runtime, options: {
    root: string;
    repositoryKey: string;
    configFile?: string;
    request: {
        modelId?: string;
        effort?: string;
    };
}): Promise<DeepAvailability>;
export interface SessionResult {
    ok: boolean;
    reasonCode?: string;
    answer: unknown;
    usage: DispatchModule.ObservedUsage;
}
/** The tools the client says it has: exactly the broker's (and its own answer tool), or refused. */
export declare function onlyBrokerTools(stdout: string): boolean;
export declare function sessionArguments(agent: Pick<DeepAgent, "entry" | "profile">, mcpConfig: string, schema: unknown): string[];
/** Why a claim's evidence does not hold at the snapshot, or null when every citation does. */
export declare function refuteEvidence(snap: Pick<Snapshot, "text" | "entries">, claim: Claim, scopes: readonly AuditScope[]): string | null;
/** Keeps the claims whose evidence holds, once each, and counts why the others were dropped. */
export declare function acceptClaims(snap: Pick<Snapshot, "text" | "entries">, answer: unknown, scopes: readonly AuditScope[]): {
    claims: Claim[];
    rejected: Record<string, number>;
    malformed: boolean;
};
export declare function investigate(rt: Runtime, options: {
    agent: DeepAgent;
    snap: Snapshot;
    scopes: readonly AuditScope[];
    checks: readonly {
        id: string;
        state: string;
        findings: string[];
    }[];
    signal: AbortSignal;
    timeoutMs?: number;
}): Promise<DeepResult>;
export {};
