/** This package's version; the release version step rewrites it. */
export declare const VALIDATION_VERSION = "0.6.0";
export declare const REPORT_SCHEMA = "comforge-validation-report/v1";
export type Engine = "hygiene" | "architecture";
/** `check` = staged changes only, `validate` = the whole tree, `plan` = read-only inventory. */
export type Mode = "check" | "validate" | "plan";
export type Severity = "error" | "warning";
/**
 * `pass`: every configured rule ran on complete facts and no error was found.
 * `fail`: at least one error finding. `incomplete`: a fact a rule needs was unavailable (a
 * required analyzer not configured or unavailable, parse failures over the configured budget, a
 * fact family a rule needs that the graph does not declare), so the absence of findings proves
 * nothing. An error finding takes precedence: a run with errors and missing facts is `fail`
 * (exit 1), with the incompleteness still listed in `reasons`. `skipped`: `check` found no staged
 * change on a relevant path.
 */
export type Outcome = "pass" | "fail" | "incomplete" | "skipped";
export declare const MODES: readonly Mode[];
export interface Finding {
    /** The rule instance id the policy declared — the consumer's stable id. */
    readonly rule: string;
    /** The engine rule type that produced it, e.g. `path-exists`. */
    readonly type: string;
    readonly severity: Severity;
    readonly path?: string;
    readonly line?: number;
    /** A sub-case of the rule (e.g. `missing` vs `malformed`), stable for a rule type. */
    readonly code?: string;
    readonly message: string;
    /** The policy's remediation text for this rule instance, when it declared one. */
    readonly remediation?: string;
}
export interface PolicyIdentity {
    readonly path: string;
    /** sha256 of the policy file bytes, so a report names exactly which policy produced it. */
    readonly digest: string;
}
export interface AnalyzerCoverage {
    readonly analyzer: string;
    readonly language: string;
    /**
     * `missing`: the policy requires this analyzer (`coverage.require`) but it did not run — it is
     * not configured in `analyzers`, or a supplied graph does not declare it. Always incomplete.
     */
    readonly status: "complete" | "partial" | "unavailable" | "missing";
    readonly version?: string;
    readonly reason?: string;
    readonly files: number;
    readonly parsed: number;
    readonly failed: number;
    readonly edges: number;
    readonly unresolved: number;
    readonly unsupported: number;
}
export interface Report {
    readonly schema: typeof REPORT_SCHEMA;
    readonly engine: Engine;
    readonly mode: Mode;
    readonly outcome: Outcome;
    readonly policy: PolicyIdentity;
    readonly summary: {
        readonly errors: number;
        readonly warnings: number;
        readonly rules: number;
    };
    readonly findings: readonly Finding[];
    /** Why the outcome is `incomplete` or `skipped`; empty otherwise. */
    readonly reasons: readonly string[];
    readonly coverage?: readonly AnalyzerCoverage[];
    readonly plan?: unknown;
}
/** Exit statuses, aligned with `comforge`'s own: 0 ok, 1 refused (fail), 4 incomplete. */
export declare const EXIT: {
    readonly pass: 0;
    readonly fail: 1;
    readonly usage: 2;
    readonly failed: 3;
    readonly incomplete: 4;
};
export declare function exitStatus(report: Report): number;
export declare function compareFindings(a: Finding, b: Finding): number;
export declare function buildReport(input: {
    engine: Engine;
    mode: Mode;
    policy: PolicyIdentity;
    findings: readonly Finding[];
    rules: number;
    reasons?: readonly string[];
    skipped?: boolean;
    coverage?: readonly AnalyzerCoverage[];
    plan?: unknown;
}): Report;
/** A compact human rendering; the JSON report is the contract, this is a convenience. */
export declare function renderReport(report: Report): string;
