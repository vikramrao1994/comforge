/**
 * The polyglot reference repository (TypeScript, Rust and Go under one policy) through both engines: the
 * real analyzers' graph, as it is and with a forbidden import in each language. Needs `cargo`, and the engine
 * that COMFORGE_VERIFICATION_TEST_ENGINE names for the oracle's own answer.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportArchitectureGraph, openRepository, parseArchitecturePolicy, runArchitecture } from "@comforge/validation";
import { compareReports, projectGraph } from "@comforge/verification";
import { askOracle, engineAt } from "../../benchmarks/verification/compare.ts";

const REFERENCE = path.resolve(import.meta.dir, "../../examples/validation-consumer");
const binary = process.env.COMFORGE_VERIFICATION_TEST_ENGINE;
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;

describe.skipIf(!hasCargo)("the polyglot reference repository", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-oracle-polyglot-"));
  cpSync(REFERENCE, dir, { recursive: true, filter: (src) => !/[/\\](node_modules|target)$/.test(src) });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const repo = openRepository(dir, { git: () => ({ status: 128, stdout: "" }) });
  const loaded = parseArchitecturePolicy(readFileSync(path.join(dir, "comforge.architecture.json"), "utf8"), "comforge.architecture.json");

  test("its graph has all three languages, and none is refused", async () => {
    const graph = await exportArchitectureGraph(repo, loaded);
    const p = projectGraph(graph, loaded.policy);
    expect(p.ok ? p.input.gaps : p.unsupported).toEqual([]);
    for (const language of ["typescript", "rust", "go"]) expect(graph.files.some((f) => f.language === language)).toBe(true);
  });

  test.skipIf(!binary)("both engines say the same of it, also with a forbidden import in each language", async () => {
    const { engine, close } = engineAt(binary as string);
    try {
      const graph = await exportArchitectureGraph(repo, loaded);
      const theirs = await runArchitecture({ repo, loaded, mode: "validate" });
      const ours = await askOracle(engine, { graph, policy: loaded.policy } as never);
      if ("unsupported" in ours) throw new Error(ours.unsupported.join());
      expect([ours.outcome, ours.reason, ours.relevant > 0]).toEqual(["proved", null, true]);
      expect(compareReports(theirs, ours).result).toBe("agree");
      // Everything a domain may import is taken away: whatever crosses a border now breaks the rule.
      const strict = { ...loaded.policy, domains: loaded.policy.domains.map((d) => ({ ...d, mayImport: [] })) };
      const broken = await askOracle(engine, { graph, policy: strict } as never);
      const same = await runArchitecture({ repo, loaded: { ...loaded, policy: strict }, mode: "validate" });
      if ("unsupported" in broken) throw new Error(broken.unsupported.join());
      expect(broken.outcome).toBe("counterexample");
      expect(compareReports(same, broken).result).toBe("agree");
      const ends = new Set(broken.imports.map((i) => path.extname(i.from)));
      expect([...ends].filter((e) => [".go", ".rs", ".ts", ".tsx"].includes(e)).length).toBeGreaterThanOrEqual(3);
    } finally {
      close();
    }
  });
});
