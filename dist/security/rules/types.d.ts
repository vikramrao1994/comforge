import type { Confidence } from "../contracts.ts";
/** What a rule reports before the engine assigns identity, status, severity and blocking. */
export interface RawFinding {
    readonly code: string;
    readonly path: string;
    readonly line?: number;
    /** Identity-bearing subject (redacted before it reaches here). */
    readonly subject?: string;
    readonly message: string;
    readonly confidence: Confidence;
    readonly evidence?: {
        readonly before?: string;
        readonly after?: string;
    };
    /** Overrides the rule's remediation for this code. */
    readonly remediation?: string;
}
/** A supported-format file that could not be parsed: never silently treated as clean. */
export declare class Unparseable extends Error {
}
export interface RuleEnv {
    readonly trustedEndpoints: readonly string[];
}
/**
 * A rule type. `inspect` reports what holds in one state (compared before/after by identity);
 * `compare` reports what a transition did (always new). Both may throw `Unparseable`.
 */
export interface RuleType<R> {
    inspect?(path: string, text: string, rule: R, env: RuleEnv): RawFinding[];
    compare?(path: string, before: string | undefined, after: string | undefined, rule: R, env: RuleEnv): RawFinding[];
}
export declare function parseJsonObject(text: string, what: string): Record<string, unknown>;
export declare const isRecord: (v: unknown) => v is Record<string, unknown>;
export declare const strings: (v: unknown) => string[];
/** Items of `after` not in `before`, and of `before` not in `after` (by value). */
export declare function listDelta(before: readonly string[], after: readonly string[]): {
    added: string[];
    removed: string[];
};
/** 1-based line of the first occurrence of `needle` in `text`, if any. */
export declare function lineOf(text: string | undefined, needle: string): number | undefined;
