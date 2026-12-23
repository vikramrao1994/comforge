import type { LedgerRecord } from "@comforge/ledger";
import type { Runtime } from "../runtime.ts";
import { AUDIT_SCHEMAS, type AuditCheck, type AuditEvent, type AuditMode, type AuditPlan, type AuditReport, type AuditScope, type RunState } from "./contracts.ts";
/**
 * An audit's local state, outside the repository: `$XDG_STATE_HOME/comforge/audits/<key>-<id>/`.
 * Runs are records of the file ledger (immutable versions, compare-and-swap); a finished report is
 * one file, written whole before its run says it ended. Nothing is written in the checkout or its
 * Git directory.
 */
export interface AuditRunRecord extends LedgerRecord {
    schema: typeof AUDIT_SCHEMAS.run;
    operationId: string;
    version: number;
    planId: string;
    repositoryKey: string;
    ref: string;
    commit: string;
    tree: string;
    mode: AuditMode;
    scopes: AuditScope[];
    state: RunState;
    reasonCode: string | null;
    cancelRequested: boolean;
    owner: {
        pid: number;
        started: string | null;
    } | null;
    startedAt: string;
    updatedAt: string;
    endedAt: string | null;
    checks: AuditCheck[];
    counts: Record<string, number>;
    reportDigest: string | null;
    seq: number;
    events: AuditEvent[];
}
export declare const ENDED: readonly RunState[];
export declare function auditDirectory(rt: Runtime, commonDir: string, key: string): string;
/** When a process started, so that a reused process id is not taken for the one recorded. */
export declare function processStarted(rt: Runtime, pid: number): string | null;
export declare function openAuditStore(rt: Runtime, directory: string): {
    directory: string;
    now: () => string;
    alive: (owner: AuditRunRecord["owner"]) => boolean;
    savePlan(plan: AuditPlan): Promise<void>;
    plan(id: string): Promise<AuditPlan>;
    createRun(record: AuditRunRecord): Promise<void>;
    update: (runId: string, mutate: (r: AuditRunRecord) => AuditRunRecord | null) => Promise<AuditRunRecord>;
    /**
     * A run as it is now. One whose process is gone did not finish: it is recorded as failed
     * (`INTERRUPTED`) with its unfinished checks not checked, never shown as still running.
     */
    run(runId: string): Promise<AuditRunRecord>;
    /** Run ids, newest first. */
    runIds(): string[];
    saveReport(report: AuditReport): string;
    report(run: AuditRunRecord): AuditReport;
    /** Deterministic results by commit, check, adapter version and configuration. */
    cached(key: string): unknown;
    cache(key: string, value: unknown): void;
    /** One audit of a repository at a time: a lock whose holder is gone is taken over. */
    lock(owner: {
        pid: number;
        started: string | null;
    }): () => void;
    /** Bounded history: old report bodies and cached results go, run records stay. */
    retain(): void;
};
export type AuditStore = ReturnType<typeof openAuditStore>;
/** Appends one journal event: the next sequence, a stable id, the newest kept. */
export declare function withAuditEvent(r: AuditRunRecord, at: string, type: AuditEvent["type"], detail?: AuditEvent["detail"]): AuditRunRecord;
