/**
 * The vector store: its own SQLite file beside the index (or beside a bundle), never a
 * table in an application database. It holds content-addressed vectors only, no text.
 *
 * A file whose recorded format differs from the requested one is recreated (writable) or
 * refused (read-only), so vectors of different models, dimensions, encodings or input
 * contracts never mix. Like the index, it is a disposable projection: deleting it loses
 * nothing but the embedding spend to rebuild it.
 */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { VectorFormat } from "../semantic/chunks.ts";
import { type KnowledgeDatabase as Database, openDatabase, type SqliteOpener } from "../sqlite.ts";

export const STORE_SCHEMA_VERSION = "1";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vector (key TEXT PRIMARY KEY, v BLOB NOT NULL);
`;

const FORMAT_KEYS = ["model", "dimensions", "encoding", "contract"] as const;

export interface VectorStore {
  readonly db: Database;
  readonly file: string;
  readonly format: VectorFormat;
  has(key: string): boolean;
  get(key: string): Uint8Array | null;
  put(entries: readonly { key: string; bytes: Uint8Array }[]): void;
  /** Delete every vector whose key is not in `live`; returns how many were removed. */
  removeOrphans(live: ReadonlySet<string>): number;
  count(): number;
  readMeta(key: string): string | null;
  writeMeta(key: string, value: string): void;
  close(): void;
}

export class VectorStoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VectorStoreUnavailableError";
  }
}

const MetaRow = z.object({ value: z.string() });
const KeyRow = z.object({ key: z.string() });
const BlobRow = z.object({ v: z.instanceof(Uint8Array) });
const CountRow = z.object({ n: z.number() });

function formatMatches(db: Database, format: VectorFormat): boolean {
  const read = (key: string) => {
    const parsed = MetaRow.safeParse(db.query("SELECT value FROM meta WHERE key = ?").get(key));
    return parsed.success ? parsed.data.value : null;
  };
  return (
    read("schema_version") === STORE_SCHEMA_VERSION &&
    FORMAT_KEYS.every((k) => read(k) === String(format[k]))
  );
}

function wrap(db: Database, file: string, format: VectorFormat): VectorStore {
  const getStmt = db.query("SELECT v FROM vector WHERE key = ?");
  return {
    db,
    file,
    format,
    has: (key) => getStmt.get(key) !== null,
    get(key) {
      const parsed = BlobRow.safeParse(getStmt.get(key));
      return parsed.success ? parsed.data.v : null;
    },
    put(entries) {
      const insert = db.prepare("INSERT OR REPLACE INTO vector (key, v) VALUES (?, ?)");
      db.transaction(() => {
        for (const e of entries) insert.run(e.key, e.bytes);
      });
    },
    removeOrphans(live) {
      const keys = db.query("SELECT key FROM vector").all();
      const stale = keys
        .map((r) => KeyRow.safeParse(r))
        .flatMap((r) => (r.success && !live.has(r.data.key) ? [r.data.key] : []));
      const del = db.prepare("DELETE FROM vector WHERE key = ?");
      db.transaction(() => {
        for (const k of stale) del.run(k);
      });
      return stale.length;
    },
    count() {
      const parsed = CountRow.safeParse(db.query("SELECT count(*) AS n FROM vector").get());
      return parsed.success ? parsed.data.n : 0;
    },
    readMeta(key) {
      const parsed = MetaRow.safeParse(db.query("SELECT value FROM meta WHERE key = ?").get(key));
      return parsed.success ? parsed.data.value : null;
    },
    writeMeta(key, value) {
      db.run(
        "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
      );
    },
    close: () => db.close(),
  };
}

/** Writable store; a corrupt file or one of another format is recreated empty. */
export function openWritableVectorStore(
  sqlite: SqliteOpener,
  file: string,
  format: VectorFormat,
): VectorStore {
  mkdirSync(path.dirname(file), { recursive: true });
  let db: Database;
  try {
    db = openDatabase(sqlite, file, { readonly: false });
    const check = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
    if (check?.quick_check !== "ok") throw new Error("quick_check failed");
  } catch {
    // Corrupt beyond opening: start over. The store is derived and rebuildable.
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
    db = openDatabase(sqlite, file, { readonly: false });
  }
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 15000;");
  db.exec(SCHEMA_SQL);
  if (!formatMatches(db, format)) {
    db.transaction(() => {
      db.exec("DELETE FROM vector; DELETE FROM meta;");
      const put = db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)");
      put.run("schema_version", STORE_SCHEMA_VERSION);
      for (const k of FORMAT_KEYS) put.run(k, String(format[k]));
    });
  }
  return wrap(db, file, format);
}

/**
 * Read-only store for serving. Throws `VectorStoreUnavailableError` for a missing, corrupt or
 * mismatched file; callers then serve lexical results only.
 */
export function openReadonlyVectorStore(
  sqlite: SqliteOpener,
  file: string,
  format: VectorFormat,
): VectorStore {
  let db: Database;
  try {
    db = openDatabase(sqlite, file, { readonly: true });
  } catch {
    throw new VectorStoreUnavailableError("vector store missing or unreadable");
  }
  try {
    db.exec("PRAGMA busy_timeout = 15000;");
    const check = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
    if (check?.quick_check !== "ok") throw new Error("quick_check failed");
    if (!formatMatches(db, format)) throw new Error("format mismatch");
  } catch (err) {
    db.close();
    throw new VectorStoreUnavailableError(
      `vector store failed verification: ${err instanceof Error ? err.message : "unknown"}`,
    );
  }
  return wrap(db, file, format);
}

/** Self-contained copy (no WAL) for a read-only image, like `exportIndex`. */
export function exportVectorStore(store: VectorStore, outFile: string): void {
  store.db.exec("PRAGMA journal_mode = DELETE;");
  store.db.run("VACUUM INTO ?", [outFile]);
}
