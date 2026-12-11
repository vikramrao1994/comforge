export declare const POLICY_DIFF_SCHEMA = "comforge-policy-diff/v1";
export declare const POLICY_KINDS: readonly ["architecture", "hygiene", "security", "config"];
export type PolicyKind = (typeof POLICY_KINDS)[number];
/** The default file of each kind. */
export declare const DEFAULT_POLICY_FILES: Readonly<Record<PolicyKind, string>>;
export type ChangeEffect = "tightened" | "relaxed" | "equivalent" | "unknown";
export type PolicyClassification = "unchanged" | "equivalent" | "tightened" | "relaxed" | "mixed" | "unknown";
export interface PolicyChange {
    /** RFC 6901 pointer into the policy, rules and domains addressed by id (`/rules/<id>/…`). */
    readonly pointer: string;
    readonly effect: Exclude<ChangeEffect, "equivalent">;
    /** Stable code, e.g. `rule-removed`, `import-widened`, `action-lowered`. */
    readonly code: string;
    readonly detail: string;
}
export interface PolicyDiff {
    readonly schema: typeof POLICY_DIFF_SCHEMA;
    readonly kind: PolicyKind;
    readonly path: string;
    readonly classification: PolicyClassification;
    /** sha256 of each side's bytes; null when the file is absent on that side. */
    readonly base: {
        readonly digest: string | null;
    };
    readonly head: {
        readonly digest: string | null;
    };
    /** Changes that affect enforcement, in a stable order; equivalent changes are not listed. */
    readonly changes: readonly PolicyChange[];
}
/** The kind of a default policy file name, or null. */
export declare function policyKindOf(path: string): PolicyKind | null;
export declare function classifyChanges(changes: readonly PolicyChange[]): Exclude<PolicyClassification, "unchanged">;
/**
 * Classifies the change from `baseText` (the trusted base; undefined when absent there) to
 * `headText` (the candidate; undefined when it deletes the file). Throws `PolicyError` when the
 * candidate does not parse. A base that does not parse makes the change `unknown`.
 */
export declare function diffPolicy(kind: PolicyKind, path: string, baseText: string | undefined, headText: string | undefined): PolicyDiff;
