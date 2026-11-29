/**
 * An opener for the running runtime's built-in SQLite: `bun:sqlite` under Bun, `node:sqlite`
 * under Node. Kept out of the main entry so importing the package never loads a driver, and
 * resolved through a variable so no bundler tries to follow either specifier.
 */
import type { SqliteOpener } from "./sqlite.ts";
export declare function runtimeSqlite(): Promise<SqliteOpener>;
