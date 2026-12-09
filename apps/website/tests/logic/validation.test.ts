import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzerLanguages,
  caseProblems,
  evaluateCase,
  loadCases,
  publishedAnalyzers,
  recordGraph,
} from "../../lib/validationDemo";
import { generateValidation, REPO, SITE } from "../../scripts/sync";

const DATA = path.join(SITE, "data", "validation");
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
const cases = loadCases(DATA);

describe("homepage validation demo", () => {
  it("covers an allowed, a forbidden and an incomplete case for each published language", () => {
    const published = new Set(publishedAnalyzers());
    for (const lang of ["typescript", "rust"]) {
      expect(published.has(lang)).toBe(true);
      expect(
        cases
          .filter((c) => c.language === lang)
          .map((c) => c.kind)
          .sort(),
      ).toEqual(["allowed", "forbidden", "incomplete"]);
    }
    // No case for a language the published engine does not analyze.
    expect(cases.every((c) => published.has(c.language))).toBe(true);
  });

  it.each(
    cases.filter((c) => c.language !== "rust" || hasCargo).map((c) => [c.id, c]),
  )("%s: the published analyzers re-record the committed graph exactly", async (_id, spec) => {
    const recorded = await recordGraph(path.join(DATA, spec.id));
    const committed = JSON.parse(readFileSync(path.join(DATA, `${spec.id}.graph.json`), "utf8"));
    expect(recorded).toEqual(committed);
  });

  it.each(
    cases.map((c) => [c.id, c]),
  )("%s: the published engine's verdict on the recorded graph is the expected one", async (_id, spec) => {
    const r = await evaluateCase(DATA, spec);
    expect(caseProblems(r)).toEqual([]);
    expect([r.outcome, r.exit]).toEqual([spec.expected.outcome, spec.expected.exit]);
    if (spec.kind === "forbidden")
      expect(r.findings.map((f) => f.rule)).toEqual(["layer-dependencies"]);
    if (spec.kind === "incomplete") expect(r.reasons).toEqual(["1 unresolved imports"]);
  });

  it("refuses a fixture changed without re-recording its graph", async () => {
    const spec = cases[0] as (typeof cases)[number];
    const r = await evaluateCase(DATA, spec);
    const stale = {
      ...r,
      outcome: "incomplete",
      exit: 4,
      reasons: [
        "1 listed file(s) differ from the working tree or are missing (stale graph): src/api/widgets.ts",
      ],
    };
    expect(caseProblems(stale).length).toBe(2);
  });

  it("derives each language's state from the published package and the source, never by hand", () => {
    const states = Object.fromEntries(
      analyzerLanguages(REPO, "0.5.0").map((l) => [l.id, l.status]),
    );
    const published = new Set(publishedAnalyzers());
    expect(states.typescript).toBe("published");
    expect(states.rust).toBe("published");
    // Go is in the repository's source; it is "published" only once the pinned release accepts it.
    expect(states.go).toBe(published.has("go") ? "published" : "implemented");
  });

  it("pins the newest recorded release and produces no build problem", async () => {
    const { problems, content } = await generateValidation();
    expect(problems).toEqual([]);
    const data = JSON.parse(content);
    expect(data.cases).toHaveLength(cases.length);
  });
});
