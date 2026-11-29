import type { RepositoryIdentity } from "../repository.ts";
import { type KnowledgeDatabase as Database, type SqliteOpener } from "../sqlite.ts";
export declare const SCHEMA_VERSION = 1;
/** Default location, relative to the worktree root; a host may choose another file. */
export declare const INDEX_FILE: string;
export interface IndexDatabase {
    db: Database;
    file: string;
}
export declare function indexFilePath(identity: RepositoryIdentity): string;
export declare function readMeta(db: Database, key: string): string | null;
export declare function writeMeta(db: Database, key: string, value: string): void;
/**
 * Open (creating when absent) the worktree's index. A schema-version or identity
 * mismatch drops and recreates every table inside one write transaction, so a
 * concurrent reader sees either the old projection or an empty-then-rebuilt one,
 * never a half-migrated schema.
 */
export declare function openIndexDatabase(identity: RepositoryIdentity, options: {
    sqlite: SqliteOpener;
    /** Digest of the corpus policy this index is built under. */
    policyDigest: string;
    file?: string;
    readonly?: boolean;
}): IndexDatabase;
/**
 * Open an exported index file read-only and prove it usable here: page integrity, and an
 * FTS5 query that fails if this runtime's SQLite lacks FTS5. Throws on any failure.
 */
export declare function openVerifiedReadonlyIndex(sqlite: SqliteOpener, file: string): Database;
/** Write a self-contained copy (rollback journal, no WAL) that opens read-only from an image. */
export declare function exportIndex(db: Database, outFile: string): void;
