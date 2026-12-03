export declare const SECURITY_REPORT_SCHEMA = "comforge-security-report/v1";
/** `check`: a change (staged, or committed against a trusted base). `validate`: the whole tree. */
export type SecurityMode = "check" | "validate";
export type SecurityOutcome = "pass" | "fail" | "incomplete" | "skipped";
/**
 * - `new`: present after the change and not before it (or, in `validate`, not in the baseline).
 * - `existing`: present before and after; reported, blocking only when the policy says so.
 * - `resolved`: present before, gone after; informational.
 * - `baselined`: matched by an unexpired entry of the trusted baseline.
 * - `unknown`: the fact could not be established (a file could not be parsed); never a pass.
 */
export type FindingStatus = "new" | "existing" | "resolved" | "baselined" | "unknown";
/**
 * How much a finding proves.
 * - `semantic`: a structured comparison of a supported format established it (e.g. a permission
 *   was added to an allow list).
 * - `changed`: a protected file changed; the change itself is not proven to be an escalation.
 * - `heuristic`: a pattern signal (e.g. an instruction that resembles prompt injection). A signal,
 *   never proof that something is or is not malicious.
 * - `reported`: an external scanner reported it; its accuracy is the scanner's.
 */
export type Confidence = "semantic" | "changed" | "heuristic" | "reported";
export type SecuritySeverity = "error" | "warning";
export interface SecurityFinding {
    /** Stable identity: the rule, the code, the path and the subject — never a line number. */
    readonly id: string;
    readonly rule: string;
    /** The rule type (`agent-permissions`, `scanner`, …) or `policy`/`baseline`/`format`. */
    readonly type: string;
    readonly code: string;
    readonly severity: SecuritySeverity;
    readonly status: FindingStatus;
    readonly confidence: Confidence;
    /** `true` when this finding alone makes the outcome `fail`. */
    readonly blocking: boolean;
    readonly path?: string;
    readonly line?: number;
    /** What the finding is about (a permission, a server name, an action reference); redacted. */
    readonly subject?: string;
    readonly message: string;
    readonly remediation?: string;
    /** Redacted before/after values for a semantic change. */
    readonly evidence?: {
        readonly before?: string;
        readonly after?: string;
    };
    /** `builtin`, or the scanner (`gitleaks`, `zizmor`, `osv-scanner`, an imported SARIF tool). */
    readonly source: string;
}
export interface SecurityCoverage {
    /** A rule id, or `scanner:<name>`. */
    readonly component: string;
    readonly status: "complete" | "partial" | "unavailable" | "failed" | "not-applicable";
    readonly files: number;
    readonly version?: string;
    readonly reason?: string;
}
export interface Binding {
    readonly repository: string;
    /** The commit a change was compared from (the merge base with `--base`); null in `validate`. */
    readonly base: string | null;
    /**
     * The evaluated state: a commit SHA, `index:<sha256 of the staged index listing>`, or
     * `worktree:<HEAD sha or "none">` for `validate` (the working tree is not content-addressed).
     */
    readonly head: string;
    readonly policy: {
        readonly path: string;
        readonly digest: string;
        /** `base`: read from the trusted base. `worktree`: read from the files under assessment. */
        readonly source: "base" | "worktree";
        /** The commit the policy was read from, when `source` is `base` (the base tip). */
        readonly revision?: string;
    };
    readonly baseline: {
        readonly path: string;
        readonly digest: string | null;
        readonly source: "base" | "worktree";
    } | null;
    readonly tools: readonly {
        readonly name: string;
        readonly version: string;
    }[];
}
export interface SecuritySummary {
    readonly blocking: number;
    readonly new: number;
    readonly existing: number;
    readonly resolved: number;
    readonly baselined: number;
    readonly unknown: number;
    readonly errors: number;
    readonly warnings: number;
    readonly changedFiles: number;
    readonly rules: number;
}
export interface SecurityReport {
    readonly schema: typeof SECURITY_REPORT_SCHEMA;
    readonly engine: "security";
    readonly mode: SecurityMode;
    readonly outcome: SecurityOutcome;
    readonly binding: Binding;
    readonly summary: SecuritySummary;
    readonly findings: readonly SecurityFinding[];
    /** Findings beyond `maxFindings` are counted here, never silently dropped. */
    readonly omitted: number;
    /** Why the outcome is `incomplete` or `skipped`; empty otherwise. */
    readonly reasons: readonly string[];
    readonly coverage: readonly SecurityCoverage[];
}
/** One-way, stable finding identity. The subject is hashed, so a secret never appears in it. */
export declare function findingId(parts: {
    rule: string;
    code: string;
    path?: string;
    subject?: string;
}): string;
export declare function compareSecurityFindings(a: SecurityFinding, b: SecurityFinding): number;
export declare const SECURITY_EXIT: {
    readonly pass: 0;
    readonly fail: 1;
    readonly usage: 2;
    readonly failed: 3;
    readonly incomplete: 4;
};
export declare function securityExitStatus(report: Pick<SecurityReport, "outcome">): number;
export declare function buildSecurityReport(input: {
    mode: SecurityMode;
    binding: Binding;
    findings: readonly SecurityFinding[];
    reasons: readonly string[];
    coverage: readonly SecurityCoverage[];
    rules: number;
    changedFiles: number;
    maxFindings: number;
    skipped?: boolean;
}): SecurityReport;
/** A compact human rendering; the JSON report is the contract. */
export declare function renderSecurityReport(report: SecurityReport, command?: string): string;
