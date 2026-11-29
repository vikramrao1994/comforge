/**
 * Applies a discovery snapshot to the index in ONE write transaction.
 *
 * Race the design prevents: process A scans an older working tree, process B scans
 * a newer one and commits, then A overwrites B with stale rows. The snapshot passed
 * here is therefore produced by `scan()` *inside* `BEGIN IMMEDIATE` — the SQLite
 * write lock serialises scan + apply as a unit, and the cheap digest pre-check that
 * runs outside the lock is only an optimisation, never a basis for writing.
 *
 * Per document: unchanged content and metadata → no write; same content but new
 * git provenance → metadata UPDATE only (sections and FTS untouched); new content or
 * parser version → delete + reinsert document, sections and FTS rows; missing →
 * delete. A thrown error rolls the whole transaction back, so readers keep the
 * previous consistent projection.
 */
import type { Snapshot } from "../discovery.ts";
import type { KnowledgePolicy } from "../policy.ts";
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
export interface ApplyCounts {
    discovered: number;
    added: number;
    updated: number;
    metadataUpdated: number;
    removed: number;
    unchanged: number;
    renamed: number;
    parseFallbacks: number;
}
export type LastCommitLookup = (paths: ReadonlySet<string>) => Map<string, {
    oid: string;
    date: string;
}>;
/**
 * Must be called inside a write transaction. `full` forces every document to be
 * reparsed (explicit rebuild); otherwise only differing documents are touched.
 */
export declare function applySnapshot(db: Database, snapshot: Snapshot, lookupLastCommits: LastCommitLookup, options: {
    full: boolean;
    now: string;
    policy: KnowledgePolicy;
}): ApplyCounts;
