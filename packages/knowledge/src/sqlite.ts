/**
 * The SQLite surface the knowledge index needs, over a connection the caller opens.
 *
 * The package imports no SQLite module. A host passes an opener for its runtime's built-in
 * driver (`node:sqlite` or `bun:sqlite`, both tested; `@comforge/knowledge/runtime` supplies
 * one), and everything else goes through `KnowledgeDatabase`, which smooths over the two
 * differences that matter: `get` returns `null` for no row, and booleans and `undefined`
 * are bound as integers and NULL.
 */

/** A prepared statement of either built-in driver. */
export interface SqliteStatement {
  // biome-ignore lint/suspicious/noExplicitAny: each driver types its own parameters
  get(...params: any[]): unknown;
  // biome-ignore lint/suspicious/noExplicitAny: each driver types its own parameters
  all(...params: any[]): unknown[];
  // biome-ignore lint/suspicious/noExplicitAny: each driver types its own parameters
  run(...params: any[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

/** The connection calls used: the common subset of `node:sqlite` and `bun:sqlite`. */
export interface SqliteConnection {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): unknown;
  close(): unknown;
}

/** Opens a database file. `readonly` must refuse writes and must not create the file. */
export type SqliteOpener = (file: string, options: { readonly: boolean }) => SqliteConnection;

export type SqliteValue = string | number | bigint | boolean | null | undefined | Uint8Array;

export type KnowledgeErrorCode =
  | "fts5-unavailable"
  | "sqlite-too-old"
  | "driver-unsupported"
  | "index-busy"
  | "index-stale"
  | "index-unavailable"
  | "bundle-rejected";

/** A refusal with a stable code; the message never carries document text. */
export class KnowledgeError extends Error {
  readonly code: KnowledgeErrorCode;
  constructor(code: KnowledgeErrorCode, message: string) {
    super(message);
    this.name = "KnowledgeError";
    this.code = code;
  }
}

const STATEMENT_CACHE_MAX = 256;

function bindable(value: SqliteValue): string | number | bigint | null | Uint8Array {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

export interface BoundStatement {
  get(...params: SqliteValue[]): unknown | null;
  all(...params: SqliteValue[]): unknown[];
  run(...params: SqliteValue[]): { changes: number; lastInsertRowid: number };
}

function isBusy(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /database is locked|SQLITE_BUSY/i.test(message);
}

/** One connection, with cached statements and nested-safe write transactions. */
export class KnowledgeDatabase {
  readonly #connection: SqliteConnection;
  readonly #statements = new Map<string, BoundStatement>();
  #depth = 0;

  constructor(connection: SqliteConnection) {
    this.#connection = connection;
  }

  query(sql: string): BoundStatement {
    const cached = this.#statements.get(sql);
    if (cached) return cached;
    const statement = this.#connection.prepare(sql);
    const bound: BoundStatement = {
      get: (...params) => statement.get(...params.map(bindable)) ?? null,
      all: (...params) => statement.all(...params.map(bindable)),
      run: (...params) => {
        const result = statement.run(...params.map(bindable));
        return {
          changes: Number(result.changes),
          lastInsertRowid: Number(result.lastInsertRowid),
        };
      },
    };
    if (this.#statements.size >= STATEMENT_CACHE_MAX) this.#statements.clear();
    this.#statements.set(sql, bound);
    return bound;
  }

  prepare(sql: string): BoundStatement {
    return this.query(sql);
  }

  run(
    sql: string,
    params: readonly SqliteValue[] = [],
  ): { changes: number; lastInsertRowid: number } {
    return this.query(sql).run(...params);
  }

  exec(sql: string): void {
    this.#connection.exec(sql);
  }

  /**
   * Runs `fn` in a write transaction taken up front (`BEGIN IMMEDIATE`), so a second writer
   * fails at the start with `index-busy` instead of midway. Nested calls use savepoints.
   */
  transaction<T>(fn: () => T): T {
    const nested = this.#depth > 0;
    const name = `knowledge_${this.#depth}`;
    try {
      this.#connection.exec(nested ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
    } catch (error) {
      if (isBusy(error))
        throw new KnowledgeError("index-busy", "another process is writing the knowledge index");
      throw error;
    }
    this.#depth += 1;
    try {
      const result = fn();
      this.#connection.exec(nested ? `RELEASE ${name}` : "COMMIT");
      return result;
    } catch (error) {
      try {
        this.#connection.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
      } catch {
        // the engine already rolled the transaction back
      }
      throw error;
    } finally {
      this.#depth -= 1;
    }
  }

  close(): void {
    this.#statements.clear();
    this.#connection.close();
  }
}

/** Earliest SQLite with everything used here (`VACUUM INTO`, FTS5 external content). */
const MIN_SQLITE = [3, 27, 0] as const;

/**
 * Proves the driver can hold an index, or throws a named refusal: nothing degrades to a
 * partial index on a runtime whose SQLite lacks a capability.
 */
export function assertSqliteCapabilities(db: KnowledgeDatabase): { sqliteVersion: string } {
  let version: string;
  try {
    version = String((db.query("SELECT sqlite_version() AS v").get() as { v: string }).v);
  } catch {
    throw new KnowledgeError("driver-unsupported", "the SQLite driver could not run a query");
  }
  const parts = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < MIN_SQLITE.length; i += 1) {
    const have = parts[i] ?? 0;
    const need = MIN_SQLITE[i] ?? 0;
    if (have > need) break;
    if (have < need)
      throw new KnowledgeError(
        "sqlite-too-old",
        `SQLite ${version} is older than the required ${MIN_SQLITE.join(".")}`,
      );
  }
  try {
    db.exec(
      "CREATE VIRTUAL TABLE temp.knowledge_probe USING fts5(body, tokenize = \"porter unicode61 remove_diacritics 2 tokenchars '_'\"); DROP TABLE temp.knowledge_probe;",
    );
  } catch {
    throw new KnowledgeError(
      "fts5-unavailable",
      `this runtime's SQLite ${version} has no FTS5 with the porter and unicode61 tokenizers`,
    );
  }
  return { sqliteVersion: version };
}

/** Wraps an opener so every connection it returns is a `KnowledgeDatabase`. */
export function openDatabase(
  open: SqliteOpener,
  file: string,
  options: { readonly: boolean },
): KnowledgeDatabase {
  let connection: SqliteConnection;
  try {
    connection = open(file, options);
  } catch (error) {
    if (isBusy(error))
      throw new KnowledgeError("index-busy", "another process holds the knowledge index");
    throw error;
  }
  return new KnowledgeDatabase(connection);
}
