import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { runHygiene } from "../src/hygiene.ts";
import { parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import { openRepository } from "../src/repository.ts";

// The independent polyglot reference repository: one policy, both analyzers, real `cargo`.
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
      readFileSync(join(root, ".comforge/architecture.json"), "utf8"),
      ".comforge/architecture.json",
    ),
    mode,
  });
const lines = (r: Report) =>
  r.findings.map((f) => `${f.severity} ${f.rule} ${f.path ?? ""}${f.line ? `:${f.line}` : ""}`);

describe.skipIf(!hasCargo)("polyglot reference repository (TypeScript + Rust)", () => {
  const clean = copy();
  const dirty = copy();
  afterAll(() => {
    rmSync(clean, { recursive: true, force: true });
    rmSync(dirty, { recursive: true, force: true });
  });

  test("the reference repository passes; the uncommitted WebAssembly glue is reported, not hidden", async () => {
    const r = await architecture(clean);
    expect([r.outcome, exitStatus(r)]).toEqual(["pass", 0]);
    expect(lines(r)).toEqual(["warning coverage/unresolved-imports web/src/api/client.ts:10"]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.failed])).toEqual([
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
    expect(plan.declaredRelationships.map((d) => `${d.from} -> ${d.to} (${d.kind})`)).toEqual([
      "web.api -> rust.geometry (ffi)",
    ]);
  });

  test("the same rules catch violations in both languages", async () => {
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
    const r = await architecture(dirty);
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    expect(lines(r)).toEqual([
      "error asset-path-ownership crates/geometry/src/math/rect.rs:2",
      "error cycles web/src/ui/a.ts",
      "error database-ownership web/src/ui/sql.ts:1",
      "error domain-dependencies crates/geometry/src/math/mod.rs:4",
      "error domain-dependencies web/src/ui/leak.ts:1",
      "warning coverage/unresolved-imports web/src/api/client.ts:10",
      "warning unmapped-directories web/src/extra",
    ]);
  });

  test("hygiene runs on the same repository", async () => {
    const r = await runHygiene({
      repo: openRepository(clean, { git: () => ({ status: 128, stdout: "" }) }),
      loaded: parseHygienePolicy(
        readFileSync(join(clean, ".comforge/hygiene.json"), "utf8"),
        ".comforge/hygiene.json",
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
