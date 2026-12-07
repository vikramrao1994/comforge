/**
 * A `SqliteOpener` (the published `@comforge/knowledge/sqlite` contract) over the official
 * SQLite WebAssembly build, for runtimes without `node:sqlite` or `bun:sqlite` (Cloudflare
 * Workers). The knowledge package's ranking, verification and schemas are used unchanged: this
 * file only adapts the connection.
 *
 * Read-only by construction: a database is the deserialized bytes of a verified bundle, opened
 * with SQLITE_DESERIALIZE_READONLY, so any write fails inside SQLite (SQLITE_READONLY), and
 * `query_only` is set as a second refusal. Asking for a writable connection is refused before
 * anything opens. Nothing touches a file system: bytes come from `register`.
 */
import type { SqliteConnection, SqliteOpener, SqliteStatement } from "@comforge/knowledge/sqlite";

// The parts of @sqlite.org/sqlite-wasm used here, typed locally (its own types are loose).
interface Stmt {
  bind(values: unknown[]): Stmt;
  step(): boolean;
  get(target: Record<string, unknown>): Record<string, unknown>;
  reset(clearBindings?: boolean): Stmt;
  finalize(): void;
  readonly columnCount: number;
}
interface OoDb {
  readonly pointer: number;
  prepare(sql: string): Stmt;
  exec(sql: string): unknown;
  changes(): number;
  close(): void;
}
export interface Sqlite3 {
  oo1: { DB: new (name?: string, flags?: string) => OoDb };
  capi: {
    sqlite3_deserialize(
      db: number,
      schema: string,
      data: number,
      size: number,
      bufferSize: number,
      flags: number,
    ): number;
    sqlite3_last_insert_rowid(db: number): number | bigint;
    sqlite3_libversion(): string;
    SQLITE_DESERIALIZE_FREEONCLOSE: number;
    SQLITE_DESERIALIZE_READONLY: number;
  };
  wasm: { allocFromTypedArray(bytes: Uint8Array): number; dealloc(pointer: number): void };
}

export class WasmOpenerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WasmOpenerError";
  }
}

function toValue(value: unknown): unknown {
  // The knowledge package binds strings, numbers, bigints, null and bytes only.
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
      throw new WasmOpenerError("integer parameter out of range");
    return Number(value);
  }
  return value;
}

function connectionOver(sqlite3: Sqlite3, db: OoDb): SqliteConnection {
  const statements: Stmt[] = [];
  const prepare = (sql: string): SqliteStatement => {
    const stmt = db.prepare(sql);
    statements.push(stmt);
    const rows = (params: unknown[], limit: number): Record<string, unknown>[] => {
      stmt.reset(true);
      if (params.length > 0) stmt.bind(params.map(toValue));
      const out: Record<string, unknown>[] = [];
      try {
        while (out.length < limit && stmt.step()) out.push(stmt.get({}));
      } finally {
        stmt.reset(true);
      }
      return out;
    };
    return {
      get: (...params: unknown[]) => rows(params, 1)[0],
      all: (...params: unknown[]) => rows(params, Number.POSITIVE_INFINITY),
      run: (...params: unknown[]) => {
        stmt.reset(true);
        if (params.length > 0) stmt.bind(params.map(toValue));
        try {
          while (stmt.step()) {
            // drain
          }
        } finally {
          stmt.reset(true);
        }
        return {
          changes: db.changes(),
          lastInsertRowid: sqlite3.capi.sqlite3_last_insert_rowid(db.pointer),
        };
      },
    };
  };
  return {
    prepare,
    exec: (sql: string) => db.exec(sql),
    close: () => {
      for (const s of statements.splice(0)) {
        try {
          s.finalize();
        } catch {
          // already finalized
        }
      }
      db.close();
    },
  };
}

export interface WasmOpener {
  opener: SqliteOpener;
  /** Make `bytes` openable under `name`. The bytes are copied into WebAssembly memory per open. */
  register(name: string, bytes: Uint8Array): void;
  unregister(name: string): void;
  version: string;
}

/** Build an opener over an initialized sqlite3 module. */
export function createWasmOpener(sqlite3: Sqlite3): WasmOpener {
  const files = new Map<string, Uint8Array>();
  const opener: SqliteOpener = (file, options) => {
    if (!options.readonly)
      throw new WasmOpenerError("this host opens knowledge bundles read-only only");
    const bytes = files.get(file);
    if (!bytes) throw new WasmOpenerError("unable to open database: not registered");
    const db = new sqlite3.oo1.DB(":memory:", "c");
    const pointer = sqlite3.wasm.allocFromTypedArray(bytes);
    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer,
      "main",
      pointer,
      bytes.byteLength,
      bytes.byteLength,
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_READONLY,
    );
    if (rc !== 0) {
      db.close();
      throw new WasmOpenerError(`unable to open database: deserialize failed (${rc})`);
    }
    db.exec("PRAGMA query_only = ON;");
    return connectionOver(sqlite3, db);
  };
  return {
    opener,
    register: (name, bytes) => {
      files.set(name, bytes);
    },
    unregister: (name) => {
      files.delete(name);
    },
    version: sqlite3.capi.sqlite3_libversion(),
  };
}
