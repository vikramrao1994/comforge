import { afterAll, describe, expect, test } from "bun:test";
import { AnalyzerUnavailable } from "../src/analyzers.ts";
import { runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { domainOf } from "../src/domains.ts";
import { GRAPH_SCHEMA } from "../src/graph.ts";
import { parseArchitecturePolicy } from "../src/policy.ts";
import type { StagedChange } from "../src/repository.ts";
import { fixture } from "./fixtures.ts";

const fx = fixture({
  "src/a/allowed.ts": 'import { b } from "../b/b";\nexport const a = b;\n',
  "src/a/forbidden.ts": 'import { c } from "../c/c";\nexport const x = c;\n',
  "src/a/typeOnly.ts": 'import type { C } from "../c/c";\nexport type X = C;\n',
  "src/a/lazy.ts": 'export const f = () => import("../c/c");\n',
  "src/a/excepted.ts": 'import { c2 } from "../c/c2";\nexport const y = c2;\n',
  "src/b/b.ts": "export const b = 1;\n",
  "src/c/c.ts": "export const c = 1; export type C = number;\n",
  "src/c/c2.ts": "export const c2 = 1;\n",
  "src/schema.ts": 'import { b } from "./b/b";\nexport const s = b;\n',
  "src/cycle/p.ts": 'import { q } from "./q";\nexport const p = () => q;\n',
  "src/cycle/q.ts": 'import { p } from "./p";\nexport const q = () => p;\n',
  "src/cycle/r.ts": 'export const r = () => import("./s");\n',
  "src/cycle/s.ts": 'import { r } from "./r";\nexport const s = r;\n',
  "src/features/usesTests.ts":
    'import { helper } from "../../tests/helper";\nexport const h = helper;\n',
  "src/features/usesDb.ts": 'import { Database } from "bun:sqlite";\nexport const d = Database;\n',
  "src/features/usesDbType.ts":
    'import type { Database } from "bun:sqlite";\nexport type D = Database;\n',
  "src/db/owner.ts": 'import { Database } from "bun:sqlite";\nexport const db = Database;\n',
  "src/storage/paths.ts": "export const root = `photos/`;\n",
  "src/features/storage.ts": `export const p = (id: string) => \`photos/\${id}/original\`;\n`,
  "src/features/webpack.ts":
    'const mod = "../b/b";\nexport const w = () => import(/* webpackIgnore: true */ mod);\nexport const ok = () => import(/* webpackIgnore: true */ "sharp");\n',
  "src/shared/util.ts":
    'import { b } from "../b/b";\nimport { c } from "../c/c";\nexport const u = b + c;\n',
  "src/unmapped/new.ts": "export const n = 1;\n",
  "tests/helper.ts": "export const helper = 1;\n",
  "docs/architecture.md": "# Overview\nThe a domain and the b domain.\n",
});
afterAll(() => fx.cleanup());

const policy = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts", ".tsx"] } },
  domains: [
    { id: "a", root: "src/a", description: "Domain A.", mayImport: ["b"] },
    { id: "b", root: "src/b", description: "Domain B." },
    { id: "c", root: "src/c", description: "Domain C." },
    { id: "schema", root: "src/schema.ts", description: "A single-file domain.", mayImport: [] },
    { id: "cycle", root: "src/cycle", description: "Cycle fixtures." },
  ],
  rules: [
    { id: "manifest", type: "manifest-integrity", severity: "error" },
    {
      id: "deps",
      type: "domain-dependencies",
      severity: "error",
      exceptions: [
        { fromDomain: "a", toFile: "src/c/c2.ts", reason: "a reviewed one-file exception" },
        { fromDomain: "a", toFile: "src/c/nothing.ts", reason: "stale: matches nothing" },
      ],
    },
    { id: "cycles", type: "cycles", severity: "error" },
    {
      id: "no-tests",
      type: "restricted-dependency",
      severity: "error",
      from: ["src/**/*.ts"],
      to: ["tests/**"],
    },
    {
      id: "db",
      type: "resource-ownership",
      severity: "error",
      from: ["src/**/*.ts"],
      specifiers: ["bun:sqlite"],
      owners: [{ path: "src/db/", reason: "the only database owner" }],
      remediation: "Call the query layer.",
    },
    {
      id: "storage",
      type: "literal-ownership",
      severity: "error",
      from: ["src/**/*.ts"],
      owners: [
        {
          owner: "src/storage/paths.ts",
          label: "photographs",
          roots: ["photos"],
          api: ["photoPath()"],
          reason: "one layout owner",
        },
      ],
    },
    {
      id: "webpack",
      type: "typescript/bundler-ignore-local",
      severity: "error",
      from: ["src/**/*.ts"],
      localPrefixes: ["@/"],
    },
    {
      id: "unmapped",
      type: "unmapped-directories",
      severity: "warning",
      watch: ["src"],
      extensions: [".ts"],
    },
    {
      id: "docs",
      type: "documentation-drift",
      severity: "warning",
      document: "docs/architecture.md",
      domains: ["a", "b", "c"],
    },
    {
      id: "shared",
      type: "unmodeled-dependency",
      severity: "warning",
      watch: ["src/shared/**"],
      knownEdges: [{ from: "src/shared/util.ts", to: "src/b/b.ts", reason: "reviewed" }],
    },
  ],
};

const loaded = (overrides: Record<string, unknown> = {}) =>
  parseArchitecturePolicy(
    JSON.stringify({ ...policy, ...overrides }),
    "comforge.architecture.json",
  );
const run = (
  mode: "check" | "validate" | "plan",
  staged?: StagedChange[],
  extra: Partial<Parameters<typeof runArchitecture>[0]> = {},
) => runArchitecture({ repo: fx.repo(staged ? { staged } : {}), loaded: loaded(), mode, ...extra });
const by = (report: Report, rule: string) =>
  report.findings
    .filter((f) => f.rule === rule)
    .map((f) => `${f.path}${f.line ? `:${f.line}` : ""}${f.code ? ` [${f.code}]` : ""}`);

describe("architecture validate", async () => {
  const report = await run("validate");

  test("fails with exit 1 on errors; coverage is complete", () => {
    expect(report.outcome).toBe("fail");
    expect(exitStatus(report)).toBe(1);
    expect(report.coverage?.[0]).toMatchObject({
      analyzer: "typescript",
      status: "complete",
      unresolved: 0,
    });
  });

  test("domain dependencies: runtime and dynamic edges, never type-only; exceptions narrow", () => {
    expect(by(report, "deps")).toEqual([
      "src/a/forbidden.ts:1",
      "src/a/lazy.ts:1",
      "src/schema.ts:1",
    ]);
  });

  test("a single-file domain root owns its file", () => {
    expect(domainOf("src/schema.ts", loaded().policy.domains)?.id).toBe("schema");
    expect(domainOf("src/a/x/y.ts", loaded().policy.domains)?.id).toBe("a");
  });

  test("cycles count static runtime edges only", () => {
    expect(report.findings.filter((f) => f.rule === "cycles").map((f) => f.message)).toEqual([
      "file-level dependency cycle: src/cycle/p.ts -> src/cycle/q.ts -> src/cycle/p.ts",
    ]);
  });

  test("restricted roots, resource and literal ownership, bundler directives", () => {
    expect(by(report, "no-tests")).toEqual(["src/features/usesTests.ts:1"]);
    expect(by(report, "db")).toEqual(["src/features/usesDb.ts:1"]);
    expect(report.findings.find((f) => f.rule === "db")?.remediation).toBe("Call the query layer.");
    expect(by(report, "storage")).toEqual(["src/features/storage.ts:1"]);
    expect(by(report, "webpack")).toEqual(["src/features/webpack.ts:2"]);
  });

  test("advisory rules: unmapped directories, documentation drift, unmodeled edges", () => {
    expect(by(report, "unmapped")).toEqual([
      "src/db",
      "src/features",
      "src/shared",
      "src/storage",
      "src/unmapped",
    ]);
    expect(by(report, "docs")).toEqual(["src/c"]);
    expect(by(report, "shared")).toEqual([
      "src/shared/util.ts:1 [known]",
      "src/shared/util.ts:2 [new]",
    ]);
  });

  test("an exception that matches nothing is reported in validate", () => {
    expect(
      report.findings.filter((f) => f.rule === "policy/unused-exception").map((f) => f.message),
    ).toEqual([
      'exception on rule "deps" matched nothing (a → src/c/nothing.ts) — remove it, so the policy cannot silently allow a future violation',
    ]);
  });

  test("the report is deterministic", async () => {
    expect(await run("validate")).toEqual(report);
  });
});

describe("architecture check", () => {
  test("skips when no staged path is relevant", async () => {
    const r = await run("check", [{ path: "README.md", status: "M" }]);
    expect([r.outcome, exitStatus(r)]).toEqual(["skipped", 0]);
  });

  test("a staged single-file domain root is relevant", async () => {
    const r = await run("check", [{ path: "src/schema.ts", status: "M" }]);
    expect(r.outcome).not.toBe("skipped");
  });

  test("per-file rules see staged files only; graph rules see the whole graph", async () => {
    const r = await run("check", [{ path: "src/features/usesDb.ts", status: "M" }]);
    expect(by(r, "db")).toEqual(["src/features/usesDb.ts:1"]);
    expect(by(r, "storage")).toEqual([]);
    expect(by(r, "deps").length).toBe(3);
    expect(r.findings.some((f) => f.rule === "policy/unused-exception")).toBe(false);
  });
});

describe("incomplete facts never pass", () => {
  test("a required analyzer that is unavailable makes the run incomplete (exit 4)", async () => {
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: loaded({ rules: [{ id: "deps", type: "domain-dependencies", severity: "error" }] }),
      mode: "validate",
      loadAnalyzer: async () => {
        throw new AnalyzerUnavailable("typescript", "ts-morph is not installed");
      },
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    expect(r.reasons).toEqual(["analyzer typescript is unavailable: ts-morph is not installed"]);
    expect(r.coverage?.[0]?.status).toBe("unavailable");
  });

  test("unresolved imports can be configured to make the run incomplete", async () => {
    const f = fixture({ "src/a/x.ts": 'import { y } from "./missing";\nexport const x = y;\n' });
    try {
      const r = await runArchitecture({
        repo: f.repo(),
        loaded: loaded({
          domains: [{ id: "a", root: "src/a", description: "A." }],
          rules: [{ id: "deps", type: "domain-dependencies", severity: "error" }],
          coverage: { unresolved: "incomplete" },
        }),
        mode: "validate",
      });
      expect([r.outcome, r.reasons]).toEqual(["incomplete", ["1 unresolved imports"]]);
    } finally {
      f.cleanup();
    }
  });

  test("a supplied graph is used as-is (graph import)", async () => {
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: loaded({ rules: [{ id: "deps", type: "domain-dependencies", severity: "error" }] }),
      mode: "validate",
      graph: {
        schema: GRAPH_SCHEMA,
        analyzers: [{ id: "imported", language: "other", status: "complete" }],
        files: [
          { path: "src/b/b.ts", analyzer: "imported", language: "other", parsed: true },
          { path: "src/c/c.ts", analyzer: "imported", language: "other", parsed: true },
        ],
        edges: [
          {
            from: "src/b/b.ts",
            to: "src/c/c.ts",
            specifier: "c",
            kind: "runtime",
            relation: "import",
            resolution: "resolved",
            analyzer: "imported",
          },
        ],
        diagnostics: [],
      },
    });
    expect(by(r, "deps")).toEqual(["src/b/b.ts"]);
  });
});

describe("manifest integrity", () => {
  test("duplicate ids and roots, missing roots, unknown targets and relationships", async () => {
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: loaded({
        domains: [
          { id: "a", root: "src/a", description: "A.", mayImport: ["ghost"] },
          { id: "a", root: "src/a", description: "A again." },
          { id: "z", root: "src/nowhere", description: "Z." },
        ],
        declaredRelationships: [
          { from: "a", to: "native", kind: "ffi", reason: "calls the Rust core" },
        ],
        rules: [{ id: "manifest", type: "manifest-integrity", severity: "error" }],
      }),
      mode: "validate",
    });
    expect(r.findings.map((f) => f.code)).toEqual([
      "duplicate-id",
      "duplicate-root",
      "missing-root",
      "unknown-domain",
      "unknown-domain",
    ]);
  });
});

describe("plan", () => {
  test("matrix and coupling count runtime cross-domain edges; plan exits 0 even with errors", async () => {
    const r = await run("plan");
    const plan = r.plan as {
      matrix: Record<string, Record<string, number>>;
      coupling: { domain: string; outgoingFiles: number }[];
    };
    expect(plan.matrix.a).toEqual({ a: 0, b: 1, c: 3, schema: 0, cycle: 0 });
    expect(plan.matrix.schema?.b).toBe(1);
    expect(exitStatus(r)).toBe(0);
  });
});
