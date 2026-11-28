/**
 * Semantic retrieval constants. Every value here was fixed by a pre-registered measurement
 * on a real corpus, so change one only by re-running such an evaluation: a different value
 * is a different retrieval system, and vectors stored under one format never match another.
 */

/**
 * The model id recorded in the stored format and in every vector key. It labels the vectors;
 * the package contacts no provider, and a host's embedder must be the one this id names.
 */
export const EMBEDDING_MODEL = "text-embedding-3-small";
/** Native dimensionality; `STORED_DIMENSIONS` is requested from the API (Matryoshka shortening). */
export const NATIVE_DIMENSIONS = 1536;

export type VectorEncoding = "f32" | "i8";

/**
 * The stored vector format, chosen by a pre-registered format benchmark:
 * int8 at full dimensionality matches float32's ranking exactly at a
 * quarter of the size. Do not shorten to 512: it lost 0.05 NDCG@10 on the first-run set and a
 * frozen query.
 */
export const STORED_DIMENSIONS = NATIVE_DIMENSIONS;
export const STORED_ENCODING: VectorEncoding = "i8";

/**
 * Embedding input contract: `title \n heading path \n\n body window`. The text builder in
 * `chunks.ts` is the contract; any change to it must bump this id so no old vector matches.
 * The id is the one the format's acceptance gates were measured with.
 */
export const INPUT_CONTRACT = "ek003-section-v1";
export const WINDOW_CHARS = 6000;
export const WINDOW_OVERLAP = 600;
export const MAX_INPUT_CHARS = 24_000;

/** Reciprocal-rank fusion constant — the confirmed C1 candidate. Do not use 60: it failed G3. */
export const HYBRID_RRF_K = 10;
/** Each list contributes at most this many documents to the fusion. */
export const HYBRID_POOL = 100;

/** A query embedding slower than this falls back to the lexical ranking. */
export const QUERY_EMBEDDING_TIMEOUT_MS = 2500;
/** Process-wide ceiling on query embeddings per minute; beyond it searches are lexical. */
export const QUERY_EMBEDDINGS_PER_MINUTE = 60;

/** Indexing: list price used for the pre-call budget estimate, and the request packing limits. */
export const EMBEDDING_USD_PER_MTOK = 0.02;
export const CHARS_PER_TOKEN_ESTIMATE = 4;
export const MAX_TOKENS_PER_REQUEST = 200_000;
export const MAX_INPUTS_PER_REQUEST = 256;
export const DEFAULT_EMBED_BUDGET_USD = 0.5;
export const RATE_LIMIT_BACKOFF_MS = 15_000;
export const MAX_RATE_LIMIT_RETRIES = 8;
