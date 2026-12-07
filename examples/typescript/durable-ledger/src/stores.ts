// Opening the two durable adapters. Both keep the same records under the same contract.
// #region stores

import path from "node:path";
import { DatabaseSync } from "node:sqlite"; // Bun runs node:sqlite too; bun:sqlite also works
import { createFileLedger } from "@comforge/ledger/file";
import {
  createSQLiteLedger,
  ledgerTableStatements,
  statementDriver,
} from "@comforge/ledger/sqlite";
import { type Delivery, validateDelivery } from "./deliveries.ts";

/** Files: one immutable, fsync'ed file per version under `<directory>/<namespace>/`. */
export function openFileLedger(directory: string) {
  return createFileLedger<Delivery>({
    directory,
    namespace: "invoices",
    validate: validateDelivery,
  });
}

/** SQLite: one row per operation in a table you migrate; the connection is yours. */
export function openSQLiteLedger(file: string) {
  const db = new DatabaseSync(file);
  for (const sql of ledgerTableStatements({ columns: { state: "TEXT" } })) db.prepare(sql).run();
  const ledger = createSQLiteLedger<Delivery>({
    driver: statementDriver(db),
    namespace: "acme/invoices",
    validate: validateDelivery,
    columns: (r) => ({ state: r.state }), // a queryable column kept in step with each version
  });
  return { ledger, close: () => db.close() };
}
// #endregion stores

export const storePaths = (root: string) => ({
  files: path.join(root, "ledger"),
  sqlite: path.join(root, "ledger.sqlite"),
});
