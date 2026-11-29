/**
 * Hybrid document search:
 *
 *   1. the lexical exact tiers (own ticket id, filename ticket, exact path) stay first, in
 *      `searchIndex()`'s order — a ticket or path lookup is rank 1 exactly as before;
 *   2. the rest is reciprocal-rank fusion (k = 10) of the lexical section list and the
 *      semantic list (best section-chunk cosine), each capped at 100 documents, both
 *      honouring the request's filters.
 *
 * Exact fallback: whenever the semantic side cannot run — kill switch, no text to embed,
 * no vectors, provider not configured, timeout, error or rate cap — the result is
 * `searchIndex()`'s own output, byte for byte. A failure never widens what is returned.
 */
import type { Freshness, SearchOutput, SearchRequest } from "../contracts.ts";
import { type KnowledgePolicy } from "../policy.ts";
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import type { SemanticIndex } from "./semanticIndex.ts";
/** Returns a unit query vector, or null when the provider is unavailable for any reason. */
export type QueryEmbedder = (query: string) => Promise<Float32Array | null>;
export interface HybridDependencies {
    semantic: () => SemanticIndex | null;
    embedQuery: QueryEmbedder;
    /** The host's kill switch: true forces the lexical ranking. */
    disabled?: boolean;
    policy?: KnowledgePolicy;
}
export type HybridMode = "hybrid" | "lexical";
export declare function hybridSearchIndex(db: Database, request: SearchRequest, freshness: Freshness, deps: HybridDependencies): Promise<{
    output: SearchOutput;
    mode: HybridMode;
}>;
