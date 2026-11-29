import type { VectorFormat } from "../semantic/chunks.ts";
import { type KnowledgeDatabase as Database, type SqliteOpener } from "../sqlite.ts";
export declare const STORE_SCHEMA_VERSION = "1";
export interface VectorStore {
    readonly db: Database;
    readonly file: string;
    readonly format: VectorFormat;
    has(key: string): boolean;
    get(key: string): Uint8Array | null;
    put(entries: readonly {
        key: string;
        bytes: Uint8Array;
    }[]): void;
    /** Delete every vector whose key is not in `live`; returns how many were removed. */
    removeOrphans(live: ReadonlySet<string>): number;
    count(): number;
    readMeta(key: string): string | null;
    writeMeta(key: string, value: string): void;
    close(): void;
}
export declare class VectorStoreUnavailableError extends Error {
    constructor(message: string);
}
/** Writable store; a corrupt file or one of another format is recreated empty. */
export declare function openWritableVectorStore(sqlite: SqliteOpener, file: string, format: VectorFormat): VectorStore;
/**
 * Read-only store for serving. Throws `VectorStoreUnavailableError` for a missing, corrupt or
 * mismatched file; callers then serve lexical results only.
 */
export declare function openReadonlyVectorStore(sqlite: SqliteOpener, file: string, format: VectorFormat): VectorStore;
/** Self-contained copy (no WAL) for a read-only image, like `exportIndex`. */
export declare function exportVectorStore(store: VectorStore, outFile: string): void;
