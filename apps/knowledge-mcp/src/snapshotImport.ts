/**
 * Replays a verified snapshot into an empty SQLite database: the bundle's own DDL in creation
 * order (its triggers rebuild both FTS5 indexes from the rows), then every row in rowid order.
 * The caller runs this inside one transaction. Table and column names come from the verified
 * snapshot, and are checked against a closed set anyway, so no name from elsewhere reaches SQL.
 */
import type { SqlStorageLike } from "./doSqlite.ts";
import type { Snapshot } from "./snapshotFormat.ts";

export const IMPORT_TABLES = ["meta", "document", "section", "index_run"] as const;
const IDENT = /^[a-z_][a-z0-9_]{0,63}$/;

export function importSnapshot(sql: SqlStorageLike, snapshot: Snapshot): number {
  for (const ddl of snapshot.ddl) {
    if (!/^CREATE (?:TABLE|VIRTUAL TABLE|INDEX|UNIQUE INDEX|TRIGGER) /.test(ddl))
      throw new Error("ddl-unexpected");
    sql.exec(ddl);
  }
  let rows = 0;
  for (const table of snapshot.tables) {
    if (!(IMPORT_TABLES as readonly string[]).includes(table.name))
      throw new Error("table-unexpected");
    if (!table.columns.every((c) => IDENT.test(c))) throw new Error("column-unexpected");
    const insert = `INSERT INTO ${table.name} (${table.columns.map((c) => `"${c}"`).join(", ")}) VALUES (${table.columns.map(() => "?").join(", ")})`;
    for (const row of table.rows) {
      if (row.length !== table.columns.length) throw new Error("row-unexpected");
      sql.exec(insert, ...row);
      rows += 1;
    }
  }
  return rows;
}
