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
    get(...params: any[]): unknown;
    all(...params: any[]): unknown[];
    run(...params: any[]): {
        changes: number | bigint;
        lastInsertRowid: number | bigint;
    };
}
/** The connection calls used: the common subset of `node:sqlite` and `bun:sqlite`. */
export interface SqliteConnection {
    prepare(sql: string): SqliteStatement;
    exec(sql: string): unknown;
    close(): unknown;
}
/** Opens a database file. `readonly` must refuse writes and must not create the file. */
export type SqliteOpener = (file: string, options: {
    readonly: boolean;
}) => SqliteConnection;
export type SqliteValue = string | number | bigint | boolean | null | undefined | Uint8Array;
export type KnowledgeErrorCode = "fts5-unavailable" | "sqlite-too-old" | "driver-unsupported" | "index-busy" | "index-stale" | "index-unavailable" | "bundle-rejected";
/** A refusal with a stable code; the message never carries document text. */
export declare class KnowledgeError extends Error {
    readonly code: KnowledgeErrorCode;
    constructor(code: KnowledgeErrorCode, message: string);
}
export interface BoundStatement {
    get(...params: SqliteValue[]): unknown | null;
    all(...params: SqliteValue[]): unknown[];
    run(...params: SqliteValue[]): {
        changes: number;
        lastInsertRowid: number;
    };
}
/** One connection, with cached statements and nested-safe write transactions. */
export declare class KnowledgeDatabase {
    #private;
    constructor(connection: SqliteConnection);
    query(sql: string): BoundStatement;
    prepare(sql: string): BoundStatement;
    run(sql: string, params?: readonly SqliteValue[]): {
        changes: number;
        lastInsertRowid: number;
    };
    exec(sql: string): void;
    /**
     * Runs `fn` in a write transaction taken up front (`BEGIN IMMEDIATE`), so a second writer
     * fails at the start with `index-busy` instead of midway. Nested calls use savepoints.
     */
    transaction<T>(fn: () => T): T;
    close(): void;
}
/**
 * Proves the driver can hold an index, or throws a named refusal: nothing degrades to a
 * partial index on a runtime whose SQLite lacks a capability.
 */
export declare function assertSqliteCapabilities(db: KnowledgeDatabase): {
    sqliteVersion: string;
};
/** Wraps an opener so every connection it returns is a `KnowledgeDatabase`. */
export declare function openDatabase(open: SqliteOpener, file: string, options: {
    readonly: boolean;
}): KnowledgeDatabase;
