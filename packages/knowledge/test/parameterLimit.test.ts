import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledgeBundle, openKnowledgeBundle } from "../src/bundle.ts";
import type { SqliteOpener } from "../src/sqlite.ts";
import { MAX_IN_LIST } from "../src/store/queries.ts";
import { cleanupStack, createDocsFixture, sqlite, TEST_POLICY } from "./fixtureRepo.ts";

// Some SQLite builds bind at most 100 parameters per statement (Cloudflare Durable Objects). Every
// read must stay within that, whatever the corpus size: IN lists are read in chunks.

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

/** The runtime's SQLite, refusing any statement that binds more than `max` values. */
function limited(open: SqliteOpener, max: number): SqliteOpener {
  return (file, options) => {
    const connection = open(file, options);
    return {
      exec: (sql) => connection.exec(sql),
      close: () => connection.close(),
      prepare(sql) {
        const statement = connection.prepare(sql);
        const check = (params: unknown[]) => {
          if (params.length > max) throw new Error("too many SQL variables");
        };
        return {
          get: (...p: unknown[]) => {
            check(p);
            return statement.get(...p);
          },
          all: (...p: unknown[]) => {
            check(p);
            return statement.all(...p);
          },
          run: (...p: unknown[]) => {
            check(p);
            return statement.run(...p);
          },
        };
      },
    };
  };
}

describe("parameter limit", () => {
  test("a search with more than 100 candidate sections and documents binds at most 100 values", () => {
    expect(MAX_IN_LIST).toBeLessThanOrEqual(100);
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    for (let i = 0; i < 150; i += 1)
      fixture.write(
        `docs/widget-${String(i).padStart(3, "0")}.md`,
        `# Widget ${i}\n\nThe widget gauge reads ${i}.\n\n## Widget detail\n\nMore widget text ${i}.\n`,
      );
    fixture.commitAll("many widgets");
    const work = mkdtempSync(join(tmpdir(), "knowledge-limit-"));
    cleanups.defer(() => rmSync(work, { recursive: true, force: true }));
    const file = join(work, "bundle.sqlite");
    const policy = { ...TEST_POLICY, bundle: { ...TEST_POLICY.bundle, prefixes: ["docs/"] } };
    buildKnowledgeBundle({
      root: fixture.root,
      repository: "acme/widgets",
      revision: "HEAD",
      policy,
      sqlite,
      outFile: file,
    });
    const open = (opener: SqliteOpener) =>
      openKnowledgeBundle({ file, sqlite: opener, policy, expect: { repository: "acme/widgets" } });
    const unlimited = open(sqlite);
    const bounded = open(limited(sqlite, 100));
    cleanups.defer(() => {
      unlimited.close();
      bounded.close();
    });
    expect(bounded.health).toBe("healthy");
    for (const input of [
      { query: "widget", limit: 20, sectionsPerDocument: 3 },
      { query: "widget gauge detail", limit: 20 },
      { query: "", pathPrefix: "docs/", limit: 20 },
    ]) {
      const a = bounded.search(input);
      const b = unlimited.search(input);
      expect({ ...a, freshness: null }).toEqual({ ...b, freshness: null });
      expect(a.results.length).toBe(20);
    }
    expect(bounded.get({ path: "docs/widget-149.md", mode: "full" }).status).toBe("ok");
  });
});
