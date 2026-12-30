import { type Limits, type VerificationEngine, type VerificationInput } from "./contracts.ts";
import { type Run } from "./process.ts";
export declare const sha256: (text: string | Uint8Array) => string;
/** Identifies a question: the same digest is the same facts, model, bounds and limits. */
export declare const inputDigest: (input: VerificationInput, limits: Limits) => string;
/**
 * What a stored result may be reused for: only the same question asked of the same engine. A cache
 * keyed by less would show an old proof for a new head.
 */
export declare const cacheKey: (input: VerificationInput, limits: Limits, engineSha256: string) => string;
/** All that a proof says of itself, so that a reader can tell other words from it. */
export declare const PROVED: {
    readonly graph: "no rule in scope is broken by the facts that were given";
    readonly model: "the property holds in every state of the model within these bounds";
};
export interface EngineOptions {
    /** The owner's settings file. */
    readonly settingsFile?: string;
    /** The repository that is judged: it may hold neither the settings nor the engine. */
    readonly checkout: string | null;
    readonly platform?: string;
    /** `none` runs it without the system's containment, and every report says so. Left out: what works here. */
    readonly containment?: "none";
    /** For tests: runs instead of a process. */
    readonly run?: (input: string, limits: Limits, signal?: AbortSignal) => Promise<Run>;
}
export declare function createEngine(options: EngineOptions): VerificationEngine;
/** Whether a stored report is about exactly this head, question and engine: else it is stale. */
export declare function isCurrent(report: {
    readonly head: string;
    readonly inputDigest: string;
    readonly engine: {
        readonly sha256: string | null;
    };
}, now: {
    readonly head: string;
    readonly inputDigest: string;
    readonly engineSha256: string;
}): boolean;
