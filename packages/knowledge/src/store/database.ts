/**
 * The index database: a derived, disposable projection of repository Markdown. Deleting the
 * file loses nothing; the next call rebuilds it.
 *
 * Identity guard: the database records which worktree and which corpus policy built it. A
 * file copied between worktrees, opened through another checkout, or built under another
 * policy is rebuilt instead of being served as this worktree's index.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RepositoryIdentity } from "../repository.ts";
import {
  assertSqliteCapabilities,
  type KnowledgeDatabase as Database,
  openDatabase,
  type SqliteOpener,
} from "../sqlite.ts";

export const SCHEMA_VERSION = 1;
/** Default location, relative to the worktree root; a host may choose another file. */
export const INDEX_FILE = path.join(".comforge", "knowledge", "index.sqlite");

/** WAL readers never block on the single writer; a second writer waits this long. */
const BUSY_TIMEOUT_MS = 15_000;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document (
  path TEXT PRIMARY KEY,
  content_oid TEXT NOT NULL,
  head_oid TEXT,
  git_state TEXT NOT NULL CHECK (git_state IN ('committed','modified','added','untracked')),
  title TEXT NOT NULL,
  ticket_id TEXT,
  ticket_source TEXT NOT NULL CHECK (ticket_source IN ('h1','filename','h1_filename_conflict','none')),
  doc_type TEXT NOT NULL,
  domain TEXT NOT NULL,
  directory TEXT NOT NULL,
  is_archive INTEGER NOT NULL CHECK (is_archive IN (0,1)),
  verdict_text TEXT,
  verdict_letter TEXT CHECK (verdict_letter IS NULL OR verdict_letter IN ('A','B','C','D','E','F','G','H')),
  bytes INTEGER NOT NULL,
  line_count INTEGER NOT NULL,
  section_count INTEGER NOT NULL,
  redaction_count INTEGER NOT NULL,
  parse_status TEXT NOT NULL CHECK (parse_status IN ('ok','fallback')),
  last_commit_oid TEXT,
  last_commit_date TEXT,
  parser_version INTEGER NOT NULL,
  indexed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS document_ticket ON document(ticket_id);

CREATE TABLE IF NOT EXISTS section (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL REFERENCES document(path) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  section_key TEXT NOT NULL UNIQUE,
  heading TEXT NOT NULL,
  heading_path TEXT NOT NULL,
  depth INTEGER NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  body TEXT NOT NULL,
  UNIQUE (path, ordinal)
);

-- Section text is indexed once: external-content FTS over section(heading, body).
CREATE VIRTUAL TABLE IF NOT EXISTS section_fts USING fts5(
  heading, body,
  content='section', content_rowid='id',
  tokenize="porter unicode61 remove_diacritics 2 tokenchars '_'"
);
CREATE TRIGGER IF NOT EXISTS section_ai AFTER INSERT ON section BEGIN
  INSERT INTO section_fts(rowid, heading, body) VALUES (new.id, new.heading, new.body);
END;
CREATE TRIGGER IF NOT EXISTS section_ad AFTER DELETE ON section BEGIN
  INSERT INTO section_fts(section_fts, rowid, heading, body) VALUES ('delete', old.id, old.heading, old.body);
END;

-- Document-level fields (path words, title, verdict). Small, so internal content.
CREATE VIRTUAL TABLE IF NOT EXISTS document_fts USING fts5(
  path_terms, title, verdict,
  tokenize="porter unicode61 remove_diacritics 2 tokenchars '_'"
);
CREATE TRIGGER IF NOT EXISTS document_ai AFTER INSERT ON document BEGIN
  INSERT INTO document_fts(rowid, path_terms, title, verdict)
  VALUES (new.rowid, replace(replace(replace(new.path, '/', ' '), '-', ' '), '.md', ''), new.title, coalesce(new.verdict_text, ''));
END;
CREATE TRIGGER IF NOT EXISTS document_ad AFTER DELETE ON document BEGIN
  DELETE FROM document_fts WHERE rowid = old.rowid;
END;

CREATE TABLE IF NOT EXISTS index_run (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('refresh','rebuild')),
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms REAL,
  head TEXT,
  branch TEXT,
  discovered INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  metadata_updated INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  renamed INTEGER NOT NULL DEFAULT 0,
  parse_fallbacks INTEGER NOT NULL DEFAULT 0,
  exclusions_json TEXT NOT NULL DEFAULT '{}',
  error TEXT
);
`;

const DROP_SQL = `
DROP TRIGGER IF EXISTS section_ai; DROP TRIGGER IF EXISTS section_ad;
DROP TRIGGER IF EXISTS document_ai; DROP TRIGGER IF EXISTS document_ad;
DROP TABLE IF EXISTS section_fts; DROP TABLE IF EXISTS document_fts;
DROP TABLE IF EXISTS section; DROP TABLE IF EXISTS document;
DROP TABLE IF EXISTS index_run; DROP TABLE IF EXISTS meta;
`;

export interface IndexDatabase {
  db: Database;
  file: string;
}

export function indexFilePath(identity: RepositoryIdentity): string {
  return path.join(identity.root, INDEX_FILE);
}

function identityValue(identity: RepositoryIdentity, policy: string): string {
  return JSON.stringify([identity.root, identity.worktreeGitDir, identity.commonGitDir, policy]);
}

export function readMeta(db: Database, key: string): string | null {
  const row = db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null;
  return row?.value ?? null;
}

export function writeMeta(db: Database, key: string, value: string): void {
  db.run(
    "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}

/**
 * Open (creating when absent) the worktree's index. A schema-version or identity
 * mismatch drops and recreates every table inside one write transaction, so a
 * concurrent reader sees either the old projection or an empty-then-rebuilt one,
 * never a half-migrated schema.
 */
export function openIndexDatabase(
  identity: RepositoryIdentity,
  options: {
    sqlite: SqliteOpener;
    /** Digest of the corpus policy this index is built under. */
    policyDigest: string;
    file?: string;
    readonly?: boolean;
  },
): IndexDatabase {
  const file = options.file ?? indexFilePath(identity);
  if (!options.readonly) {
    mkdirSync(path.dirname(file), { recursive: true });
    // The default location is inside the worktree: keep the derived files out of `git add -A`.
    // A file committed by accident would be deleted under an open connection on checkout.
    const ignore = path.join(path.dirname(file), ".gitignore");
    if (options.file === undefined && !existsSync(ignore)) writeFileSync(ignore, "*\n");
  }
  const db = openDatabase(options.sqlite, file, { readonly: options.readonly === true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    if (options.readonly) return { db, file };
    assertSqliteCapabilities(db);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA synchronous = NORMAL;");

    const hasMeta =
      db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get() !== null;
    const version = hasMeta ? readMeta(db, "schema_version") : null;
    const owner = hasMeta ? readMeta(db, "identity") : null;
    const expected = identityValue(identity, options.policyDigest);
    if (version !== String(SCHEMA_VERSION) || (owner !== null && owner !== expected)) {
      db.transaction(() => {
        db.exec(DROP_SQL);
        db.exec(SCHEMA_SQL);
        writeMeta(db, "schema_version", String(SCHEMA_VERSION));
        writeMeta(db, "identity", expected);
      });
    } else {
      db.exec(SCHEMA_SQL);
      if (owner === null) writeMeta(db, "identity", expected);
    }
    return { db, file };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Open an exported index file read-only and prove it usable here: page integrity, and an
 * FTS5 query that fails if this runtime's SQLite lacks FTS5. Throws on any failure.
 */
export function openVerifiedReadonlyIndex(sqlite: SqliteOpener, file: string): Database {
  const db = openDatabase(sqlite, file, { readonly: true });
  try {
    const check = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
    if (check?.quick_check !== "ok") throw new Error("quick_check failed");
    db.query("SELECT rowid FROM section_fts WHERE section_fts MATCH 'knowledge' LIMIT 1").all();
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Write a self-contained copy (rollback journal, no WAL) that opens read-only from an image. */
export function exportIndex(db: Database, outFile: string): void {
  db.exec("PRAGMA journal_mode = DELETE;");
  db.run("VACUUM INTO ?", [outFile]);
}
