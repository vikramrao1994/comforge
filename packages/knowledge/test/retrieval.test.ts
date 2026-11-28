import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { GetOutput, SearchHit } from "../src/contracts.ts";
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

function pathsOf(service: KnowledgeService, query: string): string[] {
  return service.search({ query, limit: 20 }).results.map((hit) => hit.document.path);
}

function firstHit(service: KnowledgeService, query: string): SearchHit {
  const hit = service.search({ query }).results[0];
  if (!hit) throw new Error(`expected a search hit for ${query}`);
  return hit;
}

type OkGet = Extract<GetOutput, { status: "ok" }>;

function requireOk(result: GetOutput): OkGet {
  if (result.status !== "ok") throw new Error(`expected status ok, got ${result.status}`);
  return result;
}

describe("ticket lookup", () => {
  test("exact ticket: the document whose own id matches ranks first, ahead of a passing mention", () => {
    const fixture = openFixture();
    fixture.write(
      "docs/work/WIDGET-CACHE-001-report.md",
      "# WIDGET-CACHE-001 — Cache sizing\n\nEviction findings.\n",
    );
    fixture.write(
      "docs/work/OTHER-001-report.md",
      "# Other\n\nThis mentions WIDGET-CACHE-001 in passing.\n",
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const top = firstHit(service, "WIDGET-CACHE-001");
    expect(top.document.path).toBe("docs/work/WIDGET-CACHE-001-report.md");
    expect(top.matchedBy).toContain("ticket");
  });

  test("similar ids: a query for the 002 ticket ranks the 002 report first, not its 001 sibling", () => {
    const fixture = openFixture();
    fixture.write(
      "docs/work/WIDGET-CACHE-001-report.md",
      "# WIDGET-CACHE-001 — First\n\nfirst body\n",
    );
    fixture.write(
      "docs/work/WIDGET-CACHE-002-report.md",
      "# WIDGET-CACHE-002 — Second\n\nsecond body\n",
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const top = firstHit(service, "WIDGET-CACHE-002");
    expect(top.document.ticketId).toBe("WIDGET-CACHE-002");
    expect(top.document.path).toBe("docs/work/WIDGET-CACHE-002-report.md");
  });

  test("ambiguous ticket: two documents with one ticket return candidates; a path selects one", () => {
    const fixture = openFixture();
    fixture.write("docs/work/billing-one.md", "# ACME-BILL-003 — One\n\nbody one\n");
    fixture.write("docs/work/billing-two.md", "# ACME-BILL-003 — Two\n\nbody two\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const ambiguous = service.get({ ticket: "ACME-BILL-003" });
    expect(ambiguous.status).toBe("ambiguous");
    if (ambiguous.status === "ambiguous") expect(ambiguous.candidates).toHaveLength(2);

    expect(service.get({ path: "docs/work/billing-one.md" }).status).toBe("ok");
  });

  test("a ticket that matches no document is not_found, never an error", () => {
    const fixture = openFixture();
    fixture.write("docs/work/a.md", "# A\n\nbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(service.get({ ticket: "DEMO-999" }).status).toBe("not_found");
    expect(service.search({ query: "DEMO-999" }).results).toEqual([]);
  });
});

describe("document structure", () => {
  test("section hierarchy: duplicate headings keep their ancestry and sections selects both", () => {
    const fixture = openFixture();
    fixture.write(
      "docs/work/hier-report.md",
      [
        "# T",
        "",
        "## A",
        "",
        "text a",
        "",
        "### Validation",
        "",
        "v1",
        "",
        "## B",
        "",
        "text b",
        "",
        "### Validation",
        "",
        "v2",
        "",
      ].join("\n"),
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const outline = requireOk(
      service.get({ path: "docs/work/hier-report.md", mode: "outline" }),
    ).outline;
    expect(outline.map((entry) => entry.headingPath)).toContain("T › A › Validation");

    const selected = requireOk(
      service.get({
        path: "docs/work/hier-report.md",
        mode: "sections",
        sections: ["Validation"],
      }),
    );
    expect(selected.sections).toHaveLength(2);
  });

  test("code fence: a hash line inside a fenced block is body text, not a section boundary", () => {
    const fixture = openFixture();
    const fence = "```";
    fixture.write(
      "docs/work/fence-report.md",
      [
        "# Fence doc",
        "",
        "## Real section",
        "",
        fence,
        "# not a heading",
        fence,
        "",
        "after the fence",
        "",
      ].join("\n"),
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const outline = requireOk(
      service.get({ path: "docs/work/fence-report.md", mode: "outline" }),
    ).outline;
    expect(outline.map((entry) => entry.heading)).toContain("Real section");
    expect(outline.map((entry) => entry.heading)).not.toContain("not a heading");
  });

  test("verdict extraction: explicit heading, body line, inline label and an unlettered verdict", () => {
    const fixture = openFixture();
    fixture.write("docs/work/v-a-report.md", "# V-A\n\n## Verdict — A, ship it\n\nbody\n");
    fixture.write("docs/work/v-d-report.md", "# V-D\n\n## Verdict\n\n**D — REJECT**\n\nbody\n");
    fixture.write("docs/work/v-b-report.md", "# Title\n\n**Verdict: B — SHIP MODIFIED**\n\nbody\n");
    fixture.write(
      "docs/work/v-audit-report.md",
      "# V-Audit\n\n## Verdict\n\n**AUDIT COMPLETE.**\n\nbody\n",
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const letterOf = (path: string) =>
      requireOk(service.get({ path, mode: "outline" })).document.verdict.letter;
    expect(letterOf("docs/work/v-a-report.md")).toBe("A");
    expect(letterOf("docs/work/v-d-report.md")).toBe("D");
    expect(letterOf("docs/work/v-b-report.md")).toBe("B");
    expect(letterOf("docs/work/v-audit-report.md")).toBeNull();
  });
});

describe("filters and bounds", () => {
  test("metadata filters: docType, domain, verdictLetter and includeArchive select the right documents", () => {
    const fixture = openFixture();
    fixture.write("docs/security/x.md", "# Security X\n\nfiltersecurityzq body\n");
    fixture.write(
      "docs/work/widget-x-report.md",
      "# WIDGET-X-001 — Widget\n\n## Verdict\n\n**D — REJECT**\n\nfilterwidgetzq body\n",
    );
    fixture.write(
      "docs/work/globex-y-report.md",
      "# GLOBEX-Y-001 — Globex\n\nfilterglobexzq body\n",
    );
    fixture.write("docs/work/archive/old.md", "# Old\n\narchivezqword body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    const paths = (input: Parameters<KnowledgeService["search"]>[0]) =>
      service.search(input).results.map((h) => h.document.path);

    expect(paths({ query: "", docType: ["security"] })).toEqual(["docs/security/x.md"]);
    expect(paths({ query: "", docType: ["report"] }).sort()).toEqual([
      "docs/work/globex-y-report.md",
      "docs/work/widget-x-report.md",
    ]);
    expect(paths({ query: "", domain: ["widget"] })).toEqual(["docs/work/widget-x-report.md"]);
    expect(paths({ query: "", verdictLetter: ["D"] })).toEqual(["docs/work/widget-x-report.md"]);
    expect(pathsOf(service, "archivezqword")).toEqual([]);
    expect(paths({ query: "archivezqword", includeArchive: true })).toEqual([
      "docs/work/archive/old.md",
    ]);
  });

  test("FTS safety: hostile query syntax never throws and never changes the index", () => {
    const fixture = openFixture();
    fixture.write("docs/work/safe-report.md", "# Safe\n\nsafezqbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    const documentsBefore = service.status().index.documents;

    const hostile = [
      '"',
      "NEAR(a b)",
      "body:x",
      "*",
      "AND OR NOT",
      "'; DROP TABLE document; --",
      "((((",
      "\u0000",
    ];
    for (const query of hostile) {
      const result = service.search({ query });
      expect(Array.isArray(result.results)).toBe(true);
    }
    expect(service.status().index.documents).toBe(documentsBefore);
    expect(pathsOf(service, "safezqbody")).toEqual(["docs/work/safe-report.md"]);
  });

  test("response bounds: a large document is truncated to maxBytes and search output stays under 32 KB", () => {
    const fixture = openFixture();
    const large: string[] = ["# Large report", ""];
    for (let i = 0; i < 100; i += 1)
      large.push(`## Section ${i}`, "", "lorem ipsum ".repeat(40), "");
    fixture.write("docs/work/large-report.md", large.join("\n"));
    for (let i = 0; i < 20; i += 1) {
      const parts = [`# Bulk ${i}`, ""];
      for (let s = 0; s < 3; s += 1) parts.push(`## Part ${s}`, "", "boundzqword ".repeat(60), "");
      fixture.write(`docs/bulk/doc-${i}.md`, parts.join("\n"));
    }
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const full = service.get({ path: "docs/work/large-report.md", mode: "full", maxBytes: 5000 });
    expect(full).toMatchObject({ status: "ok", truncated: true });
    expect(Buffer.byteLength(JSON.stringify(full))).toBeLessThan(12_000);

    const search = service.search({ query: "boundzqword", limit: 20, sectionsPerDocument: 3 });
    expect(Buffer.byteLength(JSON.stringify(search))).toBeLessThanOrEqual(32_000);
  });

  test("invalid input is refused before any index work", () => {
    const fixture = openFixture();
    fixture.write("docs/work/a.md", "# A\n\nbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(() => service.get({ path: "/etc/hosts.md" })).toThrow();
    expect(() => service.get({ path: "docs/../../x.md" })).toThrow();
    expect(() => service.get({})).toThrow();
    expect(() => service.search({ query: "x", limit: 500 })).toThrow();
  });
});

describe("provenance and freshness", () => {
  test("a committed result carries content, head and last-commit identity", () => {
    const fixture = openFixture();
    fixture.write("docs/work/prov-report.md", "# Prov\n\nprovzqword body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const hit = firstHit(service, "provzqword");
    expect(hit.document.gitState).toBe("committed");
    expect(hit.document.committed).toBe(true);
    expect(hit.document.contentOid).toMatch(/^[0-9a-f]{40}$/);
    expect(hit.document.headOid).toBe(hit.document.contentOid);
    expect(hit.document.lastCommit?.oid).toMatch(/^[0-9a-f]{40}$/);
    expect(hit.document.lastCommit?.date).toBeTruthy();
  });

  test("deleted document: excluded from search after its removal is committed", () => {
    const fixture = openFixture();
    fixture.write("docs/work/gone-report.md", "# Gone\n\ndeletedsearchzq body\n");
    fixture.write("docs/work/kept-report.md", "# Kept\n\nkept body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    expect(pathsOf(service, "deletedsearchzq")).toEqual(["docs/work/gone-report.md"]);

    fixture.remove("docs/work/gone-report.md");
    fixture.commitAll("remove gone report");
    expect(pathsOf(service, "deletedsearchzq")).toEqual([]);
  });

  test("stale labelling: after .git is removed, results come from the last valid index and are labelled stale", () => {
    const fixture = openFixture();
    fixture.write("docs/work/stale-report.md", "# Stale\n\nstalezqword body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root, true);
    service.refresh();

    rmSync(join(fixture.root, ".git"), { recursive: true, force: true });
    const result = service.search({ query: "stalezqword" });
    expect(result.freshness.status).toBe("stale");
    expect(result.freshness.error).toBeDefined();
    expect(result.results.length).toBeGreaterThan(0);
  });

  test("restricted path: a document under an excluded directory is not retrievable by path", () => {
    const fixture = openFixture();
    fixture.write("docs/base-report.md", "# Base\n\nbase body\n");
    fixture.write("docs/scratch/secret.md", "# Secret\n\nscratchzqsecret body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(service.get({ path: "docs/scratch/secret.md" }).status).toBe("not_found");
  });
});
