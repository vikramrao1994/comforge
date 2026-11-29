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

import { createHash } from "node:crypto";
import type { Candidate, Snapshot } from "../discovery.ts";
import { PARSER_VERSION, parseDocument } from "../parseDocument.ts";
import type { KnowledgePolicy } from "../policy.ts";
import { redactSecrets } from "../redactSecrets.ts";
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import { readMeta, writeMeta } from "./database.ts";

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

interface StoredRow {
  path: string;
  content_oid: string;
  head_oid: string | null;
  git_state: string;
  last_commit_oid: string | null;
  last_commit_date: string | null;
  parser_version: number;
}

export type LastCommitLookup = (
  paths: ReadonlySet<string>,
) => Map<string, { oid: string; date: string }>;

const decoder = new TextDecoder("utf-8", { fatal: false });

function insertDocument(
  db: Database,
  candidate: Candidate,
  lastCommit: { oid: string; date: string } | null,
  now: string,
  policy: KnowledgePolicy,
): "ok" | "fallback" {
  // SQLite drivers disagree on text containing NUL (one truncates on read), which would make
  // the same rows digest differently per runtime; a NUL is never meaningful in Markdown.
  const redacted = redactSecrets(decoder.decode(candidate.bytes).replaceAll("\u0000", "\uFFFD"));
  const parsed = parseDocument(candidate.path, redacted.text, policy);
  const m = parsed.metadata;
  db.run(
    `INSERT INTO document (path, content_oid, head_oid, git_state, title, ticket_id, ticket_source, doc_type, domain,
       directory, is_archive, verdict_text, verdict_letter, bytes, line_count, section_count, redaction_count,
       parse_status, last_commit_oid, last_commit_date, parser_version, indexed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      candidate.path,
      candidate.contentOid,
      candidate.headOid,
      candidate.gitState,
      m.title,
      m.ticketId,
      m.ticketSource,
      m.docType,
      m.domain,
      m.directory,
      candidate.isArchive ? 1 : 0,
      m.verdictText,
      m.verdictLetter,
      candidate.bytes.byteLength,
      parsed.lineCount,
      parsed.sections.length,
      redacted.count,
      parsed.parseStatus,
      lastCommit?.oid ?? null,
      lastCommit?.date ?? null,
      PARSER_VERSION,
      now,
    ],
  );
  const insertSection = db.prepare(
    `INSERT INTO section (path, ordinal, section_key, heading, heading_path, depth, start_line, end_line, body)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  // Path AND content scope the key: two paths with identical bytes (a copied report,
  // two empty files) must not collide on the UNIQUE section_key.
  const pathTag = createHash("sha1").update(candidate.path).digest("hex").slice(0, 8);
  const keyPrefix = `${pathTag}.${candidate.contentOid.slice(0, 12)}`;
  for (const s of parsed.sections) {
    insertSection.run(
      candidate.path,
      s.ordinal,
      `${keyPrefix}:${s.ordinal}`,
      s.heading,
      s.headingPath,
      s.depth,
      s.startLine,
      s.endLine,
      s.body,
    );
  }
  return parsed.parseStatus;
}

function deleteDocument(db: Database, path: string): void {
  // Explicit child delete first: the section_ad trigger keeps section_fts in step.
  db.run("DELETE FROM section WHERE path = ?", [path]);
  db.run("DELETE FROM document WHERE path = ?", [path]);
}

/**
 * Must be called inside a write transaction. `full` forces every document to be
 * reparsed (explicit rebuild); otherwise only differing documents are touched.
 */
export function applySnapshot(
  db: Database,
  snapshot: Snapshot,
  lookupLastCommits: LastCommitLookup,
  options: { full: boolean; now: string; policy: KnowledgePolicy },
): ApplyCounts {
  const counts: ApplyCounts = {
    discovered: snapshot.candidates.length,
    added: 0,
    updated: 0,
    metadataUpdated: 0,
    removed: 0,
    unchanged: 0,
    renamed: 0,
    parseFallbacks: 0,
  };
  const stored = new Map<string, StoredRow>();
  for (const row of db
    .query(
      "SELECT path, content_oid, head_oid, git_state, last_commit_oid, last_commit_date, parser_version FROM document",
    )
    .all() as StoredRow[]) {
    stored.set(row.path, row);
  }

  // A parser change recorded either per row or in meta reparses everything: a
  // projection built by another parser version is never kept.
  const full = options.full || readMeta(db, "parser_version") !== String(PARSER_VERSION);

  // Last-commit provenance only changes with HEAD; reuse stored values otherwise.
  const headChanged = readMeta(db, "indexed_head") !== (snapshot.head.head ?? "");
  const needCommits = new Set<string>();
  for (const c of snapshot.candidates) {
    const row = stored.get(c.path);
    if (full || headChanged || !row || row.content_oid !== c.contentOid) needCommits.add(c.path);
  }
  const lastCommits = lookupLastCommits(needCommits);
  const commitFor = (c: Candidate): { oid: string; date: string } | null => {
    if (needCommits.has(c.path)) return lastCommits.get(c.path) ?? null;
    const row = stored.get(c.path);
    return row?.last_commit_oid && row.last_commit_date
      ? { oid: row.last_commit_oid, date: row.last_commit_date }
      : null;
  };

  const present = new Set(snapshot.candidates.map((c) => c.path));
  const removedOids = new Set<string>();
  for (const [path, row] of stored) {
    if (!present.has(path)) {
      deleteDocument(db, path);
      removedOids.add(row.content_oid);
      counts.removed += 1;
    }
  }

  for (const c of snapshot.candidates) {
    const row = stored.get(c.path);
    const lastCommit = commitFor(c);
    const reparse =
      full || !row || row.content_oid !== c.contentOid || row.parser_version !== PARSER_VERSION;
    if (reparse) {
      if (row) {
        deleteDocument(db, c.path);
        counts.updated += 1;
      } else {
        counts.added += 1;
        if (removedOids.has(c.contentOid)) counts.renamed += 1;
      }
      if (insertDocument(db, c, lastCommit, options.now, options.policy) === "fallback")
        counts.parseFallbacks += 1;
      continue;
    }
    const metadataChanged =
      row.git_state !== c.gitState ||
      row.head_oid !== c.headOid ||
      row.last_commit_oid !== (lastCommit?.oid ?? null) ||
      row.last_commit_date !== (lastCommit?.date ?? null);
    if (metadataChanged) {
      db.run(
        "UPDATE document SET git_state = ?, head_oid = ?, last_commit_oid = ?, last_commit_date = ?, indexed_at = ? WHERE path = ?",
        [
          c.gitState,
          c.headOid,
          lastCommit?.oid ?? null,
          lastCommit?.date ?? null,
          options.now,
          c.path,
        ],
      );
      counts.metadataUpdated += 1;
    } else {
      counts.unchanged += 1;
    }
  }

  writeMeta(db, "indexed_head", snapshot.head.head ?? "");
  writeMeta(db, "indexed_branch", snapshot.head.branch ?? "");
  writeMeta(db, "snapshot_digest", snapshot.digest);
  writeMeta(db, "indexed_at", options.now);
  writeMeta(db, "parser_version", String(PARSER_VERSION));
  return counts;
}
