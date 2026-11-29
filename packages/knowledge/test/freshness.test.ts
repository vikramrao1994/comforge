import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledgeBundle, type KnowledgeBundle, openKnowledgeBundle } from "../src/bundle.ts";
import { FRESHNESS_STATES } from "../src/contracts.ts";
import { createKnowledgeService, type KnowledgeService } from "../src/service.ts";
import { KnowledgeError } from "../src/sqlite.ts";
import {
  cleanupStack,
  createDocsFixture,
  type DocsFixture,
  sqlite,
  TEST_POLICY,
} from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

const REPOSITORY = "acme/widgets";

function openFixture(): DocsFixture {
  const fixture = createDocsFixture();
  cleanups.defer(() => fixture.cleanup());
  fixture.write("docs/work/a-report.md", "# A\n\nfreshzqword body\n");
  fixture.commitAll("initial");
  return fixture;
}

function openService(root: string, allowStale = false): KnowledgeService {
  const service = createKnowledgeService({
    startDir: root,
    sqlite,
    policy: TEST_POLICY,
    allowStale,
  });
  cleanups.defer(() => service.close());
  return service;
}

/** Makes git unavailable for one scan by moving the repository metadata aside. */
function withoutGit<T>(root: string, fn: () => T): T {
  renameSync(join(root, ".git"), join(root, ".git-hidden"));
  try {
    return fn();
  } finally {
    renameSync(join(root, ".git-hidden"), join(root, ".git"));
  }
}

function openBundle(fixture: DocsFixture): KnowledgeBundle {
  const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-fresh-"));
  cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "bundle.sqlite");
  buildKnowledgeBundle({
    root: fixture.root,
    repository: REPOSITORY,
    revision: "HEAD",
    policy: TEST_POLICY,
    sqlite,
    outFile: file,
  });
  const bundle = openKnowledgeBundle({
    file,
    sqlite,
    policy: TEST_POLICY,
    expect: { repository: REPOSITORY },
  });
  cleanups.defer(() => bundle.close());
  return bundle;
}

describe("a worktree index", () => {
  test("the first answer is refreshed, an unchanged tree is current", () => {
    const fixture = openFixture();
    const service = openService(fixture.root);

    expect(service.search({ query: "freshzqword" }).freshness.status).toBe("refreshed");
    const again = service.search({ query: "freshzqword" }).freshness;
    expect(again.status).toBe("current");
    expect(again.head).toBe(fixture.head());
    expect(again.indexedHead).toBe(fixture.head());
    expect(again.error).toBeUndefined();
  });

  test("every read reports the same freshness vocabulary", () => {
    const fixture = openFixture();
    const service = openService(fixture.root);

    expect(service.status().freshness.status).toBe("refreshed");
    expect(service.get({ path: "docs/work/a-report.md" }).freshness.status).toBe("current");
    expect(service.refresh().freshness.status).toBe("current");
  });

  test("an edit makes the next answer refreshed, then current again", () => {
    const fixture = openFixture();
    const service = openService(fixture.root);
    service.search({ query: "freshzqword" });

    fixture.write("docs/work/a-report.md", "# A\n\neditedzqword body\n");
    expect(service.search({ query: "editedzqword" }).freshness.status).toBe("refreshed");
    expect(service.search({ query: "editedzqword" }).freshness.status).toBe("current");
  });

  test("a failed refresh is refused with index-stale by default", async () => {
    const fixture = openFixture();
    const service = openService(fixture.root);
    service.search({ query: "freshzqword" });

    withoutGit(fixture.root, () => {
      for (const read of [
        () => service.search({ query: "freshzqword" }),
        () => service.get({ path: "docs/work/a-report.md" }),
        () => service.status(),
      ]) {
        expect(read).toThrow(KnowledgeError);
        try {
          read();
        } catch (error) {
          expect((error as KnowledgeError).code).toBe("index-stale");
        }
      }
    });
    renameSync(join(fixture.root, ".git"), join(fixture.root, ".git-hidden"));
    try {
      await expect(service.searchHybrid({ query: "freshzqword" })).rejects.toMatchObject({
        code: "index-stale",
      });
    } finally {
      renameSync(join(fixture.root, ".git-hidden"), join(fixture.root, ".git"));
    }
  });

  test("with allowStale the answer comes from the old index, labelled stale with the error", () => {
    const fixture = openFixture();
    const service = openService(fixture.root, true);
    service.search({ query: "freshzqword" });
    const head = fixture.head();

    withoutGit(fixture.root, () => {
      const result = service.search({ query: "freshzqword" });
      expect(result.freshness.status).toBe("stale");
      expect(result.freshness.error).toBeTruthy();
      // A stale answer cannot vouch for the live HEAD, only for what it indexed.
      expect(result.freshness.head).toBeNull();
      expect(result.freshness.branch).toBeNull();
      expect(result.freshness.indexedHead).toBe(head);
      expect(result.results.map((hit) => hit.document.path)).toEqual(["docs/work/a-report.md"]);
      expect(service.get({ path: "docs/work/a-report.md" }).freshness.status).toBe("stale");
      expect(service.status().freshness.status).toBe("stale");
    });
  });

  test("a stale answer is never labelled current, and the service recovers when git returns", () => {
    const fixture = openFixture();
    const service = openService(fixture.root, true);
    service.search({ query: "freshzqword" });
    expect(service.search({ query: "freshzqword" }).freshness.status).toBe("current");

    const labels = withoutGit(fixture.root, () => [
      service.search({ query: "freshzqword" }).freshness.status,
      service.get({ path: "docs/work/a-report.md" }).freshness.status,
      service.refresh().freshness.status,
    ]);
    expect(labels).toEqual(["stale", "stale", "stale"]);
    expect(labels).not.toContain("current");

    expect(service.search({ query: "freshzqword" }).freshness.status).toBe("current");
  });

  test("with no earlier index there is nothing to be stale about: the failure is thrown", () => {
    const fixture = openFixture();
    const service = openService(fixture.root, true);

    withoutGit(fixture.root, () => {
      expect(() => service.search({ query: "freshzqword" })).toThrow();
    });
  });

  test("freshness is always one of the published states", () => {
    const fixture = openFixture();
    const service = openService(fixture.root, true);
    const seen = new Set<string>();
    seen.add(service.search({ query: "freshzqword" }).freshness.status);
    seen.add(service.search({ query: "freshzqword" }).freshness.status);
    withoutGit(fixture.root, () => seen.add(service.search({ query: "x" }).freshness.status));
    expect([...seen].sort()).toEqual(["current", "refreshed", "stale"]);
    for (const status of seen) expect(FRESHNESS_STATES).toContain(status as never);
  });
});

describe("a bundle", () => {
  test("without a reference the bundle is a snapshot of its own revision", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);

    for (const freshness of [
      bundle.freshness(),
      bundle.freshness({}),
      bundle.search({ query: "freshzqword" }).freshness,
      bundle.get({ path: "docs/work/a-report.md" }).freshness,
    ]) {
      expect(freshness.status).toBe("snapshot");
      expect(freshness.indexedHead).toBe(fixture.head());
      expect(freshness.head).toBe(fixture.head());
      expect(freshness.branch).toBeNull();
      expect(freshness.referenceHead).toBeUndefined();
    }
  });

  test("an equal reference is still a snapshot and records the reference", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);

    const freshness = bundle.search(
      { query: "freshzqword" },
      { referenceHead: fixture.head() },
    ).freshness;
    expect(freshness.status).toBe("snapshot");
    expect(freshness.referenceHead).toBe(fixture.head());
  });

  test("a different reference makes the bundle behind", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);
    const later = "b".repeat(40);

    const result = bundle.search({ query: "freshzqword" }, { referenceHead: later });
    expect(result.freshness.status).toBe("behind");
    expect(result.freshness.referenceHead).toBe(later);
    expect(result.freshness.indexedHead).toBe(fixture.head());
    expect(result.results).toHaveLength(1);
    expect(
      bundle.get({ path: "docs/work/a-report.md" }, { referenceHead: later }).freshness.status,
    ).toBe("behind");
  });

  test("a reference the host could not determine makes the bundle unknown", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);

    const freshness = bundle.search({ query: "freshzqword" }, { referenceHead: null }).freshness;
    expect(freshness.status).toBe("unknown");
    expect(freshness.referenceHead).toBeNull();
    expect(freshness.indexedHead).toBe(fixture.head());
  });

  test("the reference is per call: one bundle can answer each state in turn", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);
    const states = [
      undefined,
      { referenceHead: fixture.head() },
      { referenceHead: "c".repeat(40) },
      { referenceHead: null },
      {},
    ].map((reference) => bundle.freshness(reference).status);
    expect(states).toEqual(["snapshot", "snapshot", "behind", "unknown", "snapshot"]);
  });

  test("a bundle never reports a worktree-only state", () => {
    const fixture = openFixture();
    const bundle = openBundle(fixture);
    for (const reference of [undefined, { referenceHead: null }, { referenceHead: "d".repeat(40) }])
      expect(["current", "refreshed", "stale"]).not.toContain(bundle.freshness(reference).status);
  });
});
