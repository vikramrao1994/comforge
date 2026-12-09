import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { exportArchitectureGraph, runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { runHygiene } from "../src/hygiene.ts";
import { parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import { openRepository } from "../src/repository.ts";

// The independent polyglot reference repository: one policy, three analyzers, real `cargo`.
const REFERENCE = resolve(import.meta.dir, "../../../examples/validation-consumer");
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;

const copy = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "comforge-polyglot-"));
  cpSync(REFERENCE, dir, {
    recursive: true,
    filter: (src) => !/[/\\](node_modules|target)$/.test(src),
  });
  return dir;
};
const architecture = (root: string, mode: "validate" | "plan" = "validate"): Promise<Report> =>
  runArchitecture({
    repo: openRepository(root, { git: () => ({ status: 128, stdout: "" }) }),
    loaded: parseArchitecturePolicy(
      readFileSync(join(root, "comforge.architecture.json"), "utf8"),
      "comforge.architecture.json",
    ),
    mode,
  });
const lines = (r: Report) =>
  r.findings.map((f) => `${f.severity} ${f.rule} ${f.path ?? ""}${f.line ? `:${f.line}` : ""}`);

describe.skipIf(!hasCargo)("polyglot reference repository (TypeScript + Rust + Go)", () => {
  const clean = copy();
  const dirty = copy();
  const limits = copy();
  afterAll(() => {
    for (const dir of [clean, dirty, limits]) rmSync(dir, { recursive: true, force: true });
  });

  test("the reference repository passes; the uncommitted WebAssembly glue is reported, not hidden", async () => {
    const r = await architecture(clean);
    expect([r.outcome, exitStatus(r)]).toEqual(["pass", 0]);
    expect(lines(r)).toEqual(["warning coverage/unresolved-imports web/src/api/client.ts:10"]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.failed])).toEqual([
      ["go", "complete", 0],
      ["rust", "complete", 0],
      ["typescript", "complete", 0],
    ]);
  });

  test("plan shows cross-language structure and the declared FFI relationship", async () => {
    const plan = (await architecture(clean, "plan")).plan as {
      matrix: Record<string, Record<string, number>>;
      declaredRelationships: { from: string; to: string; kind: string }[];
    };
    expect(plan.matrix["web.shell"]?.["web.api"]).toBe(1);
    expect(plan.matrix["web.api"]?.["web.storage"]).toBe(1);
    expect(plan.matrix["rust.cli"]?.["rust.geometry.assets"]).toBe(1);
    expect(plan.matrix["rust.cli"]?.["rust.geometry.math"]).toBe(1);
    expect(plan.matrix["rust.geometry"]?.["rust.geometry.math"]).toBeGreaterThan(0);
    expect(plan.matrix["go.pricing"]?.["go.quote"]).toBe(1);
    expect(plan.matrix["go.pricing"]?.["go.store"]).toBe(1);
    expect(plan.matrix["go.store"]?.["go.quote"]).toBe(1);
    expect(plan.declaredRelationships.map((d) => `${d.from} -> ${d.to} (${d.kind})`)).toEqual([
      "web.api -> rust.geometry (ffi)",
      "web.api -> go.pricing (service)",
    ]);
  });

  test("the same rules catch violations in all three languages", async () => {
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(dirty, path)), { recursive: true });
      writeFileSync(join(dirty, path), content);
    };
    write(
      "web/src/ui/leak.ts",
      'import { listShapes } from "../storage/db";\nexport const leak = listShapes;\n',
    );
    write(
      "web/src/ui/sql.ts",
      'import { Database } from "bun:sqlite";\nexport const db = Database;\n',
    );
    write("web/src/ui/a.ts", 'import { b } from "./b";\nexport const a = () => b;\n');
    write("web/src/ui/b.ts", 'import { a } from "./a";\nexport const b = () => a;\n');
    write("web/src/extra/new.ts", "export const n = 1;\n");
    write(
      "crates/geometry/src/math/mod.rs",
      "pub mod rect;\n\npub use rect::area;\nuse crate::assets::shape_path;\n",
    );
    write(
      "crates/geometry/src/math/rect.rs",
      'pub fn area(width: f64, height: f64) -> f64 {\n    let _ = "shapes/square";\n    width * height\n}\n',
    );
    write(
      "services/pricing/internal/quote/leak.go",
      'package quote\n\nimport (\n\t"database/sql"\n\n\t"example.com/pricing/internal/store"\n)\n\nvar _ = sql.ErrNoRows\nvar _ = store.Open\n',
    );
    const r = await architecture(dirty);
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    expect(lines(r)).toEqual([
      "error asset-path-ownership crates/geometry/src/math/rect.rs:2",
      "error cycles services/pricing/internal/quote/leak.go",
      "error cycles web/src/ui/a.ts",
      "error database-ownership web/src/ui/sql.ts:1",
      "error domain-dependencies crates/geometry/src/math/mod.rs:4",
      "error domain-dependencies services/pricing/internal/quote/leak.go:6",
      "error domain-dependencies web/src/ui/leak.ts:1",
      "error go-database-ownership services/pricing/internal/quote/leak.go:4",
      "warning coverage/unresolved-imports web/src/api/client.ts:10",
      "warning unmapped-directories web/src/extra",
    ]);
  });

  test("graph import: the exported polyglot graph is authoritative only when trusted and complete", async () => {
    const loaded = (trust: boolean) =>
      parseArchitecturePolicy(
        JSON.stringify({
          ...JSON.parse(readFileSync(join(clean, "comforge.architecture.json"), "utf8")),
          ...(trust && {
            graphImport: {
              trustedProducers: [
                { producer: "@comforge/validation", reason: "exported in this test" },
              ],
            },
          }),
        }),
        "comforge.architecture.json",
      );
    const repo = openRepository(clean, { git: () => ({ status: 128, stdout: "" }) });
    const graph = await exportArchitectureGraph(repo, loaded(true));
    expect(graph.analyzers.map((a) => a.id)).toEqual(["go", "rust", "typescript"]);
    const trusted = await runArchitecture({ repo, loaded: loaded(true), mode: "validate", graph });
    expect([trusted.outcome, trusted.reasons]).toEqual(["pass", []]);
    const untrusted = await runArchitecture({
      repo,
      loaded: loaded(false),
      mode: "validate",
      graph: await exportArchitectureGraph(repo, loaded(false)),
    });
    expect(untrusted.outcome).toBe("incomplete");
    const partial = {
      ...graph,
      files: graph.files.filter((f) => !f.path.endsWith(".rs")),
      edges: graph.edges.filter((e) => !e.from.endsWith(".rs")),
    };
    const omitted = await runArchitecture({
      repo,
      loaded: loaded(true),
      mode: "validate",
      graph: partial,
    });
    expect([
      omitted.outcome,
      omitted.reasons.some((r) => r.startsWith("the supplied graph omits 5 relevant file(s)")),
    ]).toEqual(["incomplete", true]);
    expect(omitted.reasons).toEqual([
      "facts name 1 file(s) the graph does not list: crates/geometry/src/assets/mod.rs",
      "the supplied graph omits 5 relevant file(s): crates/cli/src/main.rs, crates/geometry/src/assets/mod.rs, crates/geometry/src/geometry.rs, crates/geometry/src/math/mod.rs, crates/geometry/src/math/rect.rs",
    ]);
  });

  test("coverage limitations are reported in both languages, not hidden", async () => {
    const write = (path: string, content: string) => writeFileSync(join(limits, path), content);
    write(
      "crates/geometry/src/math/rect.rs",
      'include!("generated.rs");\nuse mystery::Thing;\npub fn area(width: f64, height: f64) -> f64 {\n    width * height\n}\n',
    );
    write(
      "web/src/ui/view.ts",
      'import type { Shape } from "./types";\nexport const lazy = (name: string) => import(name);\nexport function render(shapes: Shape[]): string {\n  return shapes.map((s) => s.id).join();\n}\n',
    );
    const r = await architecture(limits);
    expect(r.outcome).toBe("pass");
    expect(lines(r).filter((l) => l.includes("coverage/"))).toEqual([
      "warning coverage/unresolved-imports crates/geometry/src/math/rect.rs:2",
      "warning coverage/unresolved-imports web/src/api/client.ts:10",
      "warning coverage/unsupported-syntax crates/geometry/src/math/rect.rs:1",
      "warning coverage/unsupported-syntax web/src/ui/view.ts:2",
    ]);
  });

  test("hygiene runs on the same repository", async () => {
    const r = await runHygiene({
      repo: openRepository(clean, { git: () => ({ status: 128, stdout: "" }) }),
      loaded: parseHygienePolicy(
        readFileSync(join(clean, "comforge.hygiene.json"), "utf8"),
        "comforge.hygiene.json",
      ),
      mode: "validate",
    });
    expect([r.outcome, r.findings]).toEqual(["pass", []]);
  });

  test("validation writes nothing to the repository", () => {
    const listing = (root: string) =>
      spawnSync("find", [".", "-type", "f"], { cwd: root, encoding: "utf8" })
        .stdout.split("\n")
        .filter(Boolean)
        .sort();
    const before = listing(REFERENCE);
    expect(listing(clean)).toEqual(before);
  });
});
