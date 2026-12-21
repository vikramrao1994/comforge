import type { EffectivePolicy } from "./policy.ts";
/**
 * 0.8.0 (issue #206 R4 §2): what an attempt's tool use was, as a trusted boundary saw it.
 *
 * The only boundary that sees an MCP tool call is the dispatcher's MCP proxy, and only for a
 * `proxied` server that the client was held to (`mcp.enforcement` `enforced`). For every other
 * server, and for every other kind of tool, nothing observes the call: its coverage is
 * `unobserved`, never "not used". What the agent says it used is not evidence and is not read.
 *
 * Kept: the server alias, the tool name and counts per outcome. Never arguments, results,
 * paths or secrets. The record file is written by the proxy, which runs as the agent's user:
 * a line that does not match the policy (an unknown server, a tool that could not have been
 * admitted, a malformed line) is discarded and counted, so tampering shows as `discarded`.
 */
export interface ToolUse {
    tool: string;
    succeeded: number;
    failed: number;
    /** Refused by the proxy: not on the allowlist, destructive or a changed pinned schema. */
    refused: number;
    /** 0.8.0 (R5): forwarded, and the session ended before an answer came back. */
    interrupted?: number;
}
export interface ServerToolEvidence {
    server: string;
    /** observed: behind the proxy under an enforced policy; unobserved: nothing saw its calls. */
    coverage: "observed" | "unobserved";
    /** The tools the policy allows on it (what was authorized). */
    authorized: string[];
    /** Observed calls, per tool. Empty while observed means none of its tools was used. */
    used: ToolUse[];
}
/**
 * How the record was made, and what it is worth (issue #206 R5):
 * - `protected`: the dispatcher's broker mediated each call, and the agent runs under another OS
 *   identity (a `dedicated-user` or `container` deployment): it cannot reach the record.
 * - `same-user`: the broker mediated each call, but the agent runs as the dispatcher's own user:
 *   no file to forge, yet an agent with an unrestricted shell could tamper with the process.
 *   Not tamper-resistant.
 * - `agent-writable`: a record file the agent's user can write (before the broker): telemetry.
 */
export type EvidenceAssurance = "protected" | "same-user" | "agent-writable";
export interface ToolEvidence {
    schema: "comforge-tool-evidence/v1";
    /** 0.8.0 (R5): absent on a record from before the broker: read as `agent-writable`. */
    method?: "broker" | "proxy-file";
    assurance?: EvidenceAssurance;
    /** The attempt and the policy digest the calls were made under. */
    attempt?: number;
    policy?: string;
    /** Broker sessions refused (a wrong token, an unknown server). */
    refusedSessions?: number;
    servers: ServerToolEvidence[];
    /** Record lines that did not match the policy or the format, and were not counted. */
    discarded: number;
    /** True when the record held more lines than are read: the counts are a lower bound. */
    truncated: boolean;
}
export declare const TOOL_EVIDENCE_MAX_LINES = 2000;
/** Builds the evidence for one attempt from the proxy's record (null: no record was written). */
export declare function toolEvidence(policy: Pick<EffectivePolicy, "mcp">, record: string | null): ToolEvidence | null;
/** The status of one authorized tool, from the evidence: never inferred where nothing observed. */
export type ToolStatus = "succeeded" | "failed" | "denied" | "not-used" | "unobserved";
export declare function toolStatus(server: ServerToolEvidence, tool: string): ToolStatus;
/**
 * 0.8.0 (issue #206 R5): the evidence of one attempt from its broker's records. Every record is
 * a call the broker carried or refused; only the policy's own servers and tools are counted.
 */
export declare function brokerEvidence(input: {
    policy: Pick<EffectivePolicy, "mcp" | "digest">;
    attempt: number;
    records: readonly {
        attempt: number;
        server: string;
        tool: string;
        outcome: "succeeded" | "failed" | "refused" | "interrupted";
    }[];
    assurance: "protected" | "same-user";
    refusedSessions: number;
    truncated?: boolean;
}): ToolEvidence | null;
/**
 * 0.8.0 (issue #206 R5): the portable summary of one attempt's tool use, for status, events,
 * the MCP dispatch control and, when the repository opts in, the completion report. Counts and
 * names only: never arguments, results, URLs or credentials. What it does not say: whether a
 * tool's answer was right.
 */
export interface ToolUseSummary {
    schema: "comforge-tool-use-summary/v1";
    attempt: number | null;
    /** The head the job verified, when it has one: the summary is bound to that delivery. */
    head: string | null;
    policy: string | null;
    method: "broker" | "proxy-file";
    assurance: EvidenceAssurance;
    /** full: every server was mediated; partial: some were not; none: nothing was mediated. */
    coverage: "full" | "partial" | "none";
    calls: {
        succeeded: number;
        failed: number;
        refused: number;
        interrupted: number;
    };
    servers: {
        server: string;
        coverage: "observed" | "unobserved";
        tools: {
            tool: string;
            status: ToolStatus | "interrupted";
            succeeded: number;
            failed: number;
            refused: number;
            interrupted: number;
        }[];
    }[];
    discarded: number;
    refusedSessions: number;
}
export declare function toolUseSummary(ev: ToolEvidence, head?: string | null): ToolUseSummary;
/** One bounded, redacted line for a completion report (at most `max` characters). */
export declare function toolUseLine(s: ToolUseSummary, max?: number): string;
