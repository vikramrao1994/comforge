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
import type { VectorStore } from "../store/vectorStore.ts";
export interface SemanticIndex {
    /** Eligible chunks in the index, and how many have a vector. */
    readonly coverage: {
        chunks: number;
        withVectors: number;
    };
    readonly dimensions: number;
    /** Documents by best-chunk cosine, best first, restricted to `allowed` when given. */
    rank(query: Float32Array, allowed: ReadonlySet<string> | null): {
        ranked: string[];
        bestSection: Map<string, number>;
    };
}
export declare function loadSemanticIndex(db: Database, store: VectorStore): SemanticIndex;
