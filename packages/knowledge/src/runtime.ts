/**
 * An opener for the running runtime's built-in SQLite: `bun:sqlite` under Bun, `node:sqlite`
 * under Node. Kept out of the main entry so importing the package never loads a driver, and
 * resolved through a variable so no bundler tries to follow either specifier.
 */
import type { SqliteConnection, SqliteOpener } from "./sqlite.ts";
import { KnowledgeError } from "./sqlite.ts";

type Constructor = new (file: string, options: Record<string, unknown>) => SqliteConnection;

export async function runtimeSqlite(): Promise<SqliteOpener> {
  const bun = typeof (process.versions as Record<string, string | undefined>).bun === "string";
  const specifier = bun ? "bun:sqlite" : "node:sqlite";
  let module: Record<string, unknown>;
  try {
    module = (await import(specifier)) as Record<string, unknown>;
  } catch {
    throw new KnowledgeError(
      "driver-unsupported",
      `${specifier} is not available in this runtime (Node >= 22.13 or Bun >= 1.4 is required)`,
    );
  }
  const Database = (bun ? module.Database : module.DatabaseSync) as Constructor | undefined;
  if (typeof Database !== "function")
    throw new KnowledgeError("driver-unsupported", `${specifier} exports no database class`);
  return (file, options) =>
    bun
      ? new Database(
          file,
          options.readonly ? { readonly: true } : { create: true, readwrite: true },
        )
      : new Database(file, { readOnly: options.readonly });
}
