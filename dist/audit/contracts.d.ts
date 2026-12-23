import { z } from "zod";
/**
 * Repository health audits: the versioned records (issue #216). Pure: no I/O and no clock.
 *
 * A schema name is a compatibility contract: a field is only ever added as optional, a change in
 * meaning is a new `/vN`, and an unknown version is refused, never guessed. An audit is evidence
 * about one exact commit. It authorizes nothing and is never a score.
 */
export declare const AUDIT_SCOPES: readonly ["documentation", "architecture", "validation", "security", "agent-readiness", "maintainability", "performance"];
export type AuditScope = (typeof AUDIT_SCOPES)[number];
export declare const AUDIT_MODES: readonly ["quick", "deep"];
export type AuditMode = (typeof AUDIT_MODES)[number];
export declare const CHECK_STATES: readonly ["pending", "running", "pass", "findings", "incomplete", "not-applicable", "not-checked", "failed", "cancelled"];
export type CheckState = (typeof CHECK_STATES)[number];
export declare const RUN_STATES: readonly ["planned", "running", "completed", "incomplete", "failed", "cancelled"];
export type RunState = (typeof RUN_STATES)[number];
export declare const ASSURANCES: readonly ["deterministic", "agent-reported", "confirmed", "unverified"];
export type Assurance = (typeof ASSURANCES)[number];
export declare const SEVERITIES: readonly ["critical", "high", "medium", "low", "info"];
export type AuditSeverity = (typeof SEVERITIES)[number];
export declare const AUDIT_SCHEMAS: {
    readonly plan: "comforge-audit-plan/v1";
    readonly run: "comforge-audit-run/v1";
    readonly report: "comforge-audit-report/v1";
    readonly comparison: "comforge-audit-comparison/v1";
    readonly event: "comforge-audit-event/v1";
    readonly config: "comforge-audit-config/v1";
    readonly remediation: "comforge-audit-remediation/v1";
};
export declare const AUDIT_LIMITS: {
    readonly findings: 500;
    readonly evidence: 1000;
    readonly checks: 32;
    readonly events: 200;
    /** Reports kept per repository; an older report's body is removed, its run record stays. */
    readonly reports: 50;
};
export declare const PlanId: z.ZodString;
export declare const RunId: z.ZodString;
export declare const FindingFingerprint: z.ZodString;
/** The key the dispatch configuration (or, without one, the repository's own name) gives it. */
export declare const RepositoryKey: z.ZodString;
/** A repository-relative path: no parent segment, no absolute path, no control character. */
export declare function safePath(p: string): boolean;
export declare const AuditPlanSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-audit-plan/v1">;
    id: z.ZodString;
    repositoryKey: z.ZodString;
    ref: z.ZodString;
    commit: z.ZodString;
    tree: z.ZodString;
    base: z.ZodNullable<z.ZodString>;
    configDigest: z.ZodString;
    mode: z.ZodEnum<{
        deep: "deep";
        quick: "quick";
    }>;
    scopes: z.ZodArray<z.ZodEnum<{
        "agent-readiness": "agent-readiness";
        architecture: "architecture";
        documentation: "documentation";
        maintainability: "maintainability";
        performance: "performance";
        security: "security";
        validation: "validation";
    }>>;
    dirty: z.ZodBoolean;
    files: z.ZodNumber;
    checks: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        scope: z.ZodEnum<{
            "agent-readiness": "agent-readiness";
            architecture: "architecture";
            documentation: "documentation";
            maintainability: "maintainability";
            performance: "performance";
            security: "security";
            validation: "validation";
        }>;
        title: z.ZodString;
        requires: z.ZodArray<z.ZodString>;
        availability: z.ZodEnum<{
            available: "available";
            blocked: "blocked";
            "not-applicable": "not-applicable";
        }>;
        reasonCode: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    effectivePolicy: z.ZodString;
    isolation: z.ZodEnum<{
        "static-only": "static-only";
        unavailable: "unavailable";
        "verified-read-only": "verified-read-only";
    }>;
    agent: z.ZodOptional<z.ZodObject<{
        client: z.ZodString;
        model: z.ZodNullable<z.ZodString>;
        effort: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
    createdAt: z.ZodString;
}, z.core.$strict>;
export type AuditPlan = z.infer<typeof AuditPlanSchema>;
export declare const AuditEvidenceSchema: z.ZodObject<{
    id: z.ZodString;
    kind: z.ZodEnum<{
        check: "check";
        file: "file";
        knowledge: "knowledge";
        review: "review";
    }>;
    commit: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
    startLine: z.ZodOptional<z.ZodNumber>;
    endLine: z.ZodOptional<z.ZodNumber>;
    digest: z.ZodString;
    adapterId: z.ZodString;
    toolVersion: z.ZodString;
    redacted: z.ZodBoolean;
    excerpt: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type AuditEvidence = z.infer<typeof AuditEvidenceSchema>;
export declare const AuditFindingSchema: z.ZodObject<{
    fingerprint: z.ZodString;
    ruleId: z.ZodString;
    checkId: z.ZodString;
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
    assurance: z.ZodEnum<{
        "agent-reported": "agent-reported";
        confirmed: "confirmed";
        deterministic: "deterministic";
        unverified: "unverified";
    }>;
    title: z.ZodString;
    explanation: z.ZodString;
    evidenceIds: z.ZodArray<z.ZodString>;
    remediation: z.ZodString;
    confidence: z.ZodOptional<z.ZodEnum<{
        high: "high";
        low: "low";
        medium: "medium";
    }>>;
    advisory: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type AuditFinding = z.infer<typeof AuditFindingSchema>;
export declare const AuditCheckSchema: z.ZodObject<{
    id: z.ZodString;
    scope: z.ZodEnum<{
        "agent-readiness": "agent-readiness";
        architecture: "architecture";
        documentation: "documentation";
        maintainability: "maintainability";
        performance: "performance";
        security: "security";
        validation: "validation";
    }>;
    state: z.ZodEnum<{
        cancelled: "cancelled";
        failed: "failed";
        findings: "findings";
        incomplete: "incomplete";
        "not-applicable": "not-applicable";
        "not-checked": "not-checked";
        pass: "pass";
        pending: "pending";
        running: "running";
    }>;
    reasonCode: z.ZodOptional<z.ZodString>;
    note: z.ZodOptional<z.ZodString>;
    coverage: z.ZodOptional<z.ZodObject<{
        checked: z.ZodNumber;
        expected: z.ZodNumber;
    }, z.core.$strict>>;
    adapterVersion: z.ZodOptional<z.ZodString>;
    configDigest: z.ZodOptional<z.ZodString>;
    durationMs: z.ZodOptional<z.ZodNumber>;
    cached: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type AuditCheck = z.infer<typeof AuditCheckSchema>;
export declare const AuditUsageSchema: z.ZodObject<{
    client: z.ZodString;
    clientVersion: z.ZodNullable<z.ZodString>;
    models: z.ZodArray<z.ZodString>;
    input: z.ZodOptional<z.ZodNumber>;
    output: z.ZodOptional<z.ZodNumber>;
    cacheRead: z.ZodOptional<z.ZodNumber>;
    cacheWrite: z.ZodOptional<z.ZodNumber>;
    reasoning: z.ZodOptional<z.ZodNumber>;
    completeness: z.ZodEnum<{
        complete: "complete";
        "lower-bound": "lower-bound";
        unavailable: "unavailable";
    }>;
}, z.core.$strict>;
export type AuditUsage = z.infer<typeof AuditUsageSchema>;
export declare const AuditReportSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-audit-report/v1">;
    runId: z.ZodString;
    planId: z.ZodString;
    repositoryKey: z.ZodString;
    ref: z.ZodString;
    commit: z.ZodString;
    tree: z.ZodString;
    configDigest: z.ZodString;
    mode: z.ZodEnum<{
        deep: "deep";
        quick: "quick";
    }>;
    scopes: z.ZodArray<z.ZodEnum<{
        "agent-readiness": "agent-readiness";
        architecture: "architecture";
        documentation: "documentation";
        maintainability: "maintainability";
        performance: "performance";
        security: "security";
        validation: "validation";
    }>>;
    state: z.ZodEnum<{
        cancelled: "cancelled";
        completed: "completed";
        failed: "failed";
        incomplete: "incomplete";
        planned: "planned";
        running: "running";
    }>;
    startedAt: z.ZodString;
    endedAt: z.ZodOptional<z.ZodString>;
    checks: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        scope: z.ZodEnum<{
            "agent-readiness": "agent-readiness";
            architecture: "architecture";
            documentation: "documentation";
            maintainability: "maintainability";
            performance: "performance";
            security: "security";
            validation: "validation";
        }>;
        state: z.ZodEnum<{
            cancelled: "cancelled";
            failed: "failed";
            findings: "findings";
            incomplete: "incomplete";
            "not-applicable": "not-applicable";
            "not-checked": "not-checked";
            pass: "pass";
            pending: "pending";
            running: "running";
        }>;
        reasonCode: z.ZodOptional<z.ZodString>;
        note: z.ZodOptional<z.ZodString>;
        coverage: z.ZodOptional<z.ZodObject<{
            checked: z.ZodNumber;
            expected: z.ZodNumber;
        }, z.core.$strict>>;
        adapterVersion: z.ZodOptional<z.ZodString>;
        configDigest: z.ZodOptional<z.ZodString>;
        durationMs: z.ZodOptional<z.ZodNumber>;
        cached: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    findings: z.ZodArray<z.ZodObject<{
        fingerprint: z.ZodString;
        ruleId: z.ZodString;
        checkId: z.ZodString;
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
        assurance: z.ZodEnum<{
            "agent-reported": "agent-reported";
            confirmed: "confirmed";
            deterministic: "deterministic";
            unverified: "unverified";
        }>;
        title: z.ZodString;
        explanation: z.ZodString;
        evidenceIds: z.ZodArray<z.ZodString>;
        remediation: z.ZodString;
        confidence: z.ZodOptional<z.ZodEnum<{
            high: "high";
            low: "low";
            medium: "medium";
        }>>;
        advisory: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    evidence: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodEnum<{
            check: "check";
            file: "file";
            knowledge: "knowledge";
            review: "review";
        }>;
        commit: z.ZodString;
        path: z.ZodOptional<z.ZodString>;
        startLine: z.ZodOptional<z.ZodNumber>;
        endLine: z.ZodOptional<z.ZodNumber>;
        digest: z.ZodString;
        adapterId: z.ZodString;
        toolVersion: z.ZodString;
        redacted: z.ZodBoolean;
        excerpt: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    omitted: z.ZodNumber;
    rejected: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodNumber>>;
    usage: z.ZodOptional<z.ZodObject<{
        client: z.ZodString;
        clientVersion: z.ZodNullable<z.ZodString>;
        models: z.ZodArray<z.ZodString>;
        input: z.ZodOptional<z.ZodNumber>;
        output: z.ZodOptional<z.ZodNumber>;
        cacheRead: z.ZodOptional<z.ZodNumber>;
        cacheWrite: z.ZodOptional<z.ZodNumber>;
        reasoning: z.ZodOptional<z.ZodNumber>;
        completeness: z.ZodEnum<{
            complete: "complete";
            "lower-bound": "lower-bound";
            unavailable: "unavailable";
        }>;
    }, z.core.$strict>>;
    limitations: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export type AuditReport = z.infer<typeof AuditReportSchema>;
export declare const AuditComparisonSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-audit-comparison/v1">;
    previousRunId: z.ZodString;
    currentRunId: z.ZodString;
    previousCommit: z.ZodString;
    currentCommit: z.ZodString;
    comparable: z.ZodBoolean;
    introduced: z.ZodArray<z.ZodString>;
    persistent: z.ZodArray<z.ZodString>;
    resolved: z.ZodArray<z.ZodString>;
    unknown: z.ZodArray<z.ZodString>;
    reasons: z.ZodRecord<z.ZodString, z.ZodString>;
}, z.core.$strict>;
export type AuditComparison = z.infer<typeof AuditComparisonSchema>;
export declare const AUDIT_EVENT_TYPES: readonly ["audit.started", "check.completed", "audit.completed", "audit.failed", "audit.cancelled"];
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];
/** One journal event: identifiers and counts only, so it may leave the machine. */
export interface AuditEvent {
    schema: typeof AUDIT_SCHEMAS.event;
    /** `<runId>:<sequence>`: unique and stable, so a replay is recognised. */
    eventId: string;
    runId: string;
    repositoryKey: string;
    commit: string;
    sequence: number;
    at: string;
    type: AuditEventType;
    detail: Record<string, string | number | boolean | null>;
}
/** An event as CloudEvents 1.0. It asks for nothing and starts nothing. */
export declare function auditCloudEvent(e: AuditEvent): Record<string, unknown>;
export declare const sha256Hex: (value: string | Uint8Array) => string;
/**
 * A finding's identity across commits: the repository, the rule, where it is and what it is about.
 * Never the commit, a time, a line number or the wording, so a finding that moved is the same one.
 */
export declare function fingerprintOf(input: {
    repositoryKey: string;
    scope: AuditScope;
    ruleId: string;
    path?: string;
    subject: string;
}): string;
/**
 * What changed between two runs of one repository. A finding is `resolved` only when the check
 * that reported it ran to the end again, under the same adapter version and configuration, and no
 * longer reports it. Anything less is `unknown`: silence from a check that did not finish, or from
 * an agent (whose next look may simply differ), proves nothing.
 */
export declare function compareReports(previous: AuditReport, current: AuditReport): AuditComparison;
