import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The sanitized adoption regression (issue #122) through the `comforge`
// CLI: exit codes and findings as CI and the pre-commit hooks see them. The CLI resolves the
// workspace @comforge/validation; the packed tarball is covered by consumerInstall.test.ts.

const REPO = path.resolve(import.meta.dir, "../..");
const FIXTURE = path.join(import.meta.dir, "fixtures", "adoption-regression");
const CLI = path.join(REPO, "packages", "cli", "src", "cli.ts");
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
let dir: string;

const git = (...args: string[]) => {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
};
const comforge = (...args: string[]) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8" });
  const report = r.stdout.trim().startsWith("{") ? JSON.parse(r.stdout) : undefined;
  return { status: r.status, report, stderr: r.stderr };
};

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "comforge-adoption-regression-"));
  cpSync(FIXTURE, dir, { recursive: true });
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "add", "-A");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "fixture");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!hasCargo)("adoption regression through the CLI", () => {
  test("validate: every forbidden use fails (exit 1); legitimate uses do not", () => {
    const r = comforge("architecture", "validate", "--json");
    expect(r.status).toBe(1);
    expect(r.report.findings.map((f: { rule: string; path: string; line: number }) => `${f.rule} ${f.path}:${f.line}`)).toEqual([
      "engine-no-io crates/engine/src/engine.rs:8",
      "hostparse-no-dial internal/hostparse/parse.go:12",
      "kernel-no-database internal/kernel/store.go:3",
      "kernel-no-process internal/kernel/supervisor.go:12",
    ]);
    expect(r.report.coverage.map((c: { analyzer: string; status: string }) => `${c.analyzer}=${c.status}`)).toEqual(["go=complete", "rust=complete"]);
  });

  test("an unconfigured required analyzer is incomplete (exit 4), in validate, check and plan", () => {
    const policy = ["--policy", "comforge.architecture.unconfigured.json"];
    const validate = comforge("architecture", "validate", "--json", ...policy);
    expect([validate.status, validate.report.outcome]).toEqual([4, "incomplete"]);
    writeFileSync(path.join(dir, "NOTES.md"), "irrelevant\n");
    git("add", "NOTES.md");
    const check = comforge("architecture", "check", "--json", ...policy);
    expect([check.status, check.report.outcome]).toEqual([4, "incomplete"]);
    git("rm", "-q", "--cached", "NOTES.md");
    const plan = comforge("architecture", "plan", "--json", ...policy);
    expect(plan.status).toBe(4);
  });

  test("an exported graph re-imported keeps the verdict; it never turns a failure into a pass", () => {
    const exported = comforge("architecture", "graph", "--json");
    expect(exported.status).toBe(0);
    const graphFile = path.join(dir, "..", `${path.basename(dir)}-graph.json`);
    writeFileSync(graphFile, JSON.stringify(exported.report));
    const r = comforge("architecture", "validate", "--json", "--graph", graphFile);
    expect(r.status).toBe(1); // errors still fail; the untrusted producer is listed as a reason
    expect(r.report.findings.filter((f: { severity: string }) => f.severity === "error")).toHaveLength(4);
    rmSync(graphFile, { force: true });
  });

  test("a malformed policy is a usage error (exit 2)", () => {
    writeFileSync(
      path.join(dir, "bad.json"),
      JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        coverage: { require: ["go", "go"] },
        domains: [],
        rules: [],
      }),
    );
    expect(comforge("architecture", "validate", "--json", "--policy", "bad.json").status).toBe(2);
  });
});
