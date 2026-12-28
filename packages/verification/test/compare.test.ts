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
  test("a rule that only warns is not asked, and one circle of packages may run through many files", () => {
    const warned = { ...forbidden, severity: "warning" };
    expect(compareReports(engine([warned]), oracle()).result).toBe("agree");
    expect(compareReports(engine([{ ...forbidden, severity: "error" }]), oracle()).result).toBe(
      "disagree",
    );
    const circle = (end: string) => {
      const files = [`p/x_${end}.go`, `q/y_${end}.go`];
      return { files, path: [...files, files[0] as string] };
    };
    const once = {
      type: "cycles",
      message: "file-level dependency cycle: p/x_linux.go -> q/y_linux.go -> p/x_linux.go",
    };
    const both = oracle({
      outcome: "counterexample",
      circles: [circle("linux"), circle("windows")],
    });
    expect(compareReports(engine([once], "fail"), both).result).toBe("agree");
    // Two rounds named once each, which on every system are one group of three packages.
    const named = (a: string, b: string) => ({
      type: "cycles",
      message: `file-level dependency cycle: ${a}/x_linux.go -> ${b}/x_linux.go -> ${a}/x_linux.go`,
    });
    const three = (end: string) => {
      const files = ["p", "q", "r"].map((d) => `${d}/x_${end}.go`);
      return { files, path: [...files, files[0] as string] };
    };
    const groups = oracle({
      outcome: "counterexample",
      circles: [three("linux"), three("windows")],
    });
    expect(compareReports(engine([named("p", "q"), named("q", "r")], "fail"), groups).result).toBe(
      "agree",
    );
    const other = { files: ["r/a.go", "s/b.go"], path: ["r/a.go", "s/b.go", "r/a.go"] };
    expect(
      compareReports(engine([once], "fail"), oracle({ circles: [circle("linux"), other] })).result,
    ).toBe("disagree");
  });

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
    ).toEqual(["2 unsupported imports"]);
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

  test("what a blind review found: each of these was called proved, or a disagreement, and was not", () => {
    const listed = (path: string, language = "typescript", more = {}) => ({
      path,
      language,
      analyzer: language,
      parsed: true,
      ...more,
    });
    const edge = (from: string, to: string | undefined, more = {}) => ({
      from,
      ...(to !== undefined && { to }),
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
      ...more,
    });
    const gapsOf = (graph: Partial<GraphFacts>, over = {}) => {
      const p = projectGraph(
        {
          analyzers: [{ id: "typescript", status: "complete" }],
          files: [listed("src/a/1.ts"), listed("src/b/1.ts")],
          edges: [],
          diagnostics: [],
          ...graph,
        },
        policy(over),
      );
      return p.ok ? p.input.gaps : p.unsupported;
    };
    // An importer that is not listed is a gap in whatever order the edges come, and whatever it imports.
    const into = edge("src/a/1.ts", "src/b/gen/x.ts");
    const outOf = edge("src/b/gen/x.ts", "src/b/1.ts");
    for (const edges of [
      [into, outOf],
      [outOf, into],
      [edge("src/b/gen/x.ts", undefined, { resolution: "external" })],
    ])
      expect(gapsOf({ edges })).toEqual(["1 files import something and are not listed"]);
    // A diagnostic about something unresolved counts where the existing engine counts it.
    const { coverage } = policy();
    const diagnostics = [{ kind: "unresolved", analyzer: "typescript" }];
    const counted = (unresolved: string, unsupported: string) =>
      gapsOf({ diagnostics }, { coverage: { ...coverage, unresolved, unsupported } }).length;
    expect([counted("warn", "incomplete"), counted("incomplete", "warn")]).toEqual([1, 0]);
    // One analyzer's parse failure does not explain why another one is partial.
    const partial = [
      { id: "typescript", status: "partial" },
      { id: "go", status: "partial" },
    ];
    const failed = [{ kind: "parse-error", analyzer: "go" }];
    const lenient = { coverage: { ...coverage, parseFailures: "warn" } };
    expect(gapsOf({ analyzers: partial, diagnostics: failed }, lenient)).toEqual([
      "analyzer typescript calls itself partial and does not say of what",
    ]);
    // One that says why, in whatever words, is counted under what it says.
    const why = [{ kind: "unresolved", analyzer: "typescript" }];
    expect(gapsOf({ analyzers: partial.slice(0, 1), diagnostics: why })).toEqual([]);
    // Facts of the wrong analyzer do not stand for Rust's, and a manifest that failed to parse counts.
    const files = [listed("src/a/1.rs", "rust")];
    const analyzers = [
      { id: "rust", status: "complete" },
      { id: "typescript", status: "complete", facts: ["qualified-paths"] },
    ];
    expect(gapsOf({ files, analyzers })[0]).toContain("Rust files without");
    const manifest = listed("go.mod", "go-mod", { parsed: false });
    const strict = { coverage: { ...coverage, parseFailures: "incomplete" } };
    expect(gapsOf({ files: [listed("src/a/1.ts"), manifest] }, strict)).toEqual([
      "1 parse failures",
    ]);
  });

  test("an exception for one import path does not excuse the same package by another path", () => {
    const file = (path: string) => ({ path, language: "go", analyzer: "go", parsed: true });
    const edge = (from: string, specifier: string) => ({
      from,
      to: "c/c.go",
      specifier,
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
    });
    const asked = (other: string, more: { from?: string; language?: string } = {}) =>
      projectGraph(
        {
          analyzers: [{ id: "go", status: "complete" }],
          files: [
            file("a/m.go"),
            { ...file(more.from ?? "a/n.go"), language: more.language ?? "go" },
            file("c/c.go"),
          ],
          edges: [edge("a/m.go", "ex.com/new"), edge(more.from ?? "a/n.go", other)],
          diagnostics: [],
        },
        policy({
          analyzers: { go: {} },
          domains: ["a", "c"].map((id) => ({ id, root: id, mayImport: [] })),
          rules: [
            {
              id: "domains",
              type: "domain-dependencies",
              exceptions: [{ fromDomain: "a", toFile: "ex.com/new" }],
            },
          ],
        }),
      );
    expect(asked("ex.com/new").ok).toBe(true);
    // Another language's import of the same file is another path too; another domain's is not asked about.
    expect(asked("../c/c.go", { from: "a/view.ts", language: "typescript" }).ok).toBe(false);
    expect(asked("ex.com/old", { from: "c/d.go" }).ok).toBe(true);
    const refused = asked("ex.com/old");
    expect(refused.ok ? [] : refused.unsupported).toEqual([
      "an exception for ex.com/new, whose files are imported by another path as well",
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
