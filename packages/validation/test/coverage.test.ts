/**
 * Required analyzer coverage (issue #122, part B): a required analyzer that
 * is not configured, absent from a graph, or unavailable never yields `pass` — whatever the mode,
 * the staged set, or where the graph came from.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { type Analyzer, AnalyzerUnavailable } from "../src/analyzers.ts";
import { exportArchitectureGraph, runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Mode, type Report } from "../src/contracts.ts";
import type { AnalyzerLoader } from "../src/engine.ts";
import { type DependencyGraph, GRAPH_SCHEMA } from "../src/graph.ts";
import { runHygiene } from "../src/hygiene.ts";
import { PolicyError, parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import type { StagedChange } from "../src/repository.ts";
import { type Fixture, fixture } from "./fixtures.ts";

const fixtures: Fixture[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});
const tree = (files: Record<string, string>): Fixture => {
  const fx = fixture(files);
  fixtures.push(fx);
  return fx;
};

// The reported shape, sanitized: a Go kernel that must not reach database/sql.
const ADOPTION = {
  "go.mod": "module example.com/adoption\n\ngo 1.24\n",
  "internal/kernel/store.go": 'package kernel\n\nimport "database/sql"\n\nvar _ = sql.Open\n',
  "web/app.ts": 'export const app = "x";\n',
  "README.md": "docs\n",
};
const RESTRICT_SQL = {
  id: "kernel-no-sql",
  type: "restricted-dependency",
  severity: "error",
  from: ["internal/kernel/**"],
  packages: ["database/sql"],
};
const architecturePolicy = (over: object = {}) => ({
  schema: "comforge-architecture-policy/v1",
  domains: [{ id: "kernel", root: "internal/kernel", description: "pure kernel" }],
  rules: [RESTRICT_SQL],
  ...over,
});
const load = (policy: object) =>
  parseArchitecturePolicy(JSON.stringify(policy), "comforge.architecture.json");

async function architecture(
  files: Record<string, string>,
  policy: object,
  options: {
    mode?: Mode;
    staged?: StagedChange[];
    graph?: DependencyGraph;
    loader?: AnalyzerLoader;
  } = {},
): Promise<Report> {
  const fx = tree(files);
  return runArchitecture({
    repo: fx.repo(options.staged ? { staged: options.staged } : {}),
    loaded: load(policy),
    mode: options.mode ?? "validate",
    ...(options.graph && { graph: options.graph }),
    ...(options.loader && { loadAnalyzer: options.loader }),
  });
}
const verdict = (r: Report) => [r.outcome, exitStatus(r)];

describe("required analyzer coverage is computed from the policy, not from graph records", () => {
  test("the reported defect: require go, analyzers {} and a forbidden import is incomplete, never pass", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({ analyzers: {}, coverage: { require: ["go"] } }),
    );
    expect(verdict(r)).toEqual(["incomplete", 4]);
    expect(r.reasons).toEqual([
      'required analyzer go is not configured: coverage.require lists "go" but analyzers.go is absent, so no go file was analyzed — add "analyzers": { "go": {} } to the policy, or remove "go" from coverage.require',
    ]);
    expect(r.coverage).toEqual([
      {
        analyzer: "go",
        language: "go",
        status: "missing",
        reason: "not configured in analyzers.go",
        files: 0,
        parsed: 0,
        failed: 0,
        edges: 0,
        unresolved: 0,
        unsupported: 0,
      },
    ]);
  });

  test("with go configured, the same policy fails on the forbidden import", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({ analyzers: { go: {} }, coverage: { require: ["go"] } }),
    );
    expect(verdict(r)).toEqual(["fail", 1]);
    expect(r.findings.map((f) => `${f.rule} ${f.path}:${f.line}`)).toEqual([
      "kernel-no-sql internal/kernel/store.go:3",
    ]);
  });

  for (const id of ["rust", "typescript"] as const)
    test(`require ${id} without analyzers.${id} is incomplete (each analyzer individually)`, async () => {
      const r = await architecture(
        ADOPTION,
        architecturePolicy({ analyzers: { go: {} }, coverage: { require: [id] }, rules: [] }),
      );
      expect(verdict(r)).toEqual(["incomplete", 4]);
      expect(r.reasons.some((x) => x.startsWith(`required analyzer ${id} is not configured`))).toBe(
        true,
      );
      expect(r.coverage?.find((c) => c.analyzer === id)?.status).toBe("missing");
    });

  test("partial mixed configuration: every missing required analyzer is named", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({
        analyzers: { typescript: { extensions: [".ts"] } },
        coverage: { require: ["typescript", "go", "rust"] },
      }),
    );
    expect(r.outcome).toBe("incomplete");
    expect(r.coverage?.map((c) => [c.analyzer, c.status])).toEqual([
      ["go", "missing"],
      ["rust", "missing"],
      ["typescript", "complete"],
    ]);
  });

  test("error findings take precedence over incompleteness, which is still listed", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({ analyzers: { go: {} }, coverage: { require: ["go", "rust"] } }),
    );
    expect(verdict(r)).toEqual(["fail", 1]);
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toStartWith("required analyzer rust is not configured");
  });

  test("an absent grammar or a failed parser initialization is incomplete", async () => {
    const absent: AnalyzerLoader = async (id) => {
      throw new AnalyzerUnavailable(id, `the ${id} grammar could not be read`);
    };
    const failing: AnalyzerLoader = async (id) =>
      ({
        id,
        language: id,
        extensions: [".go"],
        analyze: async () => {
          throw new AnalyzerUnavailable(id, "the Go grammar could not be loaded: abi mismatch");
        },
      }) as Analyzer;
    const policy = architecturePolicy({ analyzers: { go: {} } });
    for (const loader of [absent, failing]) {
      const r = await architecture(ADOPTION, policy, { loader });
      expect(verdict(r)).toEqual(["incomplete", 4]);
      expect(r.coverage?.map((c) => [c.analyzer, c.status])).toEqual([["go", "unavailable"]]);
    }
  });

  test("a graph limit is incomplete even when parse failures are ignored", async () => {
    const limited: AnalyzerLoader = async () =>
      ({
        id: "go",
        language: "go",
        extensions: [".go"],
        analyze: async () => ({
          schema: GRAPH_SCHEMA,
          analyzers: [{ id: "go", language: "go", status: "partial" }],
          files: [],
          edges: [],
          diagnostics: [
            { analyzer: "go", kind: "limit", message: "the graph reached 2000000 edges" },
          ],
        }),
      }) as Analyzer;
    const r = await architecture(
      ADOPTION,
      architecturePolicy({ analyzers: { go: {} }, coverage: { parseFailures: "ignore" } }),
      { loader: limited },
    );
    expect(r.outcome).toBe("incomplete");
    expect(r.reasons).toEqual(["go: the graph reached 2000000 edges"]);
  });

  test("malformed source of a required analyzer is incomplete by default", async () => {
    const r = await architecture(
      { ...ADOPTION, "internal/kernel/broken.go": "package kernel\nfunc (\n" },
      architecturePolicy({ analyzers: { go: {} }, rules: [] }),
    );
    expect(r.outcome).toBe("incomplete");
    expect(r.reasons).toEqual(["1 parse failures"]);
  });

  test("a legitimately empty scope passes, but never claims scanned coverage", async () => {
    const r = await architecture(
      { "README.md": "docs\n", "internal/kernel/.keep": "" },
      architecturePolicy({ analyzers: { go: {} }, coverage: { require: ["go"] }, rules: [] }),
    );
    expect(verdict(r)).toEqual(["pass", 0]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.files])).toEqual([
      ["go", "complete", 0],
    ]);
    expect(r.findings.map((f) => [f.rule, f.severity])).toEqual([
      ["coverage/empty-required-analyzer", "warning"],
    ]);
    // An implicitly required (merely configured) analyzer keeps its earlier output.
    const implicit = await architecture(
      { "README.md": "docs\n", "internal/kernel/.keep": "" },
      architecturePolicy({ analyzers: { go: {} }, rules: [] }),
    );
    expect([implicit.outcome, implicit.findings]).toEqual(["pass", []]);
  });

  test("an explicit empty require list requires nothing", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({
        analyzers: { go: {} },
        coverage: { require: [] },
        rules: [],
      }),
      {
        loader: async (id) => {
          throw new AnalyzerUnavailable(id, "not installed");
        },
      },
    );
    expect(r.outcome).toBe("pass");
  });

  test("duplicate and unknown analyzer ids are policy errors (exit 2 at the CLI)", () => {
    for (const require of [["go", "go"], ["golang"]])
      expect(() => load(architecturePolicy({ coverage: { require } }))).toThrow(PolicyError);
  });
});

describe("check cannot skip a missing required analyzer", () => {
  const policy = architecturePolicy({ analyzers: {}, coverage: { require: ["go"] } });
  test("an irrelevant staged change still reports the policy fault", async () => {
    const r = await architecture(ADOPTION, policy, {
      mode: "check",
      staged: [{ path: "README.md", status: "M" }],
    });
    expect(verdict(r)).toEqual(["incomplete", 4]);
  });

  test("a relevant staged change is incomplete", async () => {
    const r = await architecture(ADOPTION, policy, {
      mode: "check",
      staged: [{ path: "internal/kernel/store.go", status: "M" }],
    });
    expect(verdict(r)).toEqual(["incomplete", 4]);
  });

  test("staging the policy change that deletes the analyzer configuration is incomplete", async () => {
    const r = await architecture(ADOPTION, policy, {
      mode: "check",
      staged: [{ path: "comforge.architecture.json", status: "M" }],
    });
    expect(r.outcome).toBe("incomplete");
  });

  test("a complete policy still skips an irrelevant change", async () => {
    const r = await architecture(
      ADOPTION,
      architecturePolicy({ analyzers: { go: {} }, coverage: { require: ["go"] } }),
      { mode: "check", staged: [{ path: "README.md", status: "M" }] },
    );
    expect(verdict(r)).toEqual(["skipped", 0]);
  });

  test("plan reports it too, with exit 4", async () => {
    const r = await architecture(ADOPTION, policy, { mode: "plan" });
    expect(verdict(r)).toEqual(["incomplete", 4]);
  });
});

describe("a supplied graph cannot provide or hide required coverage", () => {
  const trusted = {
    graphImport: {
      trustedProducers: [{ producer: "@comforge/validation", reason: "CI artifact" }],
    },
  };
  test("a graph exported without the required analyzer is incomplete", async () => {
    const fx = tree(ADOPTION);
    const tsOnly = load(
      architecturePolicy({ ...trusted, analyzers: { typescript: { extensions: [".ts"] } } }),
    );
    const graph = await exportArchitectureGraph(fx.repo(), tsOnly);
    const goPolicy = load(
      architecturePolicy({ ...trusted, analyzers: { go: {} }, coverage: { require: ["go"] } }),
    );
    const r = await runArchitecture({ repo: fx.repo(), loaded: goPolicy, mode: "validate", graph });
    expect(r.outcome).toBe("incomplete");
    expect(r.coverage?.find((c) => c.analyzer === "go")?.status).toBe("missing");
    expect(r.reasons).toContain(
      "required analyzer go is configured but the graph declares no go analyzer, so its files were not analyzed",
    );
  });

  test("a graph carrying go facts cannot stand in for a policy that does not configure go", async () => {
    const fx = tree(ADOPTION);
    const withGo = load(architecturePolicy({ ...trusted, analyzers: { go: {} } }));
    const graph = await exportArchitectureGraph(fx.repo(), withGo);
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: load(
        architecturePolicy({ ...trusted, analyzers: {}, coverage: { require: ["go"] } }),
      ),
      mode: "validate",
      graph,
    });
    expect(r.outcome).not.toBe("pass");
    expect(r.reasons.some((x) => x.startsWith("required analyzer go is not configured"))).toBe(
      true,
    );
  });

  test("a stale graph (a file changed after export) is incomplete", async () => {
    const fx = tree(ADOPTION);
    const loaded = load(architecturePolicy({ ...trusted, analyzers: { go: {} }, rules: [] }));
    const graph = await exportArchitectureGraph(fx.repo(), loaded);
    fx.write("internal/kernel/store.go", 'package kernel\n\nimport "os"\n\nvar _ = os.Args\n');
    const r = await runArchitecture({ repo: fx.repo(), loaded, mode: "validate", graph });
    expect(r.outcome).toBe("incomplete");
    expect(r.reasons.some((x) => x.includes("stale graph"))).toBe(true);
  });
});

describe("hygiene shares the coverage contract", () => {
  const hygiene = (
    files: Record<string, string>,
    policy: object,
    mode: Mode,
    staged?: StagedChange[],
  ) => {
    const fx = tree(files);
    return runHygiene({
      repo: fx.repo(staged ? { staged } : {}),
      loaded: parseHygienePolicy(
        JSON.stringify({ schema: "comforge-hygiene-policy/v1", ...policy }),
        "comforge.hygiene.json",
      ),
      mode,
    });
  };
  const missingGo = { analyzers: {}, coverage: { require: ["go"] }, rules: [] };

  test("a required analyzer the policy does not configure is incomplete, even with no import rule", async () => {
    const r = await hygiene(ADOPTION, missingGo, "validate");
    expect(verdict(r)).toEqual(["incomplete", 4]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status])).toEqual([["go", "missing"]]);
  });

  test("check with relevantPaths that nothing staged matches does not skip it", async () => {
    const r = await hygiene(ADOPTION, { ...missingGo, relevantPaths: ["docs/**"] }, "check", [
      { path: "README.md", status: "M" },
    ]);
    expect(verdict(r)).toEqual(["incomplete", 4]);
  });

  test("an import rule over the required analyzer's files fails on the forbidden import", async () => {
    const r = await hygiene(
      ADOPTION,
      {
        analyzers: { go: {} },
        coverage: { require: ["go"] },
        rules: [
          {
            id: "no-sql",
            type: "import-restriction",
            severity: "error",
            from: ["internal/**"],
            specifier: { regex: "^database/sql$" },
          },
        ],
      },
      "validate",
    );
    expect(verdict(r)).toEqual(["fail", 1]);
  });

  test("a policy with no coverage section keeps its earlier output", async () => {
    const r = await hygiene(ADOPTION, { rules: [] }, "validate");
    expect([r.outcome, r.coverage]).toEqual(["pass", undefined]);
  });
});

describe("independent review reproductions", () => {
  test("review S6: hygiene loads an explicitly required analyzer no import rule needs, so an unavailable one is incomplete", async () => {
    const unavailable: AnalyzerLoader = async (id) => {
      throw new AnalyzerUnavailable(id, `the ${id} grammar could not be read`);
    };
    for (const mode of ["validate", "check"] as const) {
      const fx = tree(ADOPTION);
      const r = await runHygiene({
        repo: fx.repo(mode === "check" ? { staged: [{ path: "README.md", status: "M" }] } : {}),
        loaded: parseHygienePolicy(
          JSON.stringify({
            schema: "comforge-hygiene-policy/v1",
            analyzers: { go: {} },
            coverage: { require: ["go"] },
            rules: [],
          }),
          "comforge.hygiene.json",
        ),
        mode,
        loadAnalyzer: unavailable,
      });
      expect([mode, r.outcome, exitStatus(r)]).toEqual([mode, "incomplete", 4]);
    }
  });

  test("hygiene: an available required analyzer that analyzed nothing passes without the empty-scope warning", async () => {
    const fx = tree(ADOPTION);
    const r = await runHygiene({
      repo: fx.repo(),
      loaded: parseHygienePolicy(
        JSON.stringify({
          schema: "comforge-hygiene-policy/v1",
          analyzers: { go: {} },
          coverage: { require: ["go"] },
          rules: [],
        }),
        "comforge.hygiene.json",
      ),
      mode: "validate",
    });
    expect([r.outcome, r.findings]).toEqual(["pass", []]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.files])).toEqual([
      ["go", "complete", 0],
    ]);
  });
});
