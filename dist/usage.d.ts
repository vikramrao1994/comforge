import { z } from "zod";
export declare const ObservedUsageSchema: z.ZodObject<{
    input: z.ZodOptional<z.ZodNumber>;
    output: z.ZodOptional<z.ZodNumber>;
    cacheRead: z.ZodOptional<z.ZodNumber>;
    cacheWrite: z.ZodOptional<z.ZodNumber>;
    reasoning: z.ZodOptional<z.ZodNumber>;
    models: z.ZodDefault<z.ZodArray<z.ZodString>>;
    completeness: z.ZodEnum<{
        complete: "complete";
        "lower-bound": "lower-bound";
        unavailable: "unavailable";
    }>;
    reason: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ObservedUsage = z.infer<typeof ObservedUsageSchema>;
export declare const unavailableUsage: (reason: string) => ObservedUsage;
/**
 * Claude Code: the result envelope states the whole run. Without one (an interrupted stream), the
 * assistant messages are summed once per message id, which is a lower bound.
 */
export declare function claudeUsage(stdout: string): ObservedUsage;
/** Codex: `turn.completed` states a turn. A turn that started and did not complete is not counted. */
export declare function codexUsage(stdout: string): ObservedUsage;
/**
 * OpenCode: each finished step states its tokens; a step repeated by id is counted once. Its
 * `output` is the visible text only, with reasoning beside it: added here, so that reasoning is part
 * of output for every client.
 */
export declare function opencodeUsage(stdout: string): ObservedUsage;
/** What a run ended early can claim at most. */
export declare const asInterrupted: (u: ObservedUsage, reason: string) => ObservedUsage;
/** Every token a run was billed or metered for: reasoning is inside output, so not added. */
export declare const totalTokens: (u: ObservedUsage) => number;
export declare const ESTIMATE_SCHEMA = "comforge-token-estimate/v1";
export declare const MIN_SAMPLES = 5;
export declare const SAMPLE_WINDOW_DAYS = 90;
/** One past launch, as identifiers and counts. */
export interface UsageSample {
    repositoryId: number;
    client: string;
    /** The model that was asked for (null: the account's default). */
    model: string | null;
    kind: "initial" | "revision";
    /** `first` or `continuation`: a continued launch starts from work that exists. */
    checkpoint: "first" | "continuation";
    endedAt: string;
    usage: ObservedUsage;
}
export interface TokenEstimate {
    schema: typeof ESTIMATE_SCHEMA;
    modelId: string | null;
    initialContext: {
        low: number;
        high: number;
        method: "tokenizer" | "approximation";
    } | null;
    expectedTotal: {
        p50: number;
        p90: number;
        sampleCount: number;
        /** Of them, how many were cut short. The forecast is the same however far they would have gone. */
        lowerBounds: number;
        window: string;
        method: string;
        confidence: "low" | "medium";
    } | null;
    /** Why there is no forecast. */
    unavailable: string | null;
    observed: ObservedUsage | null;
    assumptions: string[];
    generatedAt: string;
}
/** Two and a half to four characters per token covers English prose and code; it is a range. */
export declare function approximateTokens(characters: number): {
    low: number;
    high: number;
};
export declare function estimateTokens(input: {
    /** Characters of the text the launch is given; null when it could not be read. */
    characters: number | null;
    modelId: string | null;
    like: Omit<UsageSample, "usage" | "endedAt">;
    samples: readonly UsageSample[];
    observed?: ObservedUsage | null;
    now: number;
}): TokenEstimate;
