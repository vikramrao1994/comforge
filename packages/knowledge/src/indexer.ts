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

import { statSync } from "node:fs";
import type { Freshness } from "./contracts.ts";
import { type Snapshot, scanRepository } from "./discovery.ts";
import { PARSER_VERSION } from "./parseDocument.ts";
import type { KnowledgePolicy } from "./policy.ts";
import { listLastCommits, type RepositoryIdentity } from "./repository.ts";
import type { KnowledgeDatabase as Database } from "./sqlite.ts";
import { type IndexDatabase, readMeta } from "./store/database.ts";
import { type ApplyCounts, applySnapshot } from "./store/indexWriter.ts";

const RUN_HISTORY_KEPT = 50;

export interface RefreshResult {
  freshness: Freshness;
  counts: ApplyCounts | null;
  durationMs: number;
}

function nowIso(): string {
  return new Date().toISOString();
}

function errorSummary(error: unknown): string {
  // Class and message only — messages here come from git/sqlite, never document text.
  const e = error instanceof Error ? error : new Error(String(error));
  return `${e.name}: ${e.message}`.slice(0, 300);
}

function startRun(db: Database, kind: "refresh" | "rebuild", startedAt: string): number {
  const result = db.run(
    "INSERT INTO index_run (kind, status, started_at) VALUES (?, 'running', ?)",
    [kind, startedAt],
  );
  db.run(`DELETE FROM index_run WHERE id <= ? - ${RUN_HISTORY_KEPT}`, [
    Number(result.lastInsertRowid),
  ]);
  return Number(result.lastInsertRowid);
}

function finishRun(
  db: Database,
  id: number,
  fields: {
    status: "completed" | "failed";
    durationMs: number;
    snapshot?: Snapshot;
    counts?: ApplyCounts;
    error?: string;
  },
): void {
  const c = fields.counts;
  db.run(
    `UPDATE index_run SET status = ?, finished_at = ?, duration_ms = ?, head = ?, branch = ?, discovered = ?, added = ?,
       updated = ?, metadata_updated = ?, removed = ?, unchanged = ?, renamed = ?, parse_fallbacks = ?,
       exclusions_json = ?, error = ? WHERE id = ?`,
    [
      fields.status,
      nowIso(),
      fields.durationMs,
      fields.snapshot?.head.head ?? null,
      fields.snapshot?.head.branch ?? null,
      c?.discovered ?? 0,
      c?.added ?? 0,
      c?.updated ?? 0,
      c?.metadataUpdated ?? 0,
      c?.removed ?? 0,
      c?.unchanged ?? 0,
      c?.renamed ?? 0,
      c?.parseFallbacks ?? 0,
      JSON.stringify(fields.snapshot?.exclusions ?? {}),
      fields.error ?? null,
      id,
    ],
  );
}

function indexedFreshness(
  db: Database,
  status: Freshness["status"],
  checkedAt: string,
  error?: string,
): Freshness {
  const indexedHead = readMeta(db, "indexed_head") || null;
  // A stale answer cannot vouch for the live HEAD: inspection is what failed.
  const live = status !== "stale";
  return {
    status,
    checkedAt,
    head: live ? indexedHead : null,
    branch: live ? readMeta(db, "indexed_branch") || null : null,
    indexedHead,
    indexedAt: readMeta(db, "indexed_at"),
    ...(error ? { error } : {}),
  };
}

function hasIndexedOnce(db: Database): boolean {
  return readMeta(db, "snapshot_digest") !== null;
}

function runApply(
  index: IndexDatabase,
  identity: RepositoryIdentity,
  kind: "refresh" | "rebuild",
  policy: KnowledgePolicy,
): { snapshot: Snapshot; counts: ApplyCounts } {
  const { db } = index;
  let snapshot: Snapshot | null = null;
  let counts: ApplyCounts | null = null;
  db.transaction(() => {
    snapshot = scanRepository(identity.root, policy);
    const scanned = snapshot;
    counts = applySnapshot(
      db,
      scanned,
      (paths) => listLastCommits(identity.root, scanned.head.head, [...policy.pathspecs], paths),
      { full: kind === "rebuild", now: nowIso(), policy },
    );
  });
  if (!snapshot || !counts) throw new Error("index transaction produced no snapshot");
  return { snapshot, counts };
}

/**
 * Bring the index up to date with the worktree. Never throws once an index exists:
 * an inspection or write failure returns `status: "stale"` with the error, and the
 * previous projection stays readable. With no prior index, failure throws.
 */
export function ensureFresh(
  index: IndexDatabase,
  identity: RepositoryIdentity,
  policy: KnowledgePolicy,
): RefreshResult {
  const { db } = index;
  const started = performance.now();
  const checkedAt = nowIso();
  let precheck: Snapshot;
  try {
    precheck = scanRepository(identity.root, policy);
  } catch (error) {
    if (!hasIndexedOnce(db)) throw error;
    return {
      freshness: indexedFreshness(db, "stale", checkedAt, errorSummary(error)),
      counts: null,
      durationMs: performance.now() - started,
    };
  }
  const upToDate =
    readMeta(db, "snapshot_digest") === precheck.digest &&
    readMeta(db, "parser_version") === String(PARSER_VERSION);
  if (upToDate) {
    return {
      freshness: indexedFreshness(db, "current", checkedAt),
      counts: null,
      durationMs: performance.now() - started,
    };
  }
  const runId = startRun(db, "refresh", checkedAt);
  try {
    const { snapshot, counts } = runApply(index, identity, "refresh", policy);
    const durationMs = performance.now() - started;
    finishRun(db, runId, { status: "completed", durationMs, snapshot, counts });
    return { freshness: indexedFreshness(db, "refreshed", checkedAt), counts, durationMs };
  } catch (error) {
    const durationMs = performance.now() - started;
    finishRun(db, runId, { status: "failed", durationMs, error: errorSummary(error) });
    if (!hasIndexedOnce(db)) throw error;
    return {
      freshness: indexedFreshness(db, "stale", checkedAt, errorSummary(error)),
      counts: null,
      durationMs,
    };
  }
}

/** Reparse every document in one transaction. On failure the previous index survives and the error is rethrown. */
export function rebuildIndex(
  index: IndexDatabase,
  identity: RepositoryIdentity,
  policy: KnowledgePolicy,
): RefreshResult {
  const { db } = index;
  const started = performance.now();
  const checkedAt = nowIso();
  const runId = startRun(db, "rebuild", checkedAt);
  try {
    const { snapshot, counts } = runApply(index, identity, "rebuild", policy);
    const durationMs = performance.now() - started;
    finishRun(db, runId, { status: "completed", durationMs, snapshot, counts });
    db.exec(
      "INSERT INTO section_fts(section_fts) VALUES('optimize'); INSERT INTO document_fts(document_fts) VALUES('optimize');",
    );
    // A full rebuild frees every old page (~25 MB on this corpus); reclaim them and fold the
    // WAL back. Best effort: VACUUM needs exclusive access, and a concurrent reader may hold it.
    try {
      db.exec("VACUUM;");
    } catch {
      // another connection is reading; the space is reused by later writes instead
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    return { freshness: indexedFreshness(db, "refreshed", checkedAt), counts, durationMs };
  } catch (error) {
    finishRun(db, runId, {
      status: "failed",
      durationMs: performance.now() - started,
      error: errorSummary(error),
    });
    throw error;
  }
}

export function databaseBytes(file: string): number {
  let total = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      total += statSync(file + suffix).size;
    } catch {
      // sidecar absent
    }
  }
  return total;
}
