import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildKnowledgeBundle,
  KnowledgeBundleUnavailableError,
  openKnowledgeBundle,
} from "../src/bundle.ts";
import type { KnowledgePolicy } from "../src/policy.ts";
import { createKnowledgeService, type KnowledgeService } from "../src/service.ts";
import {
  cleanupStack,
  createDocsFixture,
  type DocsFixture,
  sqlite,
  TEST_POLICY,
} from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

const SHARED_DOCUMENT = [
  "# DEMO-010 — Retry budget",
  "",
  "## Verdict",
  "",
  "A. Keep the budget at three attempts.",
  "",
  "## Findings",
  "",
  "Retries beyond the budget amplify load; sharedzqword explains the cap.",
  "",
].join("\n");

/** Two repositories that hold the same ticket id, file name and section text. */
function twin(label: "alpha" | "beta"): DocsFixture {
  const fixture = createDocsFixture();
  cleanups.defer(() => fixture.cleanup());
  fixture.write("docs/work/DEMO-010-report.md", SHARED_DOCUMENT);
  fixture.write("docs/shared/overview.md", "# Overview\n\nThe sharedzqword overview.\n");
  fixture.write(`docs/work/${label}-only.md`, `# ${label} only\n\n${label}zqonly body\n`);
  if (label === "alpha") fixture.write("docs/work/alpha-extra.md", "# Extra\n\nalphazqextra\n");
  fixture.commitAll(`seed ${label}`);
  return fixture;
}

function service(
  root: string,
  options: { indexFile?: string; policy?: KnowledgePolicy } = {},
): KnowledgeService {
  const s = createKnowledgeService({
    startDir: root,
    sqlite,
    policy: options.policy ?? TEST_POLICY,
    indexFile: options.indexFile,
  });
  cleanups.defer(() => s.close());
  return s;
}

function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-isolation-"));
  cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const paths = (s: KnowledgeService, query: string) =>
  s.search({ query, limit: 20 }).results.map((hit) => hit.document.path);

describe("two repositories with identical documents", () => {
  test("each service returns only its own repository's documents", () => {
    const a = twin("alpha");
    const b = twin("beta");
    const sa = service(a.root);
    const sb = service(b.root);

    expect(paths(sa, "sharedzqword").sort()).toEqual([
      "docs/shared/overview.md",
      "docs/work/DEMO-010-report.md",
    ]);
    expect(paths(sb, "sharedzqword")).toEqual(paths(sa, "sharedzqword"));
    expect(paths(sa, "alphazqonly")).toEqual(["docs/work/alpha-only.md"]);
    expect(paths(sa, "betazqonly")).toEqual([]);
    expect(paths(sb, "betazqonly")).toEqual(["docs/work/beta-only.md"]);
    expect(paths(sb, "alphazqonly")).toEqual([]);
    expect(paths(sb, "alphazqextra")).toEqual([]);
    expect(sa.status().index.documents).toBe(4);
    expect(sb.status().index.documents).toBe(3);
    expect(sa.status().repository.root).toBe(a.root);
    expect(sb.status().repository.root).toBe(b.root);
    expect(sa.identity.commonGitDir).not.toBe(sb.identity.commonGitDir);
  });

  test("a ticket lookup resolves inside one repository only", () => {
    const a = twin("alpha");
    const b = twin("beta");
    const sa = service(a.root);
    const sb = service(b.root);
    // The shared ticket id is unambiguous in each repository on its own.
    for (const s of [sa, sb]) {
      const got = s.get({ ticket: "DEMO-010" });
      expect(got.status).toBe("ok");
      expect(s.search({ query: "DEMO-010" }).results).toHaveLength(1);
    }
    // Later edits in one repository are invisible to the other.
    a.write("docs/work/DEMO-010-report.md", `${SHARED_DOCUMENT}\nalphazqedit appended.\n`);
    expect(paths(sa, "alphazqedit")).toEqual(["docs/work/DEMO-010-report.md"]);
    expect(paths(sb, "alphazqedit")).toEqual([]);
  });

  test("an index file built for repository A, opened for repository B, is rebuilt and never served", () => {
    const a = twin("alpha");
    const b = twin("beta");
    const shared = join(scratchDir(), "index.sqlite");

    const sa = service(a.root, { indexFile: shared });
    expect(paths(sa, "alphazqextra")).toEqual(["docs/work/alpha-extra.md"]);
    expect(sa.status().index.documents).toBe(4);
    sa.close();

    const sb = service(b.root, { indexFile: shared });
    expect(sb.status().index.documents).toBe(3);
    expect(paths(sb, "alphazqextra")).toEqual([]);
    expect(paths(sb, "alphazqonly")).toEqual([]);
    expect(paths(sb, "betazqonly")).toEqual(["docs/work/beta-only.md"]);
    sb.close();

    // The index is now B's: A rebuilds it again rather than reading B's rows.
    const again = service(a.root, { indexFile: shared });
    expect(again.status().index.documents).toBe(4);
    expect(paths(again, "betazqonly")).toEqual([]);
    expect(paths(again, "alphazqextra")).toEqual(["docs/work/alpha-extra.md"]);
  });

  test("two services on one index file never mix repositories even when open at the same time", () => {
    const a = twin("alpha");
    const b = twin("beta");
    const shared = join(scratchDir(), "index.sqlite");
    const sa = service(a.root, { indexFile: shared });
    sa.refresh();
    const sb = service(b.root, { indexFile: shared });

    expect(sb.status().index.documents).toBe(3);
    expect(paths(sb, "betazqonly")).toEqual(["docs/work/beta-only.md"]);
  });
});

describe("policy isolation", () => {
  const withInternal: KnowledgePolicy = TEST_POLICY;
  const withoutInternal: KnowledgePolicy = {
    ...TEST_POLICY,
    excludedSegments: [...TEST_POLICY.excludedSegments, "internal"],
  };

  test("an index built under policy X and opened under policy Y is rebuilt, never served", () => {
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    fixture.write("docs/public/a.md", "# Public\n\npublicpolicyzq\n");
    fixture.write("docs/internal/b.md", "# Internal\n\ninternalpolicyzq\n");
    fixture.commitAll("seed");
    const shared = join(scratchDir(), "index.sqlite");

    const x = service(fixture.root, { indexFile: shared, policy: withInternal });
    expect(paths(x, "internalpolicyzq")).toEqual(["docs/internal/b.md"]);
    expect(x.status().index.documents).toBe(2);
    x.close();

    const y = service(fixture.root, { indexFile: shared, policy: withoutInternal });
    expect(y.policyDigest).not.toBe(x.policyDigest);
    expect(paths(y, "internalpolicyzq")).toEqual([]);
    expect(paths(y, "publicpolicyzq")).toEqual(["docs/public/a.md"]);
    expect(y.status().index.documents).toBe(1);
    y.close();

    const back = service(fixture.root, { indexFile: shared, policy: withInternal });
    expect(paths(back, "internalpolicyzq")).toEqual(["docs/internal/b.md"]);
    expect(back.status().index.documents).toBe(2);
  });

  test("the service exposes the digest of the policy it serves", () => {
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    fixture.write("docs/a.md", "# A\n\nbody\n");
    fixture.commitAll("seed");
    expect(service(fixture.root, { policy: withInternal }).policyDigest).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("bundle isolation", () => {
  function buildFor(fixture: DocsFixture, repository: string, name: string): string {
    const file = join(scratchDir(), name);
    buildKnowledgeBundle({
      root: fixture.root,
      repository,
      revision: "HEAD",
      policy: TEST_POLICY,
      sqlite,
      outFile: file,
    });
    return file;
  }

  test("a bundle of acme/a opened as acme/b is rejected with repository-mismatch", () => {
    const a = twin("alpha");
    const file = buildFor(a, "acme/a", "a.sqlite");
    const bundle = openKnowledgeBundle({
      file,
      sqlite,
      policy: TEST_POLICY,
      expect: { repository: "acme/b" },
    });
    cleanups.defer(() => bundle.close());

    expect(bundle.health).toBe("rejected");
    expect(bundle.refusal).toBe("repository-mismatch");
    // The handle itself carries nothing about what it refused to serve.
    expect(bundle.repository).toBeNull();
    expect(bundle.revision).toBeNull();
    expect(bundle.documents).toBeNull();
    expect(bundle.sections).toBeNull();
    expect(bundle.logicalDigest).toBeNull();
    expect(bundle.policyDigest).toBeNull();

    const calls = [
      () => bundle.search({ query: "sharedzqword" }),
      () => bundle.search({ query: "DEMO-010" }, { referenceHead: null }),
      () => bundle.get({ ticket: "DEMO-010" }),
      () => bundle.get({ path: "docs/work/DEMO-010-report.md", mode: "full" }),
      () => bundle.freshness(),
    ];
    for (const call of calls) {
      let caught: unknown;
      try {
        call();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(KnowledgeBundleUnavailableError);
      const error = caught as KnowledgeBundleUnavailableError;
      expect(error.refusal).toBe("repository-mismatch");
      expect(error.health).toBe("rejected");
      for (const leak of ["docs/", ".md", "DEMO-010", "Retry", "alpha", "acme/a", "sharedzqword"])
        expect(error.message).not.toContain(leak);
      expect(error.message).not.toMatch(/\d/); // no counts, no ids
      expect(error.message).toBe("knowledge bundle rejected: repository-mismatch");
    }
  });

  test("the hybrid path of a rejected bundle refuses too", async () => {
    const a = twin("alpha");
    const file = buildFor(a, "acme/a", "a.sqlite");
    const bundle = openKnowledgeBundle({
      file,
      sqlite,
      policy: TEST_POLICY,
      expect: { repository: "acme/b" },
    });
    cleanups.defer(() => bundle.close());

    await expect(bundle.searchHybrid({ query: "sharedzqword" })).rejects.toBeInstanceOf(
      KnowledgeBundleUnavailableError,
    );
  });

  test("two bundles of identical documents answer only for their own repository", () => {
    const a = twin("alpha");
    const b = twin("beta");
    const fileA = buildFor(a, "acme/a", "a.sqlite");
    const fileB = buildFor(b, "acme/b", "b.sqlite");
    const open = (file: string, repository: string) => {
      const bundle = openKnowledgeBundle({
        file,
        sqlite,
        policy: TEST_POLICY,
        expect: { repository },
      });
      cleanups.defer(() => bundle.close());
      return bundle;
    };

    const bundleA = open(fileA, "acme/a");
    const bundleB = open(fileB, "acme/b");
    expect([bundleA.health, bundleB.health]).toEqual(["healthy", "healthy"]);
    expect(bundleA.repository).toBe("acme/a");
    expect(bundleB.repository).toBe("acme/b");
    expect(bundleA.search({ query: "alphazqonly" }).results).toHaveLength(1);
    expect(bundleA.search({ query: "betazqonly" }).results).toHaveLength(0);
    expect(bundleB.search({ query: "betazqonly" }).results).toHaveLength(1);
    expect(bundleB.search({ query: "alphazqonly" }).results).toHaveLength(0);
    expect(bundleA.documents).toBe(4);
    expect(bundleB.documents).toBe(3);
    // Each bundle is also bound to the other's name only by an explicit, failing expectation.
    expect(open(fileA, "acme/b").refusal).toBe("repository-mismatch");
    expect(open(fileB, "acme/a").refusal).toBe("repository-mismatch");
  });

  test("a local index file is never accepted as a bundle of any repository", () => {
    const a = twin("alpha");
    const file = join(scratchDir(), "local.sqlite");
    const s = service(a.root, { indexFile: file });
    s.refresh();
    s.close();

    const bundle = openKnowledgeBundle({
      file,
      sqlite,
      policy: TEST_POLICY,
      expect: { repository: "acme/a" },
    });
    cleanups.defer(() => bundle.close());
    expect(bundle.health).toBe("rejected");
    expect(bundle.refusal).toBe("not-a-bundle");
  });
});
