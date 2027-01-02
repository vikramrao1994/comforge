import { z } from "zod";
/**
 * Task intent: which kind of engineering task a request is, and where an agent should start.
 *
 * Deterministic and local: whole-phrase cues and bounded regular-expression patterns per class, and a
 * fixed table of word weights over them (`intentWords.ts`), with explicit mixed, ambiguous and
 * unclassified outcomes. No model or embedding call, and no confidence is a probability: `high` and
 * `low` describe the margin between scores, nothing more. It recommends; it never grants, never selects a tool for the
 * agent, and never turns a read into a write. A repository may add cues and patterns, replace a
 * class's entry points, or add classes through the `intents` section of its routing manifest.
 *
 * Capability-aware: an entry point that needs local initiative state, the GitHub tracker or the
 * knowledge index is replaced by its fallback when that is known to be unavailable, and is
 * marked conditional when it is not known, so an agent is not sent into a call that can only
 * fail. Every recommendation names when the Comforge entry point is the wrong tool.
 */
export declare const INTENT_SCHEMA = "comforge-intent/v2";
export declare const NEEDS: readonly ["state", "tracker", "knowledge"];
export type Need = (typeof NEEDS)[number];
export declare const IntentClassSchema: z.ZodObject<{
    label: z.ZodString;
    cues: z.ZodArray<z.ZodString>;
    patterns: z.ZodDefault<z.ZodArray<z.ZodString>>;
    start: z.ZodArray<z.ZodString>;
    needs: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        knowledge: "knowledge";
        state: "state";
        tracker: "tracker";
    }>>>;
    fallback: z.ZodDefault<z.ZodArray<z.ZodString>>;
    toolset: z.ZodNullable<z.ZodEnum<{
        execution: "execution";
        investigation: "investigation";
        knowledge: "knowledge";
        maintenance: "maintenance";
        review: "review";
    }>>;
    notFor: z.ZodString;
    verify: z.ZodString;
}, z.core.$strict>;
export type IntentClass = z.infer<typeof IntentClassSchema>;
/** Generic classes. A miss is safe: the agent proceeds with its own tools. */
export declare const DEFAULT_INTENTS: Readonly<Record<string, IntentClass>>;
export declare const IntentsSchema: z.ZodRecord<z.ZodString, z.ZodObject<{
    label: z.ZodOptional<z.ZodString>;
    start: z.ZodOptional<z.ZodArray<z.ZodString>>;
    needs: z.ZodOptional<z.ZodDefault<z.ZodArray<z.ZodEnum<{
        knowledge: "knowledge";
        state: "state";
        tracker: "tracker";
    }>>>>;
    fallback: z.ZodOptional<z.ZodDefault<z.ZodArray<z.ZodString>>>;
    toolset: z.ZodOptional<z.ZodNullable<z.ZodEnum<{
        execution: "execution";
        investigation: "investigation";
        knowledge: "knowledge";
        maintenance: "maintenance";
        review: "review";
    }>>>;
    notFor: z.ZodOptional<z.ZodString>;
    verify: z.ZodOptional<z.ZodString>;
    cues: z.ZodOptional<z.ZodArray<z.ZodString>>;
    patterns: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>>;
/** The classes in force: the defaults, with a repository's additions and replacements merged. */
export declare function intentClasses(overrides?: unknown): Record<string, IntentClass>;
/** What is known about the session: true available, false unavailable, absent unknown. */
export type Availability = Partial<Record<Need, boolean>>;
export interface Recommendation {
    id: string;
    label: string;
    start: string[];
    toolset: IntentClass["toolset"];
    notFor: string;
    verify: string;
    /** Needs known to be unavailable: the start above is already their fallback. */
    unavailable: Need[];
    /** Needs not known: the start may fail; use `ifUnavailable` instead when it does. */
    conditional: Need[];
    ifUnavailable: string[];
}
export interface IntentResult {
    schema: typeof INTENT_SCHEMA;
    /** The class, "mixed" for a complementary pair, or null (no class, or an unresolved tie). */
    class: string | null;
    /** For "mixed": the two classes, in the order their entry points are listed. */
    components: string[];
    /** The score margin, not a probability. */
    confidence: "high" | "low" | "none";
    ambiguous: string[];
    matched: string[];
    recommendation: Recommendation | null;
    /** Always present: what to do when Comforge is not the right entry point. */
    fallback: string;
}
/** The supplied patterns that were stopped for this task, and so say nothing about it. */
export declare function unansweredPatterns(task: string, classes: Record<string, IntentClass>): string[];
/** How many of the shipped cues and patterns match, for each class: evidence the word table weighs. */
export declare function ruleHits(task: string): Record<string, number>;
/** The lead the likeliest class needs over the next: below it the answer is "not sure", never a guess. */
export declare const WORD_MARGIN = 0.2;
/**
 * Classifies a task. What the repository's own cues say comes first: they were written for it. Then two
 * asks in one request that belong together are "mixed", with both entry points in order. Everything else
 * is weighed by its words; where two classes are close there is no recommendation.
 */
export declare function classifyIntent(task: string, classes?: Record<string, IntentClass>, availability?: Availability): IntentResult;
/** Ticket-like ids named in a task (for a bounded local state lookup), at most three. */
export declare function ticketsIn(task: string): string[];
