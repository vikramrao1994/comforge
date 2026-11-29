/**
 * Index lifecycle: keep the projection equal to the worktree, or say that it isn't.
 *
 *   ensureFresh()  digest pre-check (no lock) → if different: BEGIN IMMEDIATE →
 *                  rescan inside the lock → apply diff → COMMIT
 *   rebuild()      BEGIN IMMEDIATE → rescan → reparse everything → COMMIT
 *
 * Both run in one transaction, so a failure or a killed process leaves the previous
 * consistent projection (WAL rolls the uncommitted transaction back on next open).
 * Run bookkeeping is written outside that transaction so a failed run stays visible.
 */
import type { Freshness } from "./contracts.ts";
import type { KnowledgePolicy } from "./policy.ts";
import { type RepositoryIdentity } from "./repository.ts";
import { type IndexDatabase } from "./store/database.ts";
import { type ApplyCounts } from "./store/indexWriter.ts";
export interface RefreshResult {
    freshness: Freshness;
    counts: ApplyCounts | null;
    durationMs: number;
}
/**
 * Bring the index up to date with the worktree. Never throws once an index exists:
 * an inspection or write failure returns `status: "stale"` with the error, and the
 * previous projection stays readable. With no prior index, failure throws.
 */
export declare function ensureFresh(index: IndexDatabase, identity: RepositoryIdentity, policy: KnowledgePolicy): RefreshResult;
/** Reparse every document in one transaction. On failure the previous index survives and the error is rethrown. */
export declare function rebuildIndex(index: IndexDatabase, identity: RepositoryIdentity, policy: KnowledgePolicy): RefreshResult;
export declare function databaseBytes(file: string): number;
