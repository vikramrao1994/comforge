import type { Embedder } from "./embedder.ts";
import type { QueryEmbedder } from "./hybridSearch.ts";
/**
 * Bounded query embedding: a timeout per call and a sliding one-minute cap per process.
 * Every failure — not configured, timeout, HTTP error, contract violation, cap — is null,
 * which the hybrid search turns into the exact lexical result.
 */
export declare function createQueryEmbedder(embedder: Embedder | null, options?: {
    timeoutMs?: number;
    perMinute?: number;
    now?: () => number;
}): QueryEmbedder;
