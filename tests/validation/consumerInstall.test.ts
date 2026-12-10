import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { packDistribution } from "../../tooling/release/pack";

// The polyglot reference repository (examples/validation-consumer) consuming @comforge/validation
// from its built distribution tarball, as a consumer installs it: a fresh directory whose
// node_modules holds the tarball's contents, zod, yaml, and the optional analyzer peers with their own
// dependencies. Offline: dependencies are copied from this workspace, never downloaded.
// VALIDATION_TEST_RUNTIMES (comma-separated executables) replaces `node,bun`.

const REPO = path.resolve(import.meta.dir, "../..");
const EXAMPLE = path.join(REPO, "examples", "validation-consumer");
const RUNTIMES = (process.env.VALIDATION_TEST_RUNTIMES ?? "node,bun").split(",").filter(Boolean);
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
let work: string;
let consumer: string;
let installed: string;
let packed: { tarball: string; files: string[] };

/** Node's lookup: the nearest `node_modules/<name>` above `from` (Bun's layout is not hoisted). */
function locate(name: string, from: string): string {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (existsSync(candidate)) return realpathSync(candidate);
    if (dir === path.dirname(dir)) throw new Error(`${name} is not installed in the workspace`);
  }
}

/** Copies a package and, recursively, its runtime dependencies from the workspace. */
function copyWithDependencies(name: string, modules: string, from = REPO, seen = new Set<string>()): void {
  if (seen.has(name)) return;
  seen.add(name);
  const source = locate(name, from);
  cpSync(source, path.join(modules, name), { recursive: true, dereference: true });
  const manifest = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
  for (const dep of Object.keys(manifest.dependencies ?? {})) copyWithDependencies(dep, modules, source, seen);
}

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "comforge-validation-consumer-"));
  packed = packDistribution(path.join(work, "pack"), path.join(REPO, "packages", "validation"));
  consumer = path.join(work, "consumer");
  cpSync(EXAMPLE, consumer, { recursive: true });
  const modules = path.join(consumer, "node_modules");
  installed = path.join(modules, "@comforge", "validation");
  mkdirSync(installed, { recursive: true });
  const untar = spawnSync("tar", ["-xzf", packed.tarball, "-C", installed, "--strip-components=1"], { encoding: "utf8" });
  if (untar.status !== 0) throw new Error(untar.stderr);
  const seen = new Set<string>();
  for (const dep of ["zod", "yaml", "ts-morph", "web-tree-sitter", "tree-sitter-rust", "tree-sitter-go"])
    copyWithDependencies(dep, modules, path.join(REPO, "packages", "validation"), seen);
  spawnSync("git", ["init", "-q"], { cwd: consumer });
}, 180_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("@comforge/validation installed from its distribution tarball", () => {
  test("the tarball ships the manifest, compiled dist with declarations, README and llms.txt only", () => {
    const files = packed.files.map((f) => f.replace(/^package\//, ""));
    expect(files.filter((f) => !f.startsWith("dist/")).sort()).toEqual(["README.md", "llms.txt", "package.json"]);
    for (const module of ["index", "graph", "policy", "typescript", "rust", "go", "goFacts", "goStdlib", "hygiene", "architecture"])
      for (const ext of [".js", ".d.ts"]) expect(files).toContain(`dist/${module}${ext}`);
    expect(files.some((f) => f.startsWith("src/") || f.startsWith("test/"))).toBe(false);
  });

  test("two dependencies (yaml, zod); the parsers are optional peers", () => {
    const manifest = JSON.parse(readFileSync(path.join(installed, "package.json"), "utf8"));
    expect(Object.keys(manifest.dependencies)).toEqual(["yaml", "zod"]);
    expect(Object.keys(manifest.peerDependencies).sort()).toEqual(["tree-sitter-go", "tree-sitter-rust", "ts-morph", "web-tree-sitter"]);
    for (const peer of Object.keys(manifest.peerDependencies)) expect(manifest.peerDependenciesMeta[peer]).toEqual({ optional: true });
  });

  test("compiled code imports parsers only dynamically and ships nothing private", () => {
    const shipped = packed.files.map((f) => f.replace(/^package\//, "")).filter((f) => f.endsWith(".js"));
    const text = shipped.map((f) => readFileSync(path.join(installed, f), "utf8")).join("\n");
    for (const pattern of [/vikramrao1994\/adoption/, /\/Users\//, /gh[pousr]_[A-Za-z0-9]{20,}/]) expect(pattern.test(text)).toBe(false);
    expect(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\(\s*)["'](?:ts-morph|web-tree-sitter|tree-sitter-rust|tree-sitter-go)["']/.test(text)).toBe(false);
    expect(/import\(["']\.\/[a-z]+\.ts["']\)/.test(text)).toBe(false); // relative extensions rewritten
  });

  test.each(RUNTIMES)("a durable evidence archive verifies from the installed package under %s", (runtime) => {
    const r = spawnSync(runtime, ["archive.mjs"], {
      cwd: consumer,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "" },
    });
    expect(r.stderr.split("\n").filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))).toEqual([]);
    expect(r.stdout.trim().split("\n")).toEqual(["retained: verified -", "feature-only: failed entry-not-retained", "tampered: failed entry-mismatch"]);
    expect(r.status).toBe(0);
  }, 60_000);

  test.skipIf(!hasCargo).each(RUNTIMES)(
    "the sanitized adoption regression fails and is incomplete, never pass, under %s",
    (runtime) => {
      const regression = path.join(work, `regression-${path.basename(runtime)}`);
      cpSync(path.join(import.meta.dir, "fixtures", "adoption-regression"), regression, { recursive: true });
      cpSync(path.join(consumer, "node_modules"), path.join(regression, "node_modules"), { recursive: true });
      spawnSync("git", ["init", "-q"], { cwd: regression });
      const r = spawnSync(runtime, ["check.mjs"], {
        cwd: regression,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "" },
      });
      expect(r.stderr.split("\n").filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))).toEqual([]);
      expect(r.stdout.trim().split("\n")).toEqual([
        "comforge.architecture.json: fail exit=1 coverage=go=complete,rust=complete findings=engine-no-io@crates/engine/src/engine.rs:8,hostparse-no-dial@internal/hostparse/parse.go:12,kernel-no-database@internal/kernel/store.go:3,kernel-no-process@internal/kernel/supervisor.go:12",
        "comforge.architecture.unconfigured.json: incomplete exit=4 coverage=go=missing findings=",
      ]);
    },
    180_000,
  );

  test.skipIf(!hasCargo).each(RUNTIMES)(
    "the reference repository validates under %s",
    (runtime) => {
      const r = spawnSync(runtime, ["check.mjs"], {
        cwd: consumer,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "" },
      });
      expect(r.stderr.split("\n").filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))).toEqual([]);
      expect(r.stdout.trim().split("\n")).toEqual([
        "architecture: pass errors=0 warnings=1 coverage=go=complete,rust=complete,typescript=complete findings=coverage/unresolved-imports@web/src/api/client.ts",
        "hygiene: pass errors=0 warnings=0 coverage= findings=",
      ]);
      expect(r.status).toBe(0);
    },
    180_000,
  );
});
