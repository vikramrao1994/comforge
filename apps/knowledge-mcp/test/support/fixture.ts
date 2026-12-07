/**
 * The snapshot under test: built once per test process from the repository's HEAD with the real
 * builder (scripts/snapshot.ts), and a SqlStorage stand-in over bun:sqlite with the same exec
 * contract the Durable Object's `ctx.storage.sql` has.
 */
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BuildResult, buildSnapshot } from "../../scripts/snapshot.ts";
import type { SqlStorageLike } from "../../src/doSqlite.ts";

export const REPO = path.join(import.meta.dirname, "..", "..", "..", "..");

let built: Promise<BuildResult & { bundleFile: string }> | null = null;

/** The snapshot of HEAD, and the SQLite bundle the builder produced beside it. */
export function headSnapshot(): Promise<BuildResult & { bundleFile: string }> {
  if (!built) {
    const work = mkdtempSync(path.join(tmpdir(), "knowledge-mcp-test-"));
    built = buildSnapshot({ repo: REPO, revision: "HEAD", workDir: work }).then((r) => ({
      ...r,
      bundleFile: path.join(work, "bundle.sqlite"),
    }));
  }
  return built;
}

/** Like Durable Object SQLite: at most 100 bound parameters per statement. */
export function fakeSql(db = new Database(":memory:")): SqlStorageLike & { db: Database } {
  return {
    db,
    exec(query: string, ...bindings: unknown[]) {
      if (bindings.length > 100) throw new Error("too many SQL variables: SQLITE_ERROR");
      const statement = db.prepare(query);
      const rows = statement.all(...(bindings as never[])) as Record<string, unknown>[];
      return { toArray: () => rows, rowsWritten: 0 };
    },
  };
}
