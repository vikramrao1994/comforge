/**
 * The published `@comforge/knowledge/sqlite` opener contract over a Durable Object's own SQLite
 * database (`ctx.storage.sql`), the only SQLite with FTS5 that Cloudflare Workers provide.
 *
 * Why this and not WebAssembly SQLite: the official build generates WebAssembly at runtime when
 * it installs callbacks, which Workers forbid ("Wasm code generation disallowed by embedder";
 * docs/decisions/0009-remote-knowledge-on-workers.md). `sql.js` has no FTS5.
 *
 * Durable Object SQLite binds at most 100 parameters per statement (SQLITE_MAX_VARIABLE_NUMBER;
 * https://developers.cloudflare.com/durable-objects/platform/limits/). The published queries bind
 * longer IN lists (up to 400 paths, and section id lists without a bound), so a broad search fails
 * with "too many SQL variables". Above the limit, `inlineParameters` writes the values into the
 * statement as SQL literals instead: the same statement text with the same values, so the same
 * rows and the same ranking. The upstream fix (chunked IN lists) is proposed in
 * packages/knowledge; this stays until a release with it is pinned here.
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

export const MAX_BOUND_PARAMETERS = 100;
/**
 * Bounds on the inlining fallback: the published read path asks for at most 400 paths and a
 * bounded set of section ids, so 2,000 values is far above any real read; and Durable Object SQL
 * refuses statements longer than 100 KB, so a longer one is refused here first, by name.
 */
export const MAX_INLINED_PARAMETERS = 2_000;
export const MAX_STATEMENT_BYTES = 100_000;

/** One value as an SQLite literal with the same type and value as binding it would give. */
export function sqlLiteral(value: unknown): string {
  const v = bindable(value);
  if (v === null) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new RangeError("non-finite parameter");
    // Integers stay integers; a REAL keeps a decimal point or exponent so its type is REAL too.
    if (Number.isInteger(v)) return Number.isSafeInteger(v) ? String(v) : v.toExponential();
    const text = String(v);
    return /[.eE]/.test(text) ? text : `${text}.0`;
  }
  if (typeof v === "string") {
    if (v.includes("\0")) throw new RangeError("NUL in a text parameter");
    return `'${v.replaceAll("'", "''")}'`;
  }
  if (v instanceof Uint8Array)
    return `X'${[...v].map((b) => b.toString(16).padStart(2, "0")).join("")}'`;
  throw new TypeError(`unsupported parameter type ${typeof v}`);
}

/**
 * Replaces each `?` placeholder outside string literals, quoted identifiers and comments with
 * the literal of its value, in order. The count must match exactly.
 */
export function inlineParameters(statement: string, params: readonly unknown[]): string {
  if (params.length > MAX_INLINED_PARAMETERS) throw new RangeError("too many parameters to inline");
  let out = "";
  let next = 0;
  let i = 0;
  const n = statement.length;
  while (i < n) {
    const c = statement[i] as string;
    const close = c === "'" ? "'" : c === '"' ? '"' : c === "`" ? "`" : c === "[" ? "]" : null;
    if (close) {
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new SyntaxError("unterminated quote");
        if (statement[j] === close) {
          if (close !== "]" && statement[j + 1] === close) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      out += statement.slice(i, j + 1);
      i = j + 1;
    } else if (c === "-" && statement[i + 1] === "-") {
      const end = statement.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out += statement.slice(i, stop);
      i = stop;
    } else if (c === "/" && statement[i + 1] === "*") {
      const end = statement.indexOf("*/", i + 2);
      if (end === -1) throw new SyntaxError("unterminated comment");
      out += statement.slice(i, end + 2);
      i = end + 2;
    } else if (c === "?") {
      if (/[0-9]/.test(statement[i + 1] ?? ""))
        throw new SyntaxError("numbered parameters are not supported");
      if (next >= params.length) throw new RangeError("more placeholders than parameters");
      out += sqlLiteral(params[next]);
      next += 1;
      i += 1;
    } else if (c === ":" || c === "@" || c === "$") {
      if (/[A-Za-z_]/.test(statement[i + 1] ?? ""))
        throw new SyntaxError("named parameters are not supported");
      out += c;
      i += 1;
    } else {
      out += c;
      i += 1;
    }
  }
  if (next !== params.length) throw new RangeError("fewer placeholders than parameters");
  if (new TextEncoder().encode(out).byteLength > MAX_STATEMENT_BYTES)
    throw new RangeError("inlined statement too long");
  return out;
}

/** A read connection over `sql`. */
export function readConnection(sql: SqlStorageLike): SqliteConnection {
  const prepare = (statement: string): SqliteStatement => {
    if (!isReadStatement(statement)) throw new ReadOnlyStatementError();
    const rows = (params: unknown[]) =>
      params.length > MAX_BOUND_PARAMETERS
        ? sql.exec(inlineParameters(statement, params)).toArray()
        : sql.exec(statement, ...params.map(bindable)).toArray();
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
