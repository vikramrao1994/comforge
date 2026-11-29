/**
 * Semantic retrieval constants. Every value here was fixed by a pre-registered measurement
 * on a real corpus, so change one only by re-running such an evaluation: a different value
 * is a different retrieval system, and vectors stored under one format never match another.
 */
/**
 * The model id recorded in the stored format and in every vector key. It labels the vectors;
 * the package contacts no provider, and a host's embedder must be the one this id names.
 */
export declare const EMBEDDING_MODEL = "text-embedding-3-small";
/** Native dimensionality; `STORED_DIMENSIONS` is requested from the API (Matryoshka shortening). */
export declare const NATIVE_DIMENSIONS = 1536;
export type VectorEncoding = "f32" | "i8";
/**
 * The stored vector format, chosen by a pre-registered format benchmark:
 * int8 at full dimensionality matches float32's ranking exactly at a
 * quarter of the size. Do not shorten to 512: it lost 0.05 NDCG@10 on the first-run set and a
 * frozen query.
 */
export declare const STORED_DIMENSIONS = 1536;
export declare const STORED_ENCODING: VectorEncoding;
/**
 * Embedding input contract: `title \n heading path \n\n body window`. The text builder in
 * `chunks.ts` is the contract; any change to it must bump this id so no old vector matches.
 * The id is the one the format's acceptance gates were measured with.
 */
export declare const INPUT_CONTRACT = "ek003-section-v1";
export declare const WINDOW_CHARS = 6000;
export declare const WINDOW_OVERLAP = 600;
export declare const MAX_INPUT_CHARS = 24000;
/** Reciprocal-rank fusion constant — the confirmed C1 candidate. Do not use 60: it failed G3. */
export declare const HYBRID_RRF_K = 10;
/** Each list contributes at most this many documents to the fusion. */
export declare const HYBRID_POOL = 100;
/** A query embedding slower than this falls back to the lexical ranking. */
export declare const QUERY_EMBEDDING_TIMEOUT_MS = 2500;
/** Process-wide ceiling on query embeddings per minute; beyond it searches are lexical. */
export declare const QUERY_EMBEDDINGS_PER_MINUTE = 60;
/** Indexing: list price used for the pre-call budget estimate, and the request packing limits. */
export declare const EMBEDDING_USD_PER_MTOK = 0.02;
export declare const CHARS_PER_TOKEN_ESTIMATE = 4;
export declare const MAX_TOKENS_PER_REQUEST = 200000;
export declare const MAX_INPUTS_PER_REQUEST = 256;
export declare const DEFAULT_EMBED_BUDGET_USD = 0.5;
export declare const RATE_LIMIT_BACKOFF_MS = 15000;
export declare const MAX_RATE_LIMIT_RETRIES = 8;
