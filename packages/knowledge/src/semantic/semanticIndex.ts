/**
 * In-memory semantic view of one index snapshot: every eligible section chunk that has a
 * vector in the store, scanned exhaustively per query (about 21 k chunks — a brute-force
 * scan is fast enough, so no ANN structure or vector database is involved).
 *
 * A chunk without a vector (new or edited since the last `engineering:embed`) is simply
 * absent here; its document still reaches results through the lexical list. Because keys
 * are content-addressed, a stale vector can never be matched to changed text.
 */
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import { listEmbeddableSections } from "../store/queries.ts";
import type { VectorStore } from "../store/vectorStore.ts";
import { buildSectionChunks } from "./chunks.ts";
import { decodeVector } from "./vectorCodec.ts";

export interface SemanticIndex {
  /** Eligible chunks in the index, and how many have a vector. */
  readonly coverage: { chunks: number; withVectors: number };
  readonly dimensions: number;
  /** Documents by best-chunk cosine, best first, restricted to `allowed` when given. */
  rank(
    query: Float32Array,
    allowed: ReadonlySet<string> | null,
  ): { ranked: string[]; bestSection: Map<string, number> };
}

export function loadSemanticIndex(db: Database, store: VectorStore): SemanticIndex {
  const { dimensions, encoding } = store.format;
  const chunks = buildSectionChunks(listEmbeddableSections(db), store.format);
  const paths: string[] = [];
  const sections: number[] = [];
  const rows: Uint8Array[] = [];
  for (const c of chunks) {
    const bytes = store.get(c.key);
    if (!bytes || !decodeVector(bytes, encoding, dimensions)) continue;
    paths.push(c.path);
    sections.push(c.sectionId);
    rows.push(bytes);
  }
  const n = rows.length;
  // f32: unit vectors as floats. i8: raw int8 components plus one multiplier per row
  // (scale / norm of the dequantized row), so the scan never materializes floats.
  const floats = encoding === "f32" ? new Float32Array(n * dimensions) : null;
  const ints = encoding === "i8" ? new Int8Array(n * dimensions) : null;
  const rowScale = new Float32Array(n);
  rows.forEach((bytes, r) => {
    if (floats) {
      floats.set(decodeVector(bytes, "f32", dimensions) as Float32Array, r * dimensions);
      rowScale[r] = 1;
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const scale = view.getFloat32(0, true);
    const q = new Int8Array(bytes.buffer, bytes.byteOffset + 4, dimensions);
    let norm = 0;
    for (let i = 0; i < dimensions; i++) norm += ((q[i] ?? 0) * scale) ** 2;
    (ints as Int8Array).set(q, r * dimensions);
    rowScale[r] = norm > 0 ? scale / Math.sqrt(norm) : 0;
  });

  return {
    coverage: { chunks: chunks.length, withVectors: n },
    dimensions,
    rank(query, allowed) {
      const best = new Map<string, { score: number; section: number }>();
      if (query.length !== dimensions) return { ranked: [], bestSection: new Map() };
      for (let r = 0; r < n; r++) {
        const p = paths[r] as string;
        if (allowed && !allowed.has(p)) continue;
        const off = r * dimensions;
        let dot = 0;
        if (floats)
          for (let d = 0; d < dimensions; d++) dot += (floats[off + d] ?? 0) * (query[d] ?? 0);
        else
          for (let d = 0; d < dimensions; d++)
            dot += ((ints as Int8Array)[off + d] ?? 0) * (query[d] ?? 0);
        const score = dot * (rowScale[r] ?? 0);
        const prev = best.get(p);
        if (!prev || score > prev.score) best.set(p, { score, section: sections[r] as number });
      }
      const ordered = [...best].sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1));
      return {
        ranked: ordered.map(([p]) => p),
        bestSection: new Map(ordered.map(([p, s]) => [p, s.section])),
      };
    },
  };
}
