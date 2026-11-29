/**
 * Incremental embedding of an index snapshot into a vector store: only chunks whose
 * content-addressed key is absent are sent, and keys no current chunk produces are deleted.
 *
 * Spend is bounded before any call: the run's estimated cost (characters / 4 at list price)
 * must fit the budget, or nothing is sent. Requests are sequential and packed under the
 * endpoint's per-request limits; a rate-limited request waits and retries a bounded number of
 * times, and every other provider error stops the run. Batches already written stay, so a
 * rerun resumes where it stopped.
 */
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import type { VectorStore } from "../store/vectorStore.ts";
import { type Embedder } from "./embedder.ts";
export interface EmbedPlan {
    chunks: number;
    present: number;
    missing: number;
    estimatedTokens: number;
    estimatedUsd: number;
}
export interface EmbedResult extends EmbedPlan {
    embedded: number;
    requests: number;
    rateLimitRetries: number;
    removedOrphans: number;
    durationMs: number;
}
export declare class EmbedBudgetExceededError extends Error {
    readonly plan: EmbedPlan;
    readonly budgetUsd: number;
    constructor(plan: EmbedPlan, budgetUsd: number);
}
export declare function planEmbedding(db: Database, store: VectorStore): EmbedPlan;
export declare function embedIndex(db: Database, store: VectorStore, embedder: Embedder, options?: {
    budgetUsd?: number;
    sleep?: (ms: number) => Promise<void>;
    onBatch?: (done: number, total: number) => void;
}): Promise<EmbedResult>;
