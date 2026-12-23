import { type Repository } from "../repository.ts";
import { type Runtime } from "../runtime.ts";
import { type AuditMode, type AuditPlan, type AuditReport, type AuditScope } from "./contracts.ts";
import type { DeepResult } from "./deepResult.ts";
import { type Snapshot } from "./snapshot.ts";
import { type AuditRunRecord } from "./store.ts";
/**
 * Repository health audits (issue #216): plan, run, read, compare, cancel. One library behind
 * `comforge audit` and Comforge Studio.
 *
 * An audit reads one pinned commit. It writes its own state outside the repository and nothing
 * else: no tracked file, no Git metadata, no GitHub request, no command of the repository. Its
 * result is evidence. It approves nothing, starts no job and publishes nothing.
 */
export interface AuditOptions {
    /** The dispatch configuration file (by default the dispatcher's own location). */
    configFile?: string;
    /** Replaces the agent, for tests. */
    deep?: (options: {
        snap: Snapshot;
        signal: AbortSignal;
    }) => Promise<DeepResult>;
}
export declare function openAudits(runtime: Runtime, options?: AuditOptions, askedKey?: string): Promise<{
    repo: Repository;
    key: string;
    store: {
        directory: string;
        now: () => string;
        alive: (owner: AuditRunRecord["owner"]) => boolean;
        savePlan(plan: AuditPlan): Promise<void>;
        plan(id: string): Promise<AuditPlan>;
        createRun(record: AuditRunRecord): Promise<void>;
        update: (runId: string, mutate: (r: AuditRunRecord) => AuditRunRecord | null) => Promise<AuditRunRecord>;
        run(runId: string): Promise<AuditRunRecord>;
        runIds(): string[];
        saveReport(report: AuditReport): string;
        report(run: AuditRunRecord): AuditReport;
        cached(key: string): unknown;
        cache(key: string, value: unknown): void;
        lock(owner: {
            pid: number;
            started: string | null;
        }): () => void;
        retain(): void;
    };
    plan: (input: {
        ref?: string;
        scopes?: readonly AuditScope[];
        mode?: AuditMode;
        model?: string;
        effort?: string;
    }) => Promise<AuditPlan>;
    run: (input: {
        planId: string;
        execute?: boolean;
    }) => Promise<{
        current: boolean;
        refCommit: string | null;
        runId: string;
        planId: string;
        repositoryKey: string;
        ref: string;
        commit: string;
        mode: "deep" | "quick";
        scopes: ("agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation")[];
        state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
        reasonCode: string | null;
        cancelRequested: boolean;
        startedAt: string;
        updatedAt: string;
        endedAt: string | null;
        checks: {
            id: string;
            scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
            state: "cancelled" | "failed" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "pass" | "pending" | "running";
            reasonCode?: string | undefined;
            note?: string | undefined;
            coverage?: {
                checked: number;
                expected: number;
            } | undefined;
            adapterVersion?: string | undefined;
            configDigest?: string | undefined;
            durationMs?: number | undefined;
            cached?: boolean | undefined;
        }[];
        counts: Record<string, number>;
        hasReport: boolean;
    }>;
    status: (runId: string) => Promise<{
        current: boolean;
        refCommit: string | null;
        runId: string;
        planId: string;
        repositoryKey: string;
        ref: string;
        commit: string;
        mode: "deep" | "quick";
        scopes: ("agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation")[];
        state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
        reasonCode: string | null;
        cancelRequested: boolean;
        startedAt: string;
        updatedAt: string;
        endedAt: string | null;
        checks: {
            id: string;
            scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
            state: "cancelled" | "failed" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "pass" | "pending" | "running";
            reasonCode?: string | undefined;
            note?: string | undefined;
            coverage?: {
                checked: number;
                expected: number;
            } | undefined;
            adapterVersion?: string | undefined;
            configDigest?: string | undefined;
            durationMs?: number | undefined;
            cached?: boolean | undefined;
        }[];
        counts: Record<string, number>;
        hasReport: boolean;
    }>;
    list: (limit?: number) => Promise<{
        repositoryKey: string;
        total: number;
        runs: {
            current: boolean;
            refCommit: string | null;
            runId: string;
            planId: string;
            repositoryKey: string;
            ref: string;
            commit: string;
            mode: "deep" | "quick";
            scopes: ("agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation")[];
            state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
            reasonCode: string | null;
            cancelRequested: boolean;
            startedAt: string;
            updatedAt: string;
            endedAt: string | null;
            checks: {
                id: string;
                scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
                state: "cancelled" | "failed" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "pass" | "pending" | "running";
                reasonCode?: string | undefined;
                note?: string | undefined;
                coverage?: {
                    checked: number;
                    expected: number;
                } | undefined;
                adapterVersion?: string | undefined;
                configDigest?: string | undefined;
                durationMs?: number | undefined;
                cached?: boolean | undefined;
            }[];
            counts: Record<string, number>;
            hasReport: boolean;
        }[];
    }>;
    report: (runId: string) => Promise<{
        current: boolean;
        refCommit: string | null;
        report: {
            schema: "comforge-audit-report/v1";
            runId: string;
            planId: string;
            repositoryKey: string;
            ref: string;
            commit: string;
            tree: string;
            configDigest: string;
            mode: "deep" | "quick";
            scopes: ("agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation")[];
            state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
            startedAt: string;
            endedAt?: string | undefined;
            checks: {
                id: string;
                scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
                state: "cancelled" | "failed" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "pass" | "pending" | "running";
                reasonCode?: string | undefined;
                note?: string | undefined;
                coverage?: {
                    checked: number;
                    expected: number;
                } | undefined;
                adapterVersion?: string | undefined;
                configDigest?: string | undefined;
                durationMs?: number | undefined;
                cached?: boolean | undefined;
            }[];
            findings: {
                fingerprint: string;
                ruleId: string;
                checkId: string;
                scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
                severity: "critical" | "high" | "info" | "low" | "medium";
                assurance: "agent-reported" | "confirmed" | "deterministic" | "unverified";
                title: string;
                explanation: string;
                evidenceIds: string[];
                remediation: string;
                confidence?: "high" | "low" | "medium" | undefined;
                advisory?: boolean | undefined;
            }[];
            evidence: {
                id: string;
                kind: "check" | "file" | "knowledge" | "review";
                commit: string;
                path?: string | undefined;
                startLine?: number | undefined;
                endLine?: number | undefined;
                digest: string;
                adapterId: string;
                toolVersion: string;
                redacted: boolean;
                excerpt?: string | undefined;
            }[];
            omitted: number;
            rejected?: Record<string, number> | undefined;
            usage?: {
                client: string;
                clientVersion: string | null;
                models: string[];
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                completeness: "complete" | "lower-bound" | "unavailable";
            } | undefined;
            limitations: string[];
        };
    }>;
    compare: (from: string, to: string) => Promise<{
        comparison: {
            schema: "comforge-audit-comparison/v1";
            previousRunId: string;
            currentRunId: string;
            previousCommit: string;
            currentCommit: string;
            comparable: boolean;
            introduced: string[];
            persistent: string[];
            resolved: string[];
            unknown: string[];
            reasons: Record<string, string>;
        };
        findings: Record<string, Pick<{
            fingerprint: string;
            ruleId: string;
            checkId: string;
            scope: "agent-readiness" | "architecture" | "documentation" | "maintainability" | "performance" | "security" | "validation";
            severity: "critical" | "high" | "info" | "low" | "medium";
            assurance: "agent-reported" | "confirmed" | "deterministic" | "unverified";
            title: string;
            explanation: string;
            evidenceIds: string[];
            remediation: string;
            confidence?: "high" | "low" | "medium" | undefined;
            advisory?: boolean | undefined;
        }, "assurance" | "scope" | "severity" | "title">>;
    }>;
    cancel: (runId: string) => Promise<{
        runId: string;
        state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
        cancelRequested: boolean;
    }>;
    events: (runId: string, options?: {
        since?: number;
        format?: string;
    }) => Promise<{
        runId: string;
        state: "cancelled" | "completed" | "failed" | "incomplete" | "planned" | "running";
        events: import("./contracts.ts").AuditEvent[] | Record<string, unknown>[];
        next: number;
    }>;
}>;
export type Audits = Awaited<ReturnType<typeof openAudits>>;
