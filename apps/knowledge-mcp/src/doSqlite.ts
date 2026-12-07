/**
 * The published `@comforge/knowledge/sqlite` opener contract over a Durable Object's own SQLite
 * database (`ctx.storage.sql`), the only SQLite with FTS5 that Cloudflare Workers provide.
 *
 * Why this and not WebAssembly SQLite: the official build generates WebAssembly at runtime when
 * it installs callbacks, which Workers forbid ("Wasm code generation disallowed by embedder";
 * docs/decisions/0009-remote-knowledge-on-workers.md). `sql.js` has no FTS5.
 *
 * Read-only for the knowledge package: the connection this returns accepts only the statements
 * the published read path issues (SELECT, WITH, `PRAGMA quick_check`), checked before anything
 * reaches SQLite, so a write through it is refused even though the Durable Object's storage is
 * writable to the import step in snapshotStore.ts. A writable open is refused outright.
 */
import type { SqliteConnection, SqliteOpener, SqliteStatement } from "@comforge/knowledge/sqlite";

/** The `SqlStorage` calls used, typed locally so this file also runs under Bun's tests. */
export interface SqlCursor {
  toArray(): Record<string, unknown>[];
  readonly rowsWritten: number;
}
export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlCursor;
}

export class ReadOnlyStatementError extends Error {
  constructor() {
    super("this knowledge connection is read-only");
    this.name = "ReadOnlyStatementError";
  }
}

const READ = /^\s*(?:SELECT|WITH)\b/i;
const QUICK_CHECK = /^\s*PRAGMA\s+quick_check\s*;?\s*$/i;

/**
 * Whether one statement may run on the read connection. A statement containing a `;` that is not
 * a trailing terminator is refused, so a read cannot smuggle a second statement.
 */
export function isReadStatement(sql: string): boolean {
  const body = sql.trim().replace(/;\s*$/, "");
  if (body.includes(";")) return false;
  return READ.test(body) || QUICK_CHECK.test(body);
}

function bindable(value: unknown): unknown {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
      throw new RangeError("integer parameter out of range");
    return Number(value);
  }
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/**
 * Durable Object SQLite binds at most 100 parameters per statement (SQLITE_MAX_VARIABLE_NUMBER;
 * developers.cloudflare.com/durable-objects/platform/limits). The published read path stays within
 * it since `@comforge/knowledge` 0.1.2 (IN lists are chunked); a statement above it is refused
 * here by name, before SQLite, and never rewritten.
 */
export const MAX_BOUND_PARAMETERS = 100;

export class TooManyParametersError extends Error {
  constructor(count: number) {
    super(`${count} bound parameters; Durable Object SQLite allows ${MAX_BOUND_PARAMETERS}`);
    this.name = "TooManyParametersError";
  }
}

/** A read connection over `sql`. */
export function readConnection(sql: SqlStorageLike): SqliteConnection {
  const prepare = (statement: string): SqliteStatement => {
    if (!isReadStatement(statement)) throw new ReadOnlyStatementError();
    const rows = (params: unknown[]) => {
      if (params.length > MAX_BOUND_PARAMETERS) throw new TooManyParametersError(params.length);
      return sql.exec(statement, ...params.map(bindable)).toArray();
    };
    return {
      get: (...params: unknown[]) => rows(params)[0],
      all: (...params: unknown[]) => rows(params),
      run: () => {
        throw new ReadOnlyStatementError();
      },
    };
  };
  return {
    prepare,
    exec: (statement: string) => {
      if (!isReadStatement(statement)) throw new ReadOnlyStatementError();
      return sql.exec(statement).toArray();
    },
    // The Durable Object owns the database; closing a knowledge handle closes nothing.
    close: () => {},
  };
}

/**
 * An opener that answers exactly one virtual file name with a read connection over `sql`, and
 * refuses every other name and every writable open.
 */
export function durableObjectOpener(file: string, sql: SqlStorageLike): SqliteOpener {
  return (name, options) => {
    if (!options.readonly) throw new ReadOnlyStatementError();
    if (name !== file) throw new Error("unable to open database: unknown file");
    return readConnection(sql);
  };
}
