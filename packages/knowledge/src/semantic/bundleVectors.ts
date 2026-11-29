/**
 * Vectors for a bundle. Built from the bundle itself, so only bundle-corpus, secret- and
 * personal-data-redacted section text reaches the host's embedder, and shipped beside it as
 * `knowledge-vectors.sqlite`. Serving verifies the file
 * (integrity, format, and that it names the bundle's own revision) and otherwise ignores it:
 * a missing or bad vectors file leaves the bundle healthy and lexical-only.
 */

import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { KnowledgeDatabase as Database, SqliteOpener } from "../sqlite.ts";
import { openVerifiedReadonlyIndex, readMeta } from "../store/database.ts";
import { listEmbeddableSections } from "../store/queries.ts";
import {
  exportVectorStore,
  openReadonlyVectorStore,
  openWritableVectorStore,
  type VectorStore,
} from "../store/vectorStore.ts";
import { buildSectionChunks, STORED_FORMAT } from "./chunks.ts";
import type { Embedder } from "./embedder.ts";
import { type EmbedResult, embedIndex } from "./embedIndex.ts";
import { loadSemanticIndex, type SemanticIndex } from "./semanticIndex.ts";
import { decodeVector } from "./vectorCodec.ts";

export const BUNDLE_VECTORS_FILE_NAME = "knowledge-vectors.sqlite";

export function bundleVectorsFileFor(indexFile: string): string {
  return path.join(path.dirname(indexFile), BUNDLE_VECTORS_FILE_NAME);
}

export interface BundleVectorsManifest {
  file: string;
  revision: string;
  bytes: number;
  sha256: string;
  model: string;
  dimensions: number;
  encoding: string;
  contract: string;
  /** Vectors reused from the seed store, by key. */
  seeded: number;
  embedding: EmbedResult;
}

export async function buildBundleVectors(
  sqlite: SqliteOpener,
  indexFile: string,
  outFile: string,
  embedder: Embedder,
  options: {
    budgetUsd?: number;
    /**
     * A store of the same format whose vectors are reused by key before anything is embedded
     * (e.g. a CI cache). Keys are content-addressed, so only identical text can match.
     */
    seed?: VectorStore | null;
  } = {},
): Promise<BundleVectorsManifest> {
  const db = openVerifiedReadonlyIndex(sqlite, indexFile);
  const staged = `${outFile}.${process.pid}.build`;
  for (const f of [staged, `${staged}-wal`, `${staged}-shm`]) rmSync(f, { force: true });
  try {
    const revision = readMeta(db, "bundle_revision");
    if (!revision) throw new Error("bundle has no revision");
    const store = openWritableVectorStore(sqlite, staged, STORED_FORMAT);
    try {
      const seed = options.seed;
      let seeded = 0;
      if (seed && seed.format.contract === STORED_FORMAT.contract) {
        // Only vectors that decode at the stored format are reused; anything else is re-embedded.
        const reuse = buildSectionChunks(listEmbeddableSections(db), STORED_FORMAT).flatMap((c) => {
          const bytes = seed.get(c.key);
          return bytes && decodeVector(bytes, STORED_FORMAT.encoding, STORED_FORMAT.dimensions)
            ? [{ key: c.key, bytes }]
            : [];
        });
        store.put(reuse);
        seeded = reuse.length;
      }
      const embedding = await embedIndex(db, store, embedder, options);
      store.writeMeta("bundle_revision", revision);
      store.writeMeta("policy_digest", readMeta(db, "bundle_policy_digest") ?? "unknown");
      const exported = `${outFile}.${process.pid}.tmp`;
      rmSync(exported, { force: true });
      exportVectorStore(store, exported);
      renameSync(exported, outFile);
      return {
        file: outFile,
        revision,
        bytes: statSync(outFile).size,
        sha256: createHash("sha256").update(readFileSync(outFile)).digest("hex"),
        model: STORED_FORMAT.model,
        dimensions: STORED_FORMAT.dimensions,
        encoding: STORED_FORMAT.encoding,
        contract: STORED_FORMAT.contract,
        seeded,
        embedding,
      };
    } finally {
      store.close();
    }
  } finally {
    db.close();
    for (const f of [staged, `${staged}-wal`, `${staged}-shm`]) rmSync(f, { force: true });
  }
}

/**
 * Lazily loaded semantic view of a served bundle; null (lexical-only) when the vectors file
 * is missing, corrupt, of another format, or built for another revision. Loaded once.
 */
export function bundleSemantic(
  sqlite: SqliteOpener,
  db: Database,
  revision: string,
  vectorsFile: string,
): () => SemanticIndex | null {
  let loaded: SemanticIndex | null | undefined;
  return () => {
    if (loaded !== undefined) return loaded;
    try {
      const store = openReadonlyVectorStore(sqlite, vectorsFile, STORED_FORMAT);
      loaded = store.readMeta("bundle_revision") === revision ? loadSemanticIndex(db, store) : null;
      store.close();
    } catch {
      loaded = null;
    }
    return loaded;
  };
}
