import type { VectorEncoding } from "./config.ts";
/** Unit-length copy of the first `dimensions` components (Matryoshka shortening + renormalize). */
export declare function shortenAndNormalize(vector: ArrayLike<number>, dimensions: number): Float32Array;
/**
 * Stored bytes for a unit vector. `i8` is symmetric per-vector quantization: the first four
 * bytes are the float32 scale, then one signed byte per component.
 */
export declare function encodeVector(unit: Float32Array, encoding: VectorEncoding): Uint8Array;
/** Decode to a unit-length float vector, or null when the bytes do not match the format. */
export declare function decodeVector(bytes: Uint8Array, encoding: VectorEncoding, dimensions: number): Float32Array | null;
/**
 * Reciprocal-rank fusion. Ties (common: rank r in one list scores like rank r in the other)
 * break by the better lexical rank, then path, so the order is deterministic.
 */
export declare function fuseRanks(lexical: readonly string[], semantic: readonly string[], k: number): {
    path: string;
    score: number;
}[];
