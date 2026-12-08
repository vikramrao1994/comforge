import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  type CorpusDocument,
  checkDecisions,
  checkDuplicates,
  checkManifest,
  checkReportPlacement,
  documentId,
  EVIDENCE_INDEX_MAX_LINES,
  type KnowledgeFacts,
  type Manifest,
  ManifestSchema,
  REQUIRED_AREAS,
  repositoryFacts,
} from "../../tooling/knowledge";
import { CHECKS } from "../../tooling/validate";

// The canonical-knowledge check (`bun tooling/validate.ts knowledge`) against this repository,
// then every rule against the same facts with one thing made wrong. The corpus comes from the
// published harness's own discovery, so the suite needs `bun run harness:install`.

const REPO = path.resolve(import.meta.dir, "../..");
const installed = existsSync(path.join(REPO, "harness/node_modules/@comforge/knowledge/dist/index.js"));
let facts: KnowledgeFacts;

beforeAll(async () => {
  if (!installed) return;
  const loaded = await repositoryFacts(Object.keys(CHECKS));
  if (typeof loaded === "string") throw new Error(loaded);
  facts = loaded;
});

const manifest = () => structuredClone(facts.manifest) as Manifest;
const doc = (p: string, text = `# ${p}\n\nBody of ${p}.\n`): CorpusDocument => ({ path: p, text, archived: false });
/** The problems of the repository's facts with `change` applied. */
const withChange = (change: (f: KnowledgeFacts, m: Manifest) => void) => {
  const m = manifest();
  const f: KnowledgeFacts = { ...facts, manifest: m, corpus: [...facts.corpus], website: [...facts.website] };
  change(f, m);
  return checkManifest(f);
};
const collection = (m: Manifest, id: string) => {
  const c = m.collections.find((x) => x.id === id);
  if (!c) throw new Error(`no collection ${id}`);
  return c;
};

describe.skipIf(!installed)("the knowledge manifest of this repository", () => {
  test("is clean, covers every required area and every indexed document", () => {
    expect(checkManifest(facts)).toEqual([]);
    const m = ManifestSchema.parse(facts.manifest);
    for (const area of REQUIRED_AREAS) expect(Object.keys(m.areas)).toContain(area);
    expect(facts.corpus.length).toBeGreaterThan(100);
    const ids = facts.corpus.map((d) => documentId(m, d.path));
    expect(ids).not.toContain(null);
    expect(new Set(ids).size).toBe(ids.length);
    expect(documentId(m, "docs/decisions/0002-published-harness.md")).toBe("decisions:0002-published-harness");
    expect(documentId(m, "docs/reference/inventory/api.md")).toBe("reference-inventory:api");
    expect(documentId(m, "CLAUDE.md")).toBe("instructions:CLAUDE");
  });

  test("nothing internal is exported: skills and agent instructions are local only", () => {
    const m = ManifestSchema.parse(facts.manifest);
    for (const id of ["skills", "instructions"]) {
      const c = collection(m, id);
      expect([c.visibility, c.index, c.website]).toEqual(["internal", "local", false]);
    }
    expect(facts.website.every((p) => p.startsWith("docs/"))).toBe(true);
    expect(facts.bundle.prefixes).toEqual(["docs/"]);
    expect(facts.bundle.rootFiles).toEqual([]);
  });

  test("schema: an unknown key, authority or schema id is refused", () => {
    expect(withChange((_, m) => Object.assign(m, { extra: 1 }))[0]).toContain("context/knowledge.json");
    expect(withChange((_, m) => Object.assign(collection(m, "skills"), { authority: "law" })).length).toBe(1);
    expect(withChange((_, m) => Object.assign(m, { schema: "other/v1" })).length).toBe(1);
  });

  test("ownership: an indexed document without a collection, an undeclared owner, a doubly claimed path", () => {
    expect(withChange((f) => f.corpus.push(doc("notes/plan.md")))).toContain(
      "notes/plan.md is indexed but belongs to no collection: classify it in context/knowledge.json",
    );
    expect(withChange((_, m) => Object.assign(collection(m, "guides"), { owner: "nobody" }))).toContain(
      "collection guides: owner nobody is not declared under owners",
    );
    expect(withChange((_, m) => collection(m, "guides").paths.push("docs/recipes/"))).toContain("docs/recipes/ is claimed by collections guides and recipes");
  });

  test("dead entries: a collection path or an area document that matches nothing", () => {
    expect(withChange((_, m) => collection(m, "guides").paths.push("docs/handbook/")).join("\n")).toContain(
      "collection guides: docs/handbook/ matches no indexed document",
    );
    expect(withChange((_, m) => m.areas.security?.documents.push("docs/security/gone.md"))).toContain(
      "area security: docs/security/gone.md is not an indexed document",
    );
    expect(withChange((_, m) => m.areas.security?.sources.push("tooling/gone.ts"))).toContain("area security: source tooling/gone.ts does not exist");
    expect(withChange((_, m) => m.areas.security?.routing.push("nowhere"))).toContain("area security: routing category nowhere does not exist");
    expect(withChange((_, m) => delete m.areas.frontend)).toContain("area frontend is missing");
  });

  test("disclosure: an internal document under docs/ would be published and bundled", () => {
    const problems = withChange((f, m) => {
      f.corpus.push(doc("docs/internal/operations.md"));
      f.website.push("docs/internal/operations.md");
      m.collections.push({ ...collection(m, "skills"), id: "internal-ops", paths: ["docs/internal/"] });
    });
    expect(problems).toContain(
      "docs/internal/operations.md: the website would publish it, but collection internal-ops (internal) is not approved for the website",
    );
    expect(problems).toContain("docs/internal/operations.md: a bundle would carry it, but collection internal-ops (internal) is local only");
  });

  test("disclosure: an unclassified page, an internal collection marked for export, a changed website selection", () => {
    expect(withChange((f) => f.website.push("docs/drafts/idea.md"))).toContain(
      "docs/drafts/idea.md: the website would publish it, but it is not in the knowledge corpus, so it is unclassified",
    );
    const exported = withChange((_, m) => Object.assign(collection(m, "skills"), { website: true, index: "bundle" }));
    expect(exported).toContain("collection skills: the website publishes it, so it must be public");
    expect(exported).toContain("collection skills: a bundle carries it, so it must be public");
    expect(withChange((f) => Object.assign(f, { websiteSelectionKnown: false })).join("\n")).toContain("no longer selects its documents");
    // A widened bundle scope carries documents the manifest keeps local.
    expect(withChange((f) => Object.assign(f, { bundle: { prefixes: ["docs/", "skills/"], rootFiles: [] } })).join("\n")).toContain(
      "a bundle would carry it, but collection skills (internal) is local only",
    );
  });

  test("freshness: the rule needs its mechanism", () => {
    expect(withChange((_, m) => collection(m, "recipes").freshness.checks.push("nothing"))).toContain(
      'collection recipes: freshness check "nothing" is not a validator',
    );
    expect(withChange((_, m) => Object.assign(collection(m, "recipes").freshness, { checks: [] }))).toContain(
      'collection recipes: freshness rule "executed" must name the check that enforces it',
    );
    expect(withChange((_, m) => delete collection(m, "guides").freshness.everyDays)).toContain('collection guides: freshness rule "review" needs everyDays');
    expect(withChange((_, m) => Object.assign(collection(m, "decisions").freshness, { everyDays: 30 }))).toContain(
      'collection decisions: everyDays and reviewed belong to the "review" rule only',
    );
  });

  test("freshness: a review collection untouched past its limit is stale as of the commit, until reviewed", () => {
    const later = (f: KnowledgeFacts) => Object.assign(f, { today: "2030-01-01", lastChanged: () => "2026-12-01" });
    const stale = withChange(later);
    expect(stale.length).toBeGreaterThan(5);
    expect(stale.every((p) => /^collection [a-z-]+: last changed or reviewed 2026-12-01, \d+ days before 2030-01-01/.test(p))).toBe(true);
    expect(stale.join("\n")).not.toContain("collection decisions");
    const reviewed = withChange((f, m) => {
      later(f);
      Object.assign(collection(m, "guides").freshness, { reviewed: "2029-12-01" });
    });
    expect(reviewed.length).toBe(stale.length - 1);
    expect(reviewed.join("\n")).not.toContain("collection guides");
    expect(withChange((_, m) => Object.assign(collection(m, "guides").freshness, { reviewed: "2999-01-01" }))[0]).toContain(
      "collection guides: reviewed 2999-01-01 is after the commit under validation",
    );
    // Not committed yet: nothing to be stale against.
    expect(withChange((f) => Object.assign(f, { today: "2030-01-01", lastChanged: () => null }))).toEqual([]);
  });

  test("decisions: a current document may not link a superseded decision, and an area may not list it", () => {
    const old = "docs/decisions/0001-deterministic-governance.md";
    const problems = withChange((f) => {
      f.corpus = f.corpus.map((d) =>
        d.path === old ? { ...d, text: d.text.replace("Status: accepted.", "Status: superseded by [0008](0008-agent-hooks-from-the-harness.md).") } : d,
      );
    });
    expect(problems).toContain('docs/decisions/0008-agent-hooks-from-the-harness.md: must say "Supersedes [0001](…)" because 0001 names it as its successor');
    expect(problems).toContain(`area security: ${old} is superseded; list the decision that replaced it`);
    expect(problems.some((p) => p.startsWith("CLAUDE.md links docs/decisions/0001-deterministic-governance.md, which is superseded"))).toBe(true);
    // Records and other decisions may keep citing it.
    expect(problems.some((p) => p.startsWith("docs/reports/") || p.startsWith("docs/decisions/0002"))).toBe(false);
  });
});

describe("decision records", () => {
  const decision = (n: string, status: string, extra = "") => doc(`docs/decisions/${n}-title.md`, `# ${n} — Title\n\n${status}\n\n${extra}\n`);
  test("accepted and correctly superseded records pass", () => {
    const { decisions, problems } = checkDecisions([
      decision("0001", "Status: superseded by [0002](0002-title.md)."),
      decision("0002", "Status: accepted.", "Supersedes [0001](0001-title.md)."),
      decision("0003", "Status: withdrawn."),
    ]);
    expect(problems).toEqual([]);
    expect(decisions.map((d) => d.status)).toEqual(["superseded", "accepted", "withdrawn"]);
  });
  test("a missing or malformed status, a wrong heading, a bad name", () => {
    expect(checkDecisions([decision("0001", "Status: maybe.")]).problems[0]).toContain("needs one line");
    expect(checkDecisions([doc("docs/decisions/0001-title.md", "# 0002 — Title\n\nStatus: accepted.\n")]).problems[0]).toContain(
      'the heading must be "# 0001 — <title>"',
    );
    expect(checkDecisions([doc("docs/decisions/first.md", "# First\n\nStatus: accepted.\n")]).problems[0]).toContain("NNNN-kebab-title.md");
  });
  test("numbers are contiguous and unique", () => {
    expect(checkDecisions([decision("0001", "Status: accepted."), decision("0003", "Status: accepted.")]).problems).toContain(
      "decision 0002 is missing: numbers are contiguous and never reused",
    );
    const twice = checkDecisions([decision("0001", "Status: accepted."), doc("docs/decisions/0001-other.md", "# 0001 — Other\n\nStatus: accepted.\n")]);
    expect(twice.problems).toContain("decision number 0001 is used twice");
  });
  test("supersession is declared both ways, forward in time, by an existing record that still holds", () => {
    const superseded = "Status: superseded by [0002](0002-title.md).";
    expect(checkDecisions([decision("0001", superseded), decision("0002", "Status: accepted.")]).problems[0]).toContain('must say "Supersedes [0001](…)"');
    expect(checkDecisions([decision("0001", superseded)]).problems.join("\n")).toContain("which is not a decision");
    expect(checkDecisions([decision("0001", superseded), decision("0002", "Status: withdrawn.", "Supersedes [0001](0001-title.md).")]).problems).toContain(
      "docs/decisions/0001-title.md: superseded by 0002, which is withdrawn",
    );
    expect(
      checkDecisions([
        decision("0001", "Status: accepted.", "Supersedes [0002](0002-title.md)."),
        decision("0002", "Status: superseded by [0001](0001-title.md)."),
      ]).problems,
    ).toContain("docs/decisions/0002-title.md: a decision is superseded by a later one, not by 0001");
    expect(checkDecisions([decision("0001", "Status: superseded by [0002](0003-title.md).")]).problems).toContain(
      "docs/decisions/0001-title.md: the status names 0002 but links 0003-title.md",
    );
  });
});

describe("duplicates", () => {
  const paragraph = "This paragraph explains one thing at length so that it counts as narrative. ".repeat(5);
  test("a title used twice, a copied document, a paragraph kept in two places", () => {
    expect(checkDuplicates([doc("a.md", "# Same\n\nOne.\n"), doc("b.md", "# same\n\nTwo.\n")], [])).toEqual(['duplicate title "same": a.md, b.md']);
    expect(checkDuplicates([doc("a.md", "# A\n\nText.\n"), doc("b.md", "# A\n\nText.\n")], [])).toContain("identical documents: a.md, b.md");
    const copied = checkDuplicates([doc("a.md", `# A\n\n${paragraph}\n`), doc("b.md", `# B\n\n${paragraph}\n`)], []);
    expect(copied.length).toBe(1);
    expect(copied[0]).toContain("the same paragraph is kept in a.md, b.md");
  });
  test("code, tables, HTML and short paragraphs are not narrative", () => {
    const code = `\`\`\`sh\n${paragraph}\n\`\`\``;
    const table = `| ${paragraph} |`;
    const html = `<p>${paragraph}</p>`;
    for (const block of [code, table, html, "Short sentence."])
      expect(checkDuplicates([doc("a.md", `# A\n\n${block}\n`), doc("b.md", `# B\n\n${block}\n`)], [])).toEqual([]);
  });
  test("an accepted duplicate needs every copy under its paths, and an acceptance that matches nothing is an error", () => {
    const docs = [doc("x/a.md", `# A\n\n${paragraph}\n`), doc("x/b.md", `# B\n\n${paragraph}\n`)];
    const reason = "Each page is read alone by a different reader.";
    expect(checkDuplicates(docs, [{ paths: ["x/"], reason }])).toEqual([]);
    expect(checkDuplicates(docs, [{ paths: ["x/a.md"], reason }]).length).toBe(2);
    expect(checkDuplicates([docs[0] as CorpusDocument], [{ paths: ["x/"], reason }])).toEqual(["duplicates.accepted x/ matches no duplicate: remove it"]);
  });
});

describe("report placement", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");
  test("a report written under evidence/ is refused: no search would find it", () => {
    expect(checkReportPlacement([{ path: "evidence/docs-dx-002/README.md", text: lines(EVIDENCE_INDEX_MAX_LINES + 1) }])).toEqual([
      `evidence/docs-dx-002/README.md: ${EVIDENCE_INDEX_MAX_LINES + 1} lines; a report belongs in docs/reports/docs-dx-002.md (indexed), and this README only lists the raw evidence (at most ${EVIDENCE_INDEX_MAX_LINES} lines)`,
    ]);
  });
  test("an index of raw evidence, benchmark READMEs and deeper files pass; blank lines do not count", () => {
    expect(
      checkReportPlacement([
        { path: "evidence/x-001/README.md", text: `${lines(EVIDENCE_INDEX_MAX_LINES)}\n\n\n\n` },
        { path: "evidence/benchmarks/README.md", text: lines(200) },
        { path: "evidence/benchmarks/e2e/README.md", text: lines(200) },
        { path: "evidence/x-001/run/README.md", text: lines(200) },
      ]),
    ).toEqual([]);
  });
  test("every initiative README in this repository is an index, not a report", () => {
    expect(CHECKS.knowledge).toBeDefined();
    const files = ["evidence/docs-dx-002/README.md", "evidence/docs-ts-001/README.md", "evidence/consumer-slim-001/README.md"]
      .filter((f) => existsSync(path.join(import.meta.dirname, "..", "..", f)))
      .map((f) => ({ path: f, text: readFileSync(path.join(import.meta.dirname, "..", "..", f), "utf8") }));
    expect(files.length).toBe(3);
    expect(checkReportPlacement(files)).toEqual([]);
  });
});
