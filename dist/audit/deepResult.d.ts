import type { RawFinding } from "./checks.ts";
import type { AuditScope, AuditUsage } from "./contracts.ts";
/** What an agent investigation gives the engine. Apart from `deep.ts`, so that this package's public
 *  types never need the optional `@comforge/dispatch`. */
export interface DeepFinding extends RawFinding {
    scope: AuditScope;
    assurance: "agent-reported" | "confirmed" | "unverified";
    citations: {
        path: string;
        startLine: number;
        endLine: number;
    }[];
}
export interface DeepResult {
    state: "pass" | "findings" | "incomplete" | "failed" | "cancelled";
    reasonCode?: string;
    note: string;
    findings: DeepFinding[];
    rejected: Record<string, number>;
    usage: AuditUsage;
    limitations: string[];
}
