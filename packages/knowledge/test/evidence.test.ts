import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledgeBundle, openKnowledgeBundle } from "../src/bundle.ts";
import type { DocumentProvenance, Freshness } from "../src/contracts.ts";
import {
  assertCommittedEvidence,
  isCommittedEvidence,
  NotCommittedEvidenceError,
} from "../src/evidence.ts";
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

function openFixture(): DocsFixture {
  const fixture = createDocsFixture();
  cleanups.defer(() => fixture.cleanup());
  fixture.write("docs/work/committed-report.md", "# Committed\n\ncommittedzqword body\n");
  fixture.write("docs/work/edited-report.md", "# Edited\n\noriginalzqword body\n");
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

function find(
  service: KnowledgeService,
  query: string,
): {
  document: DocumentProvenance;
  freshness: Freshness;
} {
  const result = service.search({ query });
  const hit = result.results[0];
  if (!hit) throw new Error(`no hit for ${query}`);
  return { document: hit.document, freshness: result.freshness };
}

function refusal(run: () => unknown): NotCommittedEvidenceError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(NotCommittedEvidenceError);
    return error as NotCommittedEvidenceError;
  }
  throw new Error("expected a refusal");
}

describe("working-tree documents", () => {
  test("an untracked document is searchable, not committed, and refused as evidence", () => {
    const fixture = openFixture();
    fixture.write("docs/work/draft.md", "# Draft\n\nuntrackedzqword body\n");
    const { document, freshness } = find(openService(fixture.root), "untrackedzqword");

    expect(document.gitState).toBe("untracked");
    expect(document.committed).toBe(false);
    expect(isCommittedEvidence(document, freshness)).toBe(false);
    const error = refusal(() => assertCommittedEvidence(document, freshness));
    expect(error.reason).toBe("working-tree-content");
    expect(error.path).toBe("docs/work/draft.md");
    expect(error.message).toContain("working-tree-content");
  });

  test("a staged new document ('added') is searchable, not committed, and refused as evidence", () => {
    const fixture = openFixture();
    fixture.write("docs/work/staged.md", "# Staged\n\nstagedzqword body\n");
    fixture.git(["add", "docs/work/staged.md"]);
    const { document, freshness } = find(openService(fixture.root), "stagedzqword");

    expect(document.gitState).toBe("added");
    expect(document.committed).toBe(false);
    expect(isCommittedEvidence(document, freshness)).toBe(false);
    expect(refusal(() => assertCommittedEvidence(document, freshness)).reason).toBe(
      "working-tree-content",
    );
  });

  test("a modified committed document is searchable as edited text and refused as evidence", () => {
    const fixture = openFixture();
    fixture.write("docs/work/edited-report.md", "# Edited\n\nchangedzqword body\n");
    const { document, freshness } = find(openService(fixture.root), "changedzqword");

    expect(document.path).toBe("docs/work/edited-report.md");
    expect(document.gitState).toBe("modified");
    expect(document.committed).toBe(false);
    expect(document.headOid).not.toBe(document.contentOid);
    expect(isCommittedEvidence(document, freshness)).toBe(false);
    expect(refusal(() => assertCommittedEvidence(document, freshness)).reason).toBe(
      "working-tree-content",
    );
  });

  test("the same holds for get, not only search", () => {
    const fixture = openFixture();
    fixture.write("docs/work/edited-report.md", "# Edited\n\nchangedzqword body\n");
    const service = openService(fixture.root);
    const got = service.get({ path: "docs/work/edited-report.md" });
    if (got.status !== "ok") throw new Error("expected ok");

    expect(got.document.committed).toBe(false);
    expect(isCommittedEvidence(got.document, got.freshness)).toBe(false);
  });
});

describe("committed documents", () => {
  test("a committed document returns its path and the commit it was indexed at", () => {
    const fixture = openFixture();
    const { document, freshness } = find(openService(fixture.root), "committedzqword");

    expect(document.gitState).toBe("committed");
    expect(document.committed).toBe(true);
    expect(isCommittedEvidence(document, freshness)).toBe(true);
    expect(assertCommittedEvidence(document, freshness)).toEqual({
      path: "docs/work/committed-report.md",
      commit: fixture.head(),
    });
  });

  test("the committed flag follows the working tree: committing an edit makes it evidence", () => {
    const fixture = openFixture();
    const service = openService(fixture.root);
    fixture.write("docs/work/edited-report.md", "# Edited\n\nchangedzqword body\n");
    expect(find(service, "changedzqword").document.committed).toBe(false);

    fixture.commitAll("accept the edit");
    const { document, freshness } = find(service, "changedzqword");
    expect(document.committed).toBe(true);
    expect(assertCommittedEvidence(document, freshness).commit).toBe(fixture.head());
  });

  test("a committed document is evidence even while the tree has other uncommitted work", () => {
    const fixture = openFixture();
    fixture.write("docs/work/draft.md", "# Draft\n\nuntrackedzqword body\n");
    const { document, freshness } = find(openService(fixture.root), "committedzqword");
    expect(assertCommittedEvidence(document, freshness).path).toBe("docs/work/committed-report.md");
  });
});

describe("freshness that cannot vouch for a revision", () => {
  const committed: Pick<DocumentProvenance, "committed" | "path"> = {
    committed: true,
    path: "docs/work/committed-report.md",
  };

  test("a stale answer is refused with index-not-current even for a committed document", () => {
    const fixture = openFixture();
    const service = openService(fixture.root, true);
    service.search({ query: "committedzqword" });
    const hidden = join(fixture.root, ".git");
    const aside = `${hidden}-hidden`;
    renameSync(hidden, aside);
    try {
      const { document, freshness } = find(service, "committedzqword");
      expect(freshness.status).toBe("stale");
      expect(document.committed).toBe(true);
      expect(isCommittedEvidence(document, freshness)).toBe(false);
      expect(refusal(() => assertCommittedEvidence(document, freshness)).reason).toBe(
        "index-not-current",
      );
    } finally {
      renameSync(aside, hidden);
    }
  });

  test("a behind or unknown bundle is refused with index-not-current", () => {
    const fixture = openFixture();
    const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-evidence-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "bundle.sqlite");
    buildKnowledgeBundle({
      root: fixture.root,
      repository: "acme/widgets",
      revision: "HEAD",
      policy: TEST_POLICY,
      sqlite,
      outFile: file,
    });
    const bundle = openKnowledgeBundle({
      file,
      sqlite,
      policy: TEST_POLICY,
      expect: { repository: "acme/widgets" },
    });
    cleanups.defer(() => bundle.close());

    for (const [reference, status] of [
      [{ referenceHead: "e".repeat(40) }, "behind"],
      [{ referenceHead: null }, "unknown"],
    ] as const) {
      const result = bundle.search({ query: "committedzqword" }, reference);
      const hit = result.results[0];
      if (!hit) throw new Error("no hit");
      expect(result.freshness.status).toBe(status);
      expect(hit.document.committed).toBe(true);
      expect(isCommittedEvidence(hit.document, result.freshness)).toBe(false);
      expect(refusal(() => assertCommittedEvidence(hit.document, result.freshness)).reason).toBe(
        "index-not-current",
      );
    }

    const exact = bundle.search({ query: "committedzqword" }, { referenceHead: fixture.head() });
    const hit = exact.results[0];
    if (!hit) throw new Error("no hit");
    expect(assertCommittedEvidence(hit.document, exact.freshness)).toEqual({
      path: "docs/work/committed-report.md",
      commit: fixture.head(),
    });
  });

  test("every non-evidence state is refused, whatever else the freshness says", () => {
    const base = { checkedAt: "2026-01-01T00:00:00Z", indexedHead: "f".repeat(40) };
    for (const status of ["stale", "behind", "unknown"] as const) {
      const freshness = { ...base, status };
      expect(isCommittedEvidence(committed, freshness)).toBe(false);
      expect(refusal(() => assertCommittedEvidence(committed, freshness)).reason).toBe(
        "index-not-current",
      );
    }
    for (const status of ["current", "refreshed", "snapshot"] as const) {
      const freshness = { ...base, status };
      expect(isCommittedEvidence(committed, freshness)).toBe(true);
      expect(assertCommittedEvidence(committed, freshness).commit).toBe(base.indexedHead);
    }
  });

  test("an index that never saw a commit cannot vouch for one", () => {
    const freshness = { status: "current", indexedHead: null } as const;
    expect(isCommittedEvidence(committed, freshness)).toBe(false);
    expect(refusal(() => assertCommittedEvidence(committed, freshness)).reason).toBe(
      "index-not-current",
    );
  });

  test("working-tree content is reported before freshness when both apply", () => {
    const dirty = { committed: false, path: "docs/work/draft.md" };
    const error = refusal(() =>
      assertCommittedEvidence(dirty, { status: "stale", indexedHead: "a".repeat(40) }),
    );
    expect(error.reason).toBe("working-tree-content");
  });
});
