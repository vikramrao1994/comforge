import type { VectorEncoding } from "./config.ts";

/** Unit-length copy of the first `dimensions` components (Matryoshka shortening + renormalize). */
export function shortenAndNormalize(vector: ArrayLike<number>, dimensions: number): Float32Array {
  const out = new Float32Array(dimensions);
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    const x = vector[i] ?? 0;
    out[i] = x;
    norm += x * x;
  }
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < dimensions; i++) out[i] = (out[i] ?? 0) / norm;
  return out;
}

/**
 * Stored bytes for a unit vector. `i8` is symmetric per-vector quantization: the first four
 * bytes are the float32 scale, then one signed byte per component.
 */
export function encodeVector(unit: Float32Array, encoding: VectorEncoding): Uint8Array {
  if (encoding === "f32") return new Uint8Array(unit.buffer.slice(0));
  let maxAbs = 0;
  for (const x of unit) maxAbs = Math.max(maxAbs, Math.abs(x));
  const scale = maxAbs > 0 ? maxAbs / 127 : 1;
  const out = new Uint8Array(4 + unit.length);
  new DataView(out.buffer).setFloat32(0, scale, true);
  const q = new Int8Array(out.buffer, 4);
  for (let i = 0; i < unit.length; i++) q[i] = Math.round((unit[i] ?? 0) / scale);
  return out;
}

/** Decode to a unit-length float vector, or null when the bytes do not match the format. */
export function decodeVector(
  bytes: Uint8Array,
  encoding: VectorEncoding,
  dimensions: number,
): Float32Array | null {
  if (encoding === "f32") {
    if (bytes.byteLength !== dimensions * 4) return null;
    const copy = bytes.slice();
    return shortenAndNormalize(new Float32Array(copy.buffer), dimensions);
  }
  if (bytes.byteLength !== 4 + dimensions) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scale = view.getFloat32(0, true);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const q = new Int8Array(bytes.buffer, bytes.byteOffset + 4, dimensions);
  const out = new Float32Array(dimensions);
  for (let i = 0; i < dimensions; i++) out[i] = (q[i] ?? 0) * scale;
  return shortenAndNormalize(out, dimensions);
}

/**
 * Reciprocal-rank fusion. Ties (common: rank r in one list scores like rank r in the other)
 * break by the better lexical rank, then path, so the order is deterministic.
 */
export function fuseRanks(lexical: readonly string[], semantic: readonly string[], k: number) {
  const score = new Map<string, number>();
  const lexRank = new Map<string, number>();
  lexical.forEach((p, i) => {
    score.set(p, (score.get(p) ?? 0) + 1 / (k + i + 1));
    lexRank.set(p, i);
  });
  semantic.forEach((p, i) => {
    score.set(p, (score.get(p) ?? 0) + 1 / (k + i + 1));
  });
  return [...score]
    .sort(
      (a, b) =>
        b[1] - a[1] ||
        (lexRank.get(a[0]) ?? Number.POSITIVE_INFINITY) -
          (lexRank.get(b[0]) ?? Number.POSITIVE_INFINITY) ||
        (a[0] < b[0] ? -1 : 1),
    )
    .map(([path, s]) => ({ path, score: s }));
}
