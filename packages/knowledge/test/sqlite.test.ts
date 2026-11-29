import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertSqliteCapabilities,
  KnowledgeDatabase,
  KnowledgeError,
  openDatabase,
  type SqliteConnection,
} from "../src/sqlite.ts";
import { cleanupStack, sqlite } from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-sqlite-"));
  cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "test.sqlite");
}

function open(file: string): KnowledgeDatabase {
  const db = openDatabase(sqlite, file, { readonly: false });
  cleanups.defer(() => db.close());
  return db;
}

function table(db: KnowledgeDatabase): void {
  db.exec("CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT, flag INTEGER)");
}

const count = (db: KnowledgeDatabase) =>
  (db.query("SELECT COUNT(*) AS n FROM item").get() as { n: number }).n;

describe("KnowledgeDatabase statements", () => {
  test("get returns null, not undefined, when there is no row", () => {
    const db = open(tempFile());
    table(db);
    expect(db.query("SELECT * FROM item WHERE id = ?").get(1)).toBeNull();
    db.run("INSERT INTO item (id, name) VALUES (1, 'a')");
    expect(db.query("SELECT name FROM item WHERE id = ?").get(1)).toEqual({ name: "a" });
  });

  test("booleans bind as integers and undefined binds as NULL", () => {
    const db = open(tempFile());
    table(db);
    db.run("INSERT INTO item (id, name, flag) VALUES (?, ?, ?)", [1, "yes", true]);
    db.run("INSERT INTO item (id, name, flag) VALUES (?, ?, ?)", [2, "no", false]);
    db.run("INSERT INTO item (id, name, flag) VALUES (?, ?, ?)", [3, undefined, undefined]);
    const rows = db.query("SELECT id, name, flag FROM item ORDER BY id").all();
    expect(rows).toEqual([
      { id: 1, name: "yes", flag: 1 },
      { id: 2, name: "no", flag: 0 },
      { id: 3, name: null, flag: null },
    ]);
  });

  test("run reports plain numbers for changes and the row id", () => {
    const db = open(tempFile());
    table(db);
    const inserted = db.run("INSERT INTO item (name) VALUES ('a'), ('b')");
    expect(inserted.changes).toBe(2);
    expect(typeof inserted.lastInsertRowid).toBe("number");
    expect(db.run("DELETE FROM item").changes).toBe(2);
  });

  test("a prepared statement is cached per SQL text", () => {
    const db = open(tempFile());
    table(db);
    expect(db.query("SELECT 1 AS one")).toBe(db.query("SELECT 1 AS one"));
    expect(db.prepare("SELECT 1 AS one")).toBe(db.query("SELECT 1 AS one"));
  });
});

describe("KnowledgeDatabase transactions", () => {
  test("a transaction commits its result", () => {
    const db = open(tempFile());
    table(db);
    const result = db.transaction(() => {
      db.run("INSERT INTO item (name) VALUES ('a')");
      return "done";
    });
    expect(result).toBe("done");
    expect(count(db)).toBe(1);
  });

  test("an inner failure rolls back only the inner savepoint when the outer catches it", () => {
    const db = open(tempFile());
    table(db);
    db.transaction(() => {
      db.run("INSERT INTO item (name) VALUES ('outer-before')");
      expect(() =>
        db.transaction(() => {
          db.run("INSERT INTO item (name) VALUES ('inner')");
          throw new Error("inner failed");
        }),
      ).toThrow("inner failed");
      db.run("INSERT INTO item (name) VALUES ('outer-after')");
    });
    const names = (db.query("SELECT name FROM item ORDER BY id").all() as { name: string }[]).map(
      (row) => row.name,
    );
    expect(names).toEqual(["outer-before", "outer-after"]);
  });

  test("an outer failure rolls back everything, including committed inner savepoints", () => {
    const db = open(tempFile());
    table(db);
    expect(() =>
      db.transaction(() => {
        db.run("INSERT INTO item (name) VALUES ('outer')");
        db.transaction(() => db.run("INSERT INTO item (name) VALUES ('inner')"));
        throw new Error("outer failed");
      }),
    ).toThrow("outer failed");
    expect(count(db)).toBe(0);
  });

  test("an inner failure that propagates rolls back the whole transaction", () => {
    const db = open(tempFile());
    table(db);
    expect(() =>
      db.transaction(() => {
        db.run("INSERT INTO item (name) VALUES ('outer')");
        db.transaction(() => {
          db.run("INSERT INTO item (name) VALUES ('inner')");
          throw new Error("inner failed");
        });
      }),
    ).toThrow("inner failed");
    expect(count(db)).toBe(0);
  });

  test("the database is usable after a failed transaction, and depth is restored", () => {
    const db = open(tempFile());
    table(db);
    expect(() =>
      db.transaction(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    db.transaction(() => db.run("INSERT INTO item (name) VALUES ('after')"));
    expect(count(db)).toBe(1);
  });

  test("a second writer during an open write transaction gets index-busy", () => {
    const file = tempFile();
    const first = open(file);
    table(first);
    const second = open(file);
    first.exec("PRAGMA busy_timeout = 50");
    second.exec("PRAGMA busy_timeout = 50");

    first.transaction(() => {
      first.run("INSERT INTO item (name) VALUES ('held')");
      const attempt = () =>
        second.transaction(() => second.run("INSERT INTO item (name) VALUES ('x')"));
      expect(attempt).toThrow(KnowledgeError);
      try {
        attempt();
      } catch (error) {
        expect((error as KnowledgeError).code).toBe("index-busy");
      }
    });

    // Once the first writer is done the second one proceeds.
    second.transaction(() => second.run("INSERT INTO item (name) VALUES ('after')"));
    expect(count(first)).toBe(2);
  });

  test("a reader is not blocked by an open write transaction in WAL mode", () => {
    const file = tempFile();
    const writer = open(file);
    writer.exec("PRAGMA journal_mode = WAL");
    table(writer);
    writer.run("INSERT INTO item (name) VALUES ('seen')");
    const reader = open(file);
    reader.exec("PRAGMA busy_timeout = 50");

    writer.transaction(() => {
      writer.run("INSERT INTO item (name) VALUES ('uncommitted')");
      expect(count(reader)).toBe(1);
    });
    expect(count(reader)).toBe(2);
  });
});

describe("assertSqliteCapabilities", () => {
  test("passes on this runtime and reports a version", () => {
    const db = open(tempFile());
    const { sqliteVersion } = assertSqliteCapabilities(db);
    expect(sqliteVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(db.query("SELECT sqlite_version() AS v").get()).toEqual({ v: sqliteVersion });
  });

  test("leaves no probe table behind", () => {
    const db = open(tempFile());
    assertSqliteCapabilities(db);
    expect(
      db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE 'knowledge_probe%'").all(),
    ).toEqual([]);
  });

  /** A connection that answers the version query and fails FTS5 creation on demand. */
  function stub(version: string | Error, fts5: boolean): KnowledgeDatabase {
    const connection: SqliteConnection = {
      prepare: () => ({
        get: () => {
          if (version instanceof Error) throw version;
          return { v: version };
        },
        all: () => [],
        run: () => ({ changes: 0, lastInsertRowid: 0 }),
      }),
      exec: () => {
        if (!fts5) throw new Error("no such module: fts5");
      },
      close: () => undefined,
    };
    return new KnowledgeDatabase(connection);
  }

  test("refuses a SQLite older than the required version with sqlite-too-old", () => {
    for (const version of ["3.26.9", "3.8.0", "2.9.9"])
      expect(() => assertSqliteCapabilities(stub(version, true))).toThrow(
        expect.objectContaining({ code: "sqlite-too-old" }),
      );
    expect(assertSqliteCapabilities(stub("3.27.0", true)).sqliteVersion).toBe("3.27.0");
    expect(assertSqliteCapabilities(stub("4.0.0", true)).sqliteVersion).toBe("4.0.0");
  });

  test("refuses a SQLite without FTS5 with fts5-unavailable", () => {
    expect(() => assertSqliteCapabilities(stub("3.45.0", false))).toThrow(
      expect.objectContaining({ code: "fts5-unavailable" }),
    );
  });

  test("refuses a driver that cannot run a query with driver-unsupported", () => {
    expect(() => assertSqliteCapabilities(stub(new Error("not a database"), true))).toThrow(
      expect.objectContaining({ code: "driver-unsupported" }),
    );
  });
});

describe("openDatabase", () => {
  test("a read-only open does not create a missing file and refuses writes", () => {
    const file = tempFile();
    expect(() => openDatabase(sqlite, file, { readonly: true }).query("SELECT 1").get()).toThrow();
    open(file).exec("CREATE TABLE t (x INTEGER)");
    const reader = openDatabase(sqlite, file, { readonly: true });
    cleanups.defer(() => reader.close());
    expect(() => reader.run("INSERT INTO t (x) VALUES (1)")).toThrow();
  });

  test("a locked file at open time is reported as index-busy", () => {
    const opener = () => {
      throw new Error("database is locked");
    };
    expect(() => openDatabase(opener, "x.sqlite", { readonly: false })).toThrow(
      expect.objectContaining({ code: "index-busy" }),
    );
    const other = () => {
      throw new Error("unable to open database file");
    };
    expect(() => openDatabase(other, "x.sqlite", { readonly: false })).toThrow(
      "unable to open database file",
    );
  });
});
