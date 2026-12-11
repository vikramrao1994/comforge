import type { TddMode, TddPolicy } from "./policy.ts";
export declare const RECOMMENDATION_SCHEMA = "comforge-tdd-recommendation/v1";
/** A declared fact: `unknown` is a declaration of ignorance, as is omitting it. */
export declare const TRISTATE: readonly ["yes", "no", "unknown"];
export type Tristate = (typeof TRISTATE)[number];
/** A task type id: a short lowercase slug, so declared metadata cannot carry prose. */
export declare const TASK_TYPE: RegExp;
/** The declared classification. Every field optional; omitted means unknown. */
export interface Classification {
    taskType?: string;
    /** The behaviour under change is deterministic (same input, same observable result). */
    deterministic?: Tristate;
    /** A test can fail for the right reason before the change (a meaningful RED). */
    meaningfulRed?: Tristate;
    /** The task mixes testable behaviour with work no test can drive (design, prose, experiment). */
    mixedScope?: Tristate;
}
/** One trusted rule: every condition given must hold; the first matching rule decides. */
export interface RecommendationRule {
    id: string;
    when: {
        taskTypes?: string[];
        deterministic?: Tristate[];
        meaningfulRed?: Tristate[];
        mixedScope?: Tristate[];
    };
    recommend: TddMode;
}
/** `workflow.tddRecommendation`: absent or `enabled: false` means no recommendation is made. */
export interface RecommendationConfig {
    enabled: boolean;
    taskTypes: string[];
    rules: RecommendationRule[];
    fallback: TddMode;
}
/**
 * Stable reason codes. A code is never renamed or reused; new ones may be added.
 */
export declare const RECOMMENDATION_REASONS: {
    readonly "recommendation-disabled": "the trusted configuration enables no recommendation";
    readonly "rule-matched": "a trusted rule matched the declared classification";
    readonly "no-rule-matched": "no trusted rule matched; the configured fallback applies";
    readonly "task-type-missing": "no task type was declared";
    readonly "task-type-unknown": "the declared task type is not one the repository lists";
    readonly "classification-incomplete": "a fact that enforce depends on was not declared";
    readonly "classification-contradictory": "the declared facts contradict each other (a meaningful RED for non-deterministic behaviour)";
    readonly "not-deterministic": "the behaviour is not declared deterministic; enforce is not advised";
    readonly "red-not-meaningful": "no meaningful failing test is declared feasible; enforce is not advised";
    readonly "mixed-scope": "the task mixes testable and untestable work; enforce would gate all of it, and no criterion-level exemption exists";
    readonly "runner-missing": "the trusted policy configures no test runner; no TDD mode can run";
    readonly "runner-unstructured": "the configured runner reports no structured results; RED cannot be classified, so enforce is not advised";
    readonly "policy-unusable": "the trusted TDD policy cannot run in the advised mode";
    readonly "floor-trusted-mode": "the trusted workflow.tdd.mode is higher; advice never lowers it";
    readonly "floor-pinned-initiative": "the initiative is already pinned to a higher mode; advice never lowers it";
};
export type RecommendationReason = keyof typeof RECOMMENDATION_REASONS;
/** What Comforge read itself. The runner is configured, never executed, by a recommendation. */
export interface VerifiedFacts {
    /** The trusted base revision and its configuration digest. */
    base: string;
    configDigest: string;
    trustedMode: TddMode;
    policy: TddPolicy;
    /** Problems that keep the trusted policy from running in observe and in enforce. */
    problems: {
        observe: string[];
        enforce: string[];
    };
    /** A started initiative's pinned mode, if any. */
    initiative: {
        id: string;
        pinnedMode: TddMode;
        source: string | null;
    } | null;
    /** The published specification, when `--issue` was given and verified. */
    specification: {
        issueNumber: number;
        digest: string;
    } | null;
}
export interface Recommendation {
    schema: typeof RECOMMENDATION_SCHEMA;
    ticket: string;
    authority: "advisory";
    policyActivated: false;
    enabled: boolean;
    /** The mode to choose: the advice, raised to any trusted or pinned floor. Null when disabled. */
    recommendedMode: TddMode | null;
    /** The rules' advice after Comforge's own constraints, before any floor. */
    advisedMode: TddMode | null;
    /**
     * The lowest mode this task can run in, whatever the advice: the trusted `workflow.tdd.mode`,
     * or a started initiative's pinned mode when higher. Reported even when disabled.
     */
    floor: {
        mode: TddMode;
        source: "trusted-mode" | "pinned-initiative";
    };
    rule: string | null;
    reasons: RecommendationReason[];
    rationale: string[];
    /** Declared facts that would change or firm up the advice. */
    missing: string[];
    constraints: string[];
    inputs: {
        declared: {
            provenance: "declared";
            taskType: string | null;
            deterministic: Tristate;
            meaningfulRed: Tristate;
            mixedScope: Tristate;
        };
        verified: {
            provenance: "verified";
            base: string;
            configDigest: string;
            trustedMode: TddMode;
            runner: {
                configured: boolean;
                kind: string | null;
                structured: boolean;
                /** A recommendation never runs the runner: its availability is not claimed. */
                availability: "unverified";
            };
            initiative: {
                id: string;
                pinnedMode: TddMode;
                source: string | null;
            } | null;
            specification: {
                issueNumber: number;
                digest: string;
            } | null;
            rulesDigest: string | null;
        };
    };
    next: string;
}
export declare const rulesDigest: (config: RecommendationConfig) => string;
/** Problems with a declared classification as a whole; any one refuses the request (usage). */
export declare function classificationProblems(c: Classification): string[];
/**
 * The recommendation. Order, documented and tested:
 * 1. disabled: no advice (the floor is still reported);
 * 2. the first trusted rule whose conditions all hold, else the fallback;
 * 3. Comforge's own constraints, which only lower the advice: enforce needs a structured runner
 *    and declared deterministic behaviour, a feasible meaningful RED, no mixed scope and no
 *    contradiction (else observe); any TDD mode needs a usable policy (else off);
 * 4. the floor, which only raises it: the trusted mode, then an initiative's pinned mode.
 */
export declare function recommend(ticket: string, config: RecommendationConfig | undefined, declared: Classification, facts: VerifiedFacts): Recommendation;
