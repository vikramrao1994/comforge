import { AUDIT_SCHEMAS, type AuditReport } from "./contracts.ts";
/**
 * A specification draft from findings the owner selected. A draft is text to edit: nothing is
 * published here, and publishing it later (`comforge spec publish`, with its own authorization)
 * still authorizes no work.
 */
export interface RemediationDraft {
    schema: typeof AUDIT_SCHEMAS.remediation;
    /** The selection's identity: the same findings give the same key, in any order. */
    key: string;
    /** A ticket made from the key, so publishing the same selection twice finds the first issue. */
    suggestedTicket: string;
    title: string;
    body: string;
    risk: "low" | "medium" | "high";
    findings: string[];
    commit: string;
}
export declare function draftRemediation(report: AuditReport, fingerprints: readonly string[]): RemediationDraft;
