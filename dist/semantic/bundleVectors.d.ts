/**
 * Vectors for a bundle. Built from the bundle itself, so only bundle-corpus, secret- and
 * personal-data-redacted section text reaches the host's embedder, and shipped beside it as
 * `knowledge-vectors.sqlite`. Serving verifies the file
 * (integrity, format, and that it names the bundle's own revision) and otherwise ignores it:
 * a missing or bad vectors file leaves the bundle healthy and lexical-only.
 */
import type { KnowledgeDatabase as Database, SqliteOpener } from "../sqlite.ts";
import { type VectorStore } from "../store/vectorStore.ts";
import type { Embedder } from "./embedder.ts";
import { type EmbedResult } from "./embedIndex.ts";
import { type SemanticIndex } from "./semanticIndex.ts";
export declare const BUNDLE_VECTORS_FILE_NAME = "knowledge-vectors.sqlite";
export declare function bundleVectorsFileFor(indexFile: string): string;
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
export declare function buildBundleVectors(sqlite: SqliteOpener, indexFile: string, outFile: string, embedder: Embedder, options?: {
    budgetUsd?: number;
    /**
     * A store of the same format whose vectors are reused by key before anything is embedded
     * (e.g. a CI cache). Keys are content-addressed, so only identical text can match.
     */
    seed?: VectorStore | null;
}): Promise<BundleVectorsManifest>;
/**
 * Lazily loaded semantic view of a served bundle; null (lexical-only) when the vectors file
 * is missing, corrupt, of another format, or built for another revision. Loaded once.
 */
export declare function bundleSemantic(sqlite: SqliteOpener, db: Database, revision: string, vectorsFile: string): () => SemanticIndex | null;
