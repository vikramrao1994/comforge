import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadValidation, renderValidation } from "../src/commands/validation.ts";
import { createWorld, type World } from "./harness.ts";

// `comforge hygiene` and `comforge architecture`: the CLI surface over @comforge/validation —
// policy discovery, exit statuses, output modes and refusals. The engines' rules are tested in
// packages/validation; here only the command contract is.

let world: World;
afterEach(() => world?.dispose());

const ARCHITECTURE = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"] } },
  domains: [
    { id: "ui", root: "web/ui", description: "Rendering only." },
    { id: "data", root: "web/data", description: "Data access." },
  ],
  rules: [
    {
      id: "deps",
      type: "domain-dependencies",
      severity: "error",
      remediation: "Go through an allowed domain.",
    },
  ],
};
const HYGIENE = {
  schema: "comforge-hygiene-policy/v1",
  relevantPaths: ["docs/"],
  rules: [{ id: "big", type: "large-file", severity: "warning", maxBytes: 10 }],
};

function setUp(files: Record<string, string>): void {
  world = createWorld();
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(world.primary, file)), { recursive: true });
    writeFileSync(path.join(world.primary, file), content);
  }
}

describe("comforge architecture", () => {
  test("validate passes (exit 0) and reports per-analyzer coverage", async () => {
    setUp({
      "comforge.architecture.json": JSON.stringify(ARCHITECTURE),
      "web/ui/view.ts": "export const view = 1;\n",
      "web/data/db.ts": "export const db = 1;\n",
    });
    const r = await world.cli(["architecture", "validate", "--json"]);
    expect([r.code, r.json.outcome, r.json.coverage[0].status]).toEqual([0, "pass", "complete"]);
  });

  test("an error finding exits 1 with the report on stdout; human output names rule and fix", async () => {
    setUp({
      "comforge.architecture.json": JSON.stringify(ARCHITECTURE),
      "web/ui/view.ts": 'import { db } from "../data/db";\nexport const view = db;\n',
      "web/data/db.ts": "export const db = 1;\n",
    });
    const json = await world.cli(["architecture", "validate", "--agent"]);
    expect([json.code, json.err, json.json.outcome, json.json.findings[0].rule]).toEqual([
      1,
      "",
      "fail",
      "deps",
    ]);
    // world.cli always asks for JSON; the human rendering is checked on the same report.
    const human = renderValidation("architecture", json.json);
    expect(human).toContain("comforge architecture: fail — 1 error(s), 0 warning(s), 1 rule(s)");
    expect(human).toContain("ERROR deps web/ui/view.ts:1");
    expect(human).toContain("fix: Go through an allowed domain.");
  });

  test("graph prints the normalized graph; --graph refuses an invalid graph (exit 1)", async () => {
    setUp({
      "comforge.architecture.json": JSON.stringify(ARCHITECTURE),
      "web/ui/view.ts": "export const view = 1;\n",
      "bad-graph.json": JSON.stringify({
        schema: "comforge-dependency-graph/v1",
        analyzers: [],
        files: [{ path: "../escape", analyzer: "x", language: "x", parsed: true }],
        edges: [],
        diagnostics: [],
      }),
    });
    const graph = await world.cli(["architecture", "graph", "--json"]);
    expect([
      graph.code,
      graph.json.schema,
      graph.json.files.map((f: { path: string }) => f.path),
    ]).toEqual([0, "comforge-dependency-graph/v1", ["web/ui/view.ts"]]);
    const bad = await world.cli(["architecture", "validate", "--graph", "bad-graph.json"]);
    expect([bad.code, JSON.parse(bad.err).error]).toEqual([1, "validation-failed"]);
  });

  test("a missing policy, an invalid policy and a bad action are usage errors (exit 2)", async () => {
    setUp({
      "broken.json": JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        domains: [],
        rules: [{ id: "x", type: "nope", severity: "error" }],
      }),
    });
    const missing = await world.cli(["architecture", "validate"]);
    expect([missing.code, JSON.parse(missing.err).error]).toEqual([2, "config-missing"]);
    const invalid = await world.cli(["architecture", "validate", "--policy", "broken.json"]);
    expect([invalid.code, JSON.parse(invalid.err).error]).toEqual([2, "config-invalid"]);
    expect(JSON.parse(invalid.err).detail.issues.length).toBeGreaterThan(0);
    const action = await world.cli(["architecture", "fix"]);
    expect([action.code, JSON.parse(action.err).error]).toEqual([2, "usage"]);
  });
});

describe("comforge hygiene", () => {
  test("check is skipped (exit 0) when no staged path is relevant, and runs when one is", async () => {
    setUp({ "comforge.hygiene.json": JSON.stringify(HYGIENE) });
    world.commitFile(world.primary, "README.md", "x\n", "readme");
    writeFileSync(path.join(world.primary, "README.md"), "changed\n");
    world.sh(world.primary, "git", "add", "README.md");
    const skipped = await world.cli(["hygiene", "check", "--json"]);
    expect([skipped.code, skipped.json.outcome]).toEqual([0, "skipped"]);
    mkdirSync(path.join(world.primary, "docs"), { recursive: true });
    writeFileSync(path.join(world.primary, "docs", "big.md"), "this is more than ten bytes\n");
    world.sh(world.primary, "git", "add", "docs/big.md");
    const ran = await world.cli(["hygiene", "check", "--json"]);
    expect([
      ran.code,
      ran.json.outcome,
      ran.json.findings.map((f: { rule: string; path: string }) => `${f.rule} ${f.path}`),
    ]).toEqual([0, "pass", ["big docs/big.md"]]);
  });

  test("an unavailable analyzer makes the result incomplete (exit 4), never a pass", async () => {
    setUp({
      "comforge.hygiene.json": JSON.stringify({
        ...HYGIENE,
        relevantPaths: undefined,
        analyzers: { rust: { workspace: "no-such-workspace" } },
        rules: [
          {
            id: "imports",
            type: "import-restriction",
            severity: "error",
            from: ["src/**"],
            archive: true,
          },
        ],
      }),
      "src/a.rs": "pub fn a() {}\n",
    });
    const r = await world.cli(["hygiene", "validate", "--json"]);
    expect([r.code, r.json.outcome]).toEqual([4, "incomplete"]);
    expect(r.json.reasons[0]).toMatch(/^analyzer rust is unavailable/);
  });
});

describe("loading the optional package", () => {
  const caught = async (loader: Parameters<typeof loadValidation>[0]) => {
    try {
      await loadValidation(loader);
      return null;
    } catch (error) {
      const e = error as {
        code: string;
        exit: number;
        detail: Record<string, unknown>;
        message: string;
      };
      return {
        code: e.code,
        exit: e.exit,
        reason: e.detail.reason,
        message: e.message,
        detail: e.detail,
      };
    }
  };
  const resolves = () => "file:///installed/index.js";

  test("absent: resolution fails, so the advice is to install it (exit 2)", async () => {
    const r = await caught({
      resolve: () => {
        throw Object.assign(new Error("Cannot find package '@comforge/validation'"), {
          code: "ERR_MODULE_NOT_FOUND",
        });
      },
      load: async () => ({}),
    });
    expect([r?.code, r?.exit, r?.reason]).toEqual(["usage", 2, "validation-not-installed"]);
  });

  test("installed but a transitive dependency is missing: the cause, not install advice (exit 3)", async () => {
    const r = await caught({
      resolve: resolves,
      load: async () => {
        throw Object.assign(
          new Error("Cannot find package 'zod' imported from /installed/policy.js"),
          { code: "ERR_MODULE_NOT_FOUND" },
        );
      },
    });
    expect([r?.code, r?.exit, r?.reason, r?.detail.cause]).toEqual([
      "io",
      3,
      "validation-load-failed",
      "ERR_MODULE_NOT_FOUND",
    ]);
    expect(r?.message).toContain("zod");
    expect(r?.message).not.toContain("npm install");
  });

  test("installed but initialization throws an error with no code: reported as a load failure", async () => {
    const r = await caught({
      resolve: resolves,
      load: async () => {
        throw new Error("boom while initializing");
      },
    });
    expect([r?.code, r?.reason, r?.message]).toEqual([
      "io",
      "validation-load-failed",
      "@comforge/validation is installed but failed to load: boom while initializing",
    ]);
  });

  test("installed but incompatible: the missing exports are named", async () => {
    const r = await caught({ resolve: resolves, load: async () => ({ parseGraph: () => null }) });
    expect([r?.code, r?.reason]).toEqual(["io", "validation-incompatible"]);
    expect((r?.detail.missing as string[]).includes("runArchitecture")).toBe(true);
  });

  test("installed and compatible: the module is returned", async () => {
    expect(
      await caught({ resolve: resolves, load: () => import("@comforge/validation") }),
    ).toBeNull();
  });
});

describe("graph export and import", () => {
  test("an exported graph supplied back is diagnostic until the policy trusts its producer", async () => {
    setUp({
      "comforge.architecture.json": JSON.stringify(ARCHITECTURE),
      "web/ui/view.ts": "export const view = 1;\n",
      "web/data/db.ts": "export const db = 1;\n",
    });
    const graph = await world.cli(["architecture", "graph"]);
    expect(graph.json.provenance.producer).toBe("@comforge/validation");
    writeFileSync(path.join(world.primary, "graph.json"), JSON.stringify(graph.json));
    const untrusted = await world.cli(["architecture", "validate", "--graph", "graph.json"]);
    expect([untrusted.code, untrusted.json.outcome]).toEqual([4, "incomplete"]);
    writeFileSync(
      path.join(world.primary, "trusted.json"),
      JSON.stringify({
        ...ARCHITECTURE,
        graphImport: {
          trustedProducers: [{ producer: "@comforge/validation", reason: "exported by our CI" }],
        },
      }),
    );
    const trustedGraph = await world.cli(["architecture", "graph", "--policy", "trusted.json"]);
    writeFileSync(path.join(world.primary, "graph.json"), JSON.stringify(trustedGraph.json));
    const trusted = await world.cli([
      "architecture",
      "validate",
      "--policy",
      "trusted.json",
      "--graph",
      "graph.json",
    ]);
    expect([trusted.code, trusted.json.outcome, trusted.json.reasons]).toEqual([0, "pass", []]);
  });
});

describe("comforge architecture on Go", () => {
  const GO_POLICY = {
    schema: "comforge-architecture-policy/v1",
    analyzers: { go: {} },
    domains: [
      { id: "domain", root: "internal/domain", description: "The model." },
      { id: "infra", root: "internal/infra", description: "Adapters.", mayImport: ["domain"] },
    ],
    rules: [{ id: "deps", type: "domain-dependencies", severity: "error" }],
  };
  const GO_FILES = {
    "comforge.architecture.json": JSON.stringify(GO_POLICY),
    "go.mod": "module example.com/acme/widgets\n\ngo 1.22\n",
    "internal/domain/widget.go": "package domain\n\ntype Widget struct{}\n",
    "internal/infra/store.go":
      'package infra\n\nimport "example.com/acme/widgets/internal/domain"\n\nvar _ domain.Widget\n',
  };

  test("validate passes (exit 0) and fails (exit 1) on a forbidden Go import", async () => {
    setUp(GO_FILES);
    const ok = await world.cli(["architecture", "validate", "--json"]);
    expect([ok.code, ok.json.outcome, ok.json.coverage[0].analyzer]).toEqual([0, "pass", "go"]);
    writeFileSync(
      path.join(world.primary, "internal/domain/leak.go"),
      'package domain\n\nimport "example.com/acme/widgets/internal/infra"\n\nvar _ = infra.X\n',
    );
    const bad = await world.cli(["architecture", "validate", "--json"]);
    expect([bad.code, bad.json.outcome]).toEqual([1, "fail"]);
    expect(
      bad.json.findings.map((f: { rule: string; path: string }) => `${f.rule} ${f.path}`),
    ).toContain("deps internal/domain/leak.go");
  });

  test("an unavailable Go analyzer is incomplete (exit 4)", async () => {
    setUp({
      ...GO_FILES,
      "comforge.architecture.json": JSON.stringify({
        ...GO_POLICY,
        analyzers: { go: { grammar: "missing.wasm" } },
      }),
    });
    const r = await world.cli(["architecture", "validate", "--json"]);
    expect([r.code, r.json.outcome]).toEqual([4, "incomplete"]);
    expect(r.json.reasons[0]).toMatch(/^analyzer go is unavailable/);
  });

  test("check runs when go.mod is staged, outside every domain root", async () => {
    setUp(GO_FILES);
    world.commitFile(world.primary, "README.md", "x\n", "readme");
    writeFileSync(
      path.join(world.primary, "go.mod"),
      "module example.com/acme/widgets\n\ngo 1.23\n",
    );
    world.sh(world.primary, "git", "add", "go.mod");
    const r = await world.cli(["architecture", "check", "--json"]);
    expect([r.code, r.json.outcome]).toEqual([0, "pass"]);
  });
});
