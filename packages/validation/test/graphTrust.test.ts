import { afterAll, describe, expect, test } from "bun:test";
import { exportArchitectureGraph, runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report, VALIDATION_VERSION } from "../src/contracts.ts";
import { type DependencyGraph, GRAPH_SCHEMA, parseGraph } from "../src/graph.ts";
import { SELF_PRODUCER } from "../src/graphTrust.ts";
import { runHygiene } from "../src/hygiene.ts";
import { parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import { fixture } from "./fixtures.ts";

// A supplied graph (`--graph`) proves only its shape. These cases are schema-valid graphs that
// lie by omission, are stale, inconsistent or claim coverage they do not have: none may produce an
// authoritative clean result. A graph the engine exported, supplied back under a reviewed trust
// policy, is accepted and gives the same verdict as analyzing the repository.

const fx = fixture({
  "src/a/x.ts": 'import { y } from "../b/y";\nexport const x = y;\n',
  "src/b/y.ts": "export const y = 1;\n",
  "src/b/z.ts": 'import { x } from "../a/x";\nexport const z = x;\n',
});
afterAll(() => fx.cleanup());

const POLICY = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"] } },
  domains: [
    { id: "a", root: "src/a", description: "A.", mayImport: ["b"] },
    { id: "b", root: "src/b", description: "B.", mayImport: [] },
  ],
  rules: [{ id: "deps", type: "domain-dependencies", severity: "error" }],
};
const TRUST = {
  trustedProducers: [
    { producer: SELF_PRODUCER, reason: "graphs exported by this package in our own CI" },
  ],
};
const policy = (extra: Record<string, unknown> = {}) =>
  parseArchitecturePolicy(JSON.stringify({ ...POLICY, ...extra }), "comforge.architecture.json");
const supply = (graph: DependencyGraph, extra: Record<string, unknown> = { graphImport: TRUST }) =>
  runArchitecture({
    repo: fx.repo(),
    loaded: policy(extra),
    mode: "validate",
    graph: parseGraph(graph),
  });
const verdict = (r: Report) => ({
  outcome: r.outcome,
  exit: exitStatus(r),
  errors: r.summary.errors,
});

describe("graph import", async () => {
  const analyzed = await runArchitecture({ repo: fx.repo(), loaded: policy(), mode: "validate" });
  const exported = await exportArchitectureGraph(fx.repo(), policy({ graphImport: TRUST }));
  const clone = (): DependencyGraph => structuredClone(exported);

  test("the analyzed result: b -> a is a forbidden edge", () => {
    expect(verdict(analyzed)).toEqual({ outcome: "fail", exit: 1, errors: 1 });
  });

  test("an exported graph carries provenance and a digest per file", () => {
    expect(exported.provenance).toMatchObject({
      producer: SELF_PRODUCER,
      producerVersion: VALIDATION_VERSION,
    });
    expect(exported.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256 ?? ""))).toBe(true);
  });

  test("legitimate: an exported graph supplied back under a trust policy gives the analyzed verdict", async () => {
    const r = await supply(clone());
    expect([r.outcome, r.reasons, r.findings]).toEqual([analyzed.outcome, [], analyzed.findings]);
  });

  test("legitimate, fixed tree: a trusted, bound, complete graph with no violation passes", async () => {
    const g = clone();
    g.edges = g.edges.filter((e) => e.from !== "src/b/z.ts");
    const f = fixture({
      "src/a/x.ts": 'import { y } from "../b/y";\nexport const x = y;\n',
      "src/b/y.ts": "export const y = 1;\n",
    });
    try {
      const fixedGraph = await exportArchitectureGraph(f.repo(), policy({ graphImport: TRUST }));
      const r = await runArchitecture({
        repo: f.repo(),
        loaded: policy({ graphImport: TRUST }),
        mode: "validate",
        graph: parseGraph(fixedGraph),
      });
      expect([r.outcome, r.reasons]).toEqual(["pass", []]);
    } finally {
      f.cleanup();
    }
  });

  test("an untrusted producer is diagnostic only: never pass, even when everything else checks", async () => {
    const f = fixture({ "src/a/x.ts": "export const x = 1;\n" });
    try {
      const g = await exportArchitectureGraph(f.repo(), policy());
      const r = await runArchitecture({
        repo: f.repo(),
        loaded: policy(),
        mode: "validate",
        graph: parseGraph(g),
      });
      expect(verdict(r)).toEqual({ outcome: "incomplete", exit: 4, errors: 0 });
      expect(r.reasons).toEqual([
        `the supplied graph's producer (${SELF_PRODUCER}) is not trusted by the policy (graphImport.trustedProducers): its facts are diagnostic, not authoritative`,
      ]);
    } finally {
      f.cleanup();
    }
  });

  test("an empty graph that claims complete coverage is incomplete, not clean", async () => {
    const empty: DependencyGraph = {
      schema: GRAPH_SCHEMA,
      provenance: { producer: SELF_PRODUCER },
      analyzers: [{ id: "typescript", language: "typescript", status: "complete" }],
      files: [],
      edges: [],
      diagnostics: [],
    };
    const r = await supply(empty);
    expect(verdict(r)).toEqual({ outcome: "incomplete", exit: 4, errors: 0 });
    expect(r.reasons).toEqual([
      "the supplied graph omits 3 relevant file(s): src/a/x.ts, src/b/y.ts, src/b/z.ts",
    ]);
  });

  test("a partial graph that drops the file carrying the violation is incomplete", async () => {
    const g = clone();
    g.files = g.files.filter((f) => f.path !== "src/b/z.ts");
    g.edges = g.edges.filter((e) => e.from !== "src/b/z.ts");
    const r = await supply(g);
    expect(verdict(r)).toEqual({ outcome: "incomplete", exit: 4, errors: 0 });
    expect(r.reasons).toEqual(["the supplied graph omits 1 relevant file(s): src/b/z.ts"]);
  });

  test("a stale graph (source changed after export) is incomplete", async () => {
    const f = fixture({
      "src/a/x.ts": "export const x = 1;\n",
      "src/b/y.ts": "export const y = 1;\n",
    });
    try {
      const g = await exportArchitectureGraph(f.repo(), policy({ graphImport: TRUST }));
      f.write("src/b/y.ts", 'import { x } from "../a/x";\nexport const y = x;\n');
      const r = await runArchitecture({
        repo: f.repo(),
        loaded: policy({ graphImport: TRUST }),
        mode: "validate",
        graph: parseGraph(g),
      });
      expect(verdict(r)).toEqual({ outcome: "incomplete", exit: 4, errors: 0 });
      expect(r.reasons).toEqual([
        "1 listed file(s) differ from the working tree or are missing (stale graph): src/b/y.ts",
      ]);
    } finally {
      f.cleanup();
    }
  });

  test("a graph without digests cannot prove freshness", async () => {
    const g = clone();
    g.files = g.files.map(({ sha256: _, ...f }) => f);
    const r = await supply(g);
    expect(r.outcome).toBe("fail"); // its error finding still counts
    expect(r.reasons).toEqual([
      "3 listed file(s) carry no content digest, so freshness cannot be verified: src/a/x.ts, src/b/y.ts, src/b/z.ts",
    ]);
  });

  test("dangling and inconsistent edges are refused as evidence", async () => {
    const g = clone();
    g.edges.push(
      {
        from: "src/a/x.ts",
        to: "src/b/ghost.ts",
        specifier: "../b/ghost",
        kind: "runtime",
        relation: "import",
        resolution: "resolved",
        analyzer: "typescript",
      },
      {
        from: "src/c/unlisted.ts",
        specifier: "x",
        kind: "runtime",
        relation: "import",
        resolution: "external",
        analyzer: "typescript",
      },
    );
    const r = await supply(g);
    expect(r.reasons).toEqual([
      "1 resolved edge(s) point at files that do not exist: src/a/x.ts -> src/b/ghost.ts",
      "edges start at 1 file(s) the graph does not list: src/c/unlisted.ts",
    ]);
  });

  test("misleading coverage: an analyzer declared partial or files declared unparsed are incomplete", async () => {
    const g = clone();
    (g.analyzers[0] as { status: string }).status = "partial";
    (g.files[0] as { parsed: boolean }).parsed = false;
    const r = await supply(g);
    expect(r.reasons).toEqual([
      "the supplied graph declares analyzer typescript as partial",
      "the supplied graph lists 1 file(s) it did not parse: src/a/x.ts",
    ]);
  });

  test("a graph produced for a different policy is incomplete", async () => {
    const g = clone();
    g.provenance = { producer: SELF_PRODUCER, policyDigest: "0".repeat(64) };
    const r = await supply(g);
    expect(r.reasons).toEqual([
      "the supplied graph was produced for a different policy (provenance.policyDigest)",
    ]);
  });

  test("hygiene applies the same checks to a supplied graph", async () => {
    const hygiene = parseHygienePolicy(
      JSON.stringify({
        schema: "comforge-hygiene-policy/v1",
        analyzers: { typescript: { extensions: [".ts"] } },
        rules: [
          {
            id: "imports",
            type: "import-restriction",
            severity: "error",
            from: ["src/**"],
            targets: ["src/b/**"],
          },
        ],
      }),
      "comforge.hygiene.json",
    );
    const r = await runHygiene({
      repo: fx.repo(),
      loaded: hygiene,
      mode: "validate",
      graph: parseGraph({ ...clone(), files: [], edges: [] }),
    });
    expect(r.outcome).toBe("incomplete");
    expect(r.reasons).toContain(
      "the supplied graph omits 3 relevant file(s): src/a/x.ts, src/b/y.ts, src/b/z.ts",
    );
  });

  test("checks are deterministic and read-only", async () => {
    const g = clone();
    expect(await supply(g)).toEqual(await supply(g));
    expect(g).toEqual(exported);
  });
});
