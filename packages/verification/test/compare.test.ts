import { describe, expect, test } from "bun:test";
import {
  type Case,
  compareReports,
  type EngineReport,
  type GraphFacts,
  generateCase,
  type PolicyFacts,
  projectGraph,
  shrinkCase,
  type VerificationReport,
} from "../src/index.ts";

const oracle = (over: Partial<VerificationReport> = {}): VerificationReport =>
  ({
    model: "graph-policy/v1",
    outcome: "proved",
    reason: null,
    detail: "",
    states: 2,
    imports: [],
    circles: [],
    gaps: [],
    ...over,
  }) as VerificationReport;
const engine = (findings: EngineReport["findings"] = [], outcome = "pass"): EngineReport => ({
  outcome,
  findings,
});
const forbidden = {
  type: "domain-dependencies",
  path: "src/a/x.ts",
  message: 'imports "src/b/y.ts" (runtime import) — a -> b is not in a\'s mayImport. Domain a.',
};
const round = { type: "cycles", path: "p", message: "file-level dependency cycle: p -> q -> p" };
const imported = { from: "src/a/x.ts", to: "src/b/y.ts", fromDomain: "a", toDomain: "b" };

describe("comparing two answers", () => {
  test("agree on imports, circles and coverage", () => {
    expect(compareReports(engine(), oracle())).toEqual({ result: "agree", imports: 0, circles: 0 });
    const both = oracle({
      outcome: "counterexample",
      imports: [imported],
      circles: [{ files: ["p", "q"], path: ["p", "q", "p"] }],
    });
    expect(compareReports(engine([forbidden, round], "fail"), both)).toEqual({
      result: "agree",
      imports: 1,
      circles: 1,
    });
  });

  test("a finding that only one of them has is a disagreement, whichever it is", () => {
    const only = (e: EngineReport, o: VerificationReport) => {
      const r = compareReports(e, o);
      return r.result === "disagree"
        ? r.disagreements.map((d) => `${d.about} ${d.only}`)
        : r.result;
    };
    expect(only(engine([forbidden], "fail"), oracle())).toEqual(["import typescript"]);
    expect(only(engine(), oracle({ imports: [imported] }))).toEqual(["import oracle"]);
    expect(only(engine([round], "fail"), oracle())).toEqual(["circle typescript"]);
    expect(
      only(engine(), oracle({ circles: [{ files: ["p", "q"], path: ["p", "q", "p"] }] })),
    ).toEqual(["circle oracle"]);
    // One way round that lies in two groups is none.
    const split = [
      { files: ["p"], path: ["p", "p"] },
      { files: ["q"], path: ["q", "q"] },
    ];
    expect(only(engine([round], "fail"), oracle({ circles: split }))).toEqual([
      "circle typescript",
      "circle oracle",
      "circle oracle",
    ]);
    expect(only(engine(), oracle({ gaps: ["go"] }))).toEqual(["coverage oracle"]);
    expect(only(engine([], "incomplete"), oracle())).toEqual(["coverage typescript"]);
  });

  test("a finding that cannot be read is told, not skipped", () => {
    const r = compareReports(
      engine([{ ...forbidden, message: "imports something new" }], "fail"),
      oracle(),
    );
    expect(r).toMatchObject({ result: "disagree", disagreements: [{ about: "reading" }] });
  });

  test("what the oracle did not judge is not agreement", () => {
    for (const o of [
      oracle({ outcome: "error", reason: "timeout" }),
      oracle({ outcome: "unsupported" }),
      oracle({ outcome: "inconclusive", reason: "timeout", states: 0 }),
      oracle({ model: "policy-relaxation/v1" }),
    ])
      expect(compareReports(engine(), o).result).toBe("not-comparable");
  });
});

const facts = (n: number): GraphFacts => ({
  analyzers: [{ id: "typescript", status: "complete" }],
  files: Array.from({ length: n }, (_, i) => ({ path: `src/a/${i}.ts`, language: "typescript" })),
  edges: Array.from({ length: n - 1 }, (_, i) => ({
    from: `src/a/${i}.ts`,
    to: `src/a/${i + 1}.ts`,
    kind: "runtime",
    relation: "import",
    resolution: "resolved",
  })),
  diagnostics: [],
});
const policy = (over: Partial<PolicyFacts> = {}): PolicyFacts => ({
  domains: [{ id: "a", root: "src/a", mayImport: [] }],
  analyzers: { typescript: {} },
  coverage: {
    parseFailures: "incomplete",
    unresolved: "warn",
    unsupported: "warn",
    acknowledged: [],
  },
  rules: [{ id: "c", type: "cycles" }],
  ...over,
});

describe("what the oracle is given", () => {
  test("resolved edges between listed source files, and the names of the rules it does not cover", () => {
    const g = facts(3);
    const p = projectGraph(
      {
        ...g,
        files: [...g.files, { path: "Cargo.toml", language: "toml" }],
        edges: [
          ...g.edges,
          {
            from: "src/a/0.ts",
            to: "Cargo.toml",
            kind: "build",
            relation: "path",
            resolution: "resolved",
          },
          { from: "src/a/0.ts", kind: "runtime", relation: "import", resolution: "external" },
        ],
      },
      policy({
        rules: [
          { id: "c", type: "cycles" },
          { id: "own", type: "literal-ownership" },
        ],
      }),
    );
    expect(p).toMatchObject({
      ok: true,
      notCovered: ["own"],
      input: { files: ["src/a/0.ts", "src/a/1.ts", "src/a/2.ts"], edges: [0, 1, 0, 0, 1, 2, 0, 0] },
    });
  });

  test("a file that is imported and that no analyzer lists belongs to its domain; one that imports is a gap", () => {
    const g = facts(2);
    const to = (from: string, target: string) => ({
      from,
      to: target,
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
    });
    const p = projectGraph({ ...g, edges: [to("src/a/0.ts", "src/b/data.json")] }, policy());
    expect(p).toMatchObject({
      ok: true,
      input: {
        files: ["src/a/0.ts", "src/a/1.ts", "src/b/data.json"],
        edges: [0, 2, 0, 0],
        gaps: [],
      },
    });
    const q = projectGraph({ ...g, edges: [to("src/a/unlisted.ts", "src/a/0.ts")] }, policy());
    expect(q.ok && q.input.gaps).toEqual(["1 files import something and are not listed"]);
  });

  test("a rule that only warns is not asked, and is named", () => {
    const rules = [
      { id: "c", type: "cycles" },
      { id: "d", type: "domain-dependencies", severity: "warning" },
    ];
    expect(projectGraph(facts(2), policy({ rules }))).toMatchObject({
      ok: true,
      notCovered: ["d"],
      input: { domain_rule: false, cycle_rule: true },
    });
  });

  test("facts that an analyzer calls partial, unparsed or unsupported are gaps also without an edge", () => {
    const g = facts(2);
    const strict = policy({
      coverage: { ...policy().coverage, unsupported: "incomplete", unresolved: "incomplete" },
    });
    const gaps = (graph: GraphFacts) => {
      const p = projectGraph(graph, strict);
      return p.ok ? p.input.gaps : p.unsupported;
    };
    expect(
      gaps({ ...g, diagnostics: [{ kind: "unsupported-syntax" }, { kind: "unresolved" }] }),
    ).toEqual(["1 unresolved imports", "1 unsupported imports"]);
    expect(gaps({ ...g, files: g.files.map((f) => ({ ...f, parsed: false })) })).toEqual([
      "2 parse failures",
    ]);
    expect(gaps({ ...g, analyzers: [{ id: "typescript", status: "partial" }] })[0]).toContain(
      "calls itself partial",
    );
    expect(
      gaps({ ...g, files: [{ path: "src/a/0.rs", language: "rust" }], edges: [] })[0],
    ).toContain("Rust");
  });

  test("what it cannot judge exactly is refused by name", () => {
    const refused = (g: GraphFacts, p: PolicyFacts) => {
      const r = projectGraph(g, p);
      return r.ok ? [] : r.unsupported;
    };
    const g = facts(2);
    expect(refused(g, policy({ rules: [] }))[0]).toContain("no rule");
    expect(
      refused(
        g,
        policy({
          rules: [
            { id: "a", type: "cycles" },
            { id: "b", type: "cycles" },
          ],
        }),
      )[0],
    ).toContain("2 rules");
    expect(refused({ ...g, files: [...g.files, ...g.files] }, policy())[0]).toContain("twice");
    const d = { id: "a", root: "src/a", mayImport: [] };
    expect(refused(g, policy({ domains: [d, { ...d, id: "b" }] }))[0]).toContain("same root");
    expect(refused(g, policy({ domains: [{ ...d, root: "." }] }))[0]).toContain("whole repository");
    expect(refused(g, policy({ domains: [{ ...d, root: "src/a/" }] }))[0]).toContain("slash");
    const failed = { ...g, diagnostics: [{ kind: "parse-error" }] };
    expect(
      refused(failed, policy({ coverage: { ...policy().coverage, acknowledged: [{}] } }))[0],
    ).toContain("glob");
    expect(
      refused(failed, policy({ coverage: { ...policy().coverage, parseFailures: "error" } }))[0],
    ).toContain("errors");
  });

  test("a Go import reaches every file of its package, and an exception may name the package", () => {
    const file = (path: string) => ({ path, language: "go", parsed: true });
    const specifier = "example.com/m/src/b";
    const edge = (to: string) => ({
      from: "src/a/x.go",
      to,
      specifier,
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
    });
    const p = projectGraph(
      {
        analyzers: [{ id: "go", status: "complete" }],
        files: [file("src/a/x.go"), file("src/b/y.go"), file("src/b/z.go")],
        edges: [edge("src/b/y.go"), edge("src/b/z.go")],
        diagnostics: [],
      },
      policy({
        analyzers: { go: {} },
        coverage: { ...policy().coverage, require: ["go"] },
        rules: [
          {
            id: "domains",
            type: "domain-dependencies",
            exceptions: [{ fromDomain: "a", toFile: specifier }],
          },
        ],
      }),
    );
    if (!p.ok) throw new Error(p.unsupported.join());
    expect(p.input.exceptions.map((x) => x.to_file)).toEqual([
      specifier,
      "src/b/y.go",
      "src/b/z.go",
    ]);
  });

  test("missing facts become gaps", () => {
    const g = facts(2);
    const gaps = (graph: GraphFacts, over = {}) => {
      const p = projectGraph(graph, policy(over), { gaps: ["the graph is not trusted"] });
      return p.ok ? p.input.gaps : null;
    };
    expect(gaps({ ...g, diagnostics: [{ kind: "parse-error" }, { kind: "limit" }] })).toEqual([
      "the graph is not trusted",
      "1 parse failures",
      "1 analyzer limits were reached",
    ]);
  });
});

describe("shrinking", () => {
  test("finds the two edges that matter among many, the same way each time", async () => {
    const start: Case = { graph: facts(60), policy: policy() };
    const needs = async (c: Case) =>
      [7, 41].every((i) => c.graph.edges.some((e) => e.from === `src/a/${i}.ts`));
    const a = await shrinkCase(start, needs);
    const b = await shrinkCase(start, needs);
    expect(a.smallest.graph.edges.map((e) => e.from)).toEqual(["src/a/7.ts", "src/a/41.ts"]);
    expect(a.smallest.graph.files).toHaveLength(4);
    expect(b).toEqual(a);
  });

  test("stops at its limit with something that still disagrees", async () => {
    const r = await shrinkCase(
      { graph: facts(200), policy: policy() },
      async (c) => c.graph.edges.length >= 90,
      5,
    );
    expect(r.tries).toBe(5);
    expect(r.smallest.graph.edges.length).toBeGreaterThanOrEqual(90);
  });
});

test("a seed names one series of cases", () => {
  expect(generateCase(1, 2)).toEqual(generateCase(1, 2));
  expect(generateCase(1, 2)).not.toEqual(generateCase(2, 2));
});
