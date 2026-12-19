import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { EXPECTED_JOBS, evaluate, type Needs } from "../../tooling/ci/gate";
import { decide, loadGraph } from "../../tooling/ci/impact";
import { commands, parsePlan } from "../../tooling/ci/runTests";
import { PACKAGE_IDS } from "../../tooling/release/packages";

const REPO = path.resolve(import.meta.dir, "../..");
const GRAPH = loadGraph(REPO);
const decision = (files: string[]) => JSON.stringify(decide({ event: "pull_request", base: "a".repeat(40), head: "b".repeat(40), files, graph: GRAPH }));

const FULL = decision(["bun.lock"]);
const WEBSITE_ONLY = decision(["apps/website/app/app.vue"]);
const PACKAGE_ONLY = decision(["packages/mcp/src/server.ts"]);
const KNOWLEDGE_ONLY = decision(["skills/a/SKILL.md"]);
const EXAMPLES_ONLY = decision(["examples/typescript/secure-agent-workflow/src/check.ts"]);
const DESKTOP_WINDOW = decision(["apps/desktop/ui/App.vue"]);
const DESKTOP_NATIVE = decision(["apps/desktop/src-tauri/src/main.rs"]);

/** What the workflow's `needs` context looks like when every job did what `raw` decided. */
function faithful(raw: string): Record<string, { result: string; outputs: Record<string, string> }> {
  const d = JSON.parse(raw) as ReturnType<typeof decide>;
  return {
    impact: { result: "success", outputs: { decision: raw } },
    checks: { result: "success", outputs: { executed: d.jobs.packageSuites.run ? "full" : "governance" } },
    test: { result: "success", outputs: { executed: d.tests.mode } },
    "worker-user": { result: "success", outputs: { executed: d.jobs.workerUser.run ? "full" : "none" } },
    rehearsal: { result: "success", outputs: { executed: d.jobs.rehearsal.run ? "full" : "none" } },
    website: { result: d.jobs.website.run ? "success" : "skipped", outputs: {} },
    "knowledge-host": { result: d.jobs.knowledgeHost.run ? "success" : "skipped", outputs: {} },
    desktop: d.jobs.desktop.run ? { result: "success", outputs: { executed: d.jobs.desktop.mode } } : { result: "skipped", outputs: {} },
    examples: { result: d.jobs.examples.run ? "success" : "skipped", outputs: {} },
    "mcp-view": { result: d.jobs.mcpView.run ? "success" : "skipped", outputs: {} },
  };
}
const withJob = (raw: string, job: string, change: { result?: string; executed?: string }): Needs => {
  const needs = faithful(raw);
  const entry = needs[job] as { result: string; outputs: Record<string, string> };
  needs[job] = {
    result: change.result ?? entry.result,
    outputs: change.executed === undefined ? entry.outputs : { ...entry.outputs, executed: change.executed },
  };
  return needs;
};

describe("the gate passes only what the decision describes", () => {
  test.each([
    ["a full run", FULL],
    ["a website-only run", WEBSITE_ONLY],
    ["a package-only run", PACKAGE_ONLY],
    ["a knowledge-only run", KNOWLEDGE_ONLY],
    ["an examples-only run", EXAMPLES_ONLY],
    ["a desktop window run", DESKTOP_WINDOW],
    ["a desktop native run", DESKTOP_NATIVE],
  ])("%s that did exactly what was decided", (_name, raw) => {
    expect(evaluate(faithful(raw), raw)).toMatchObject({ ok: true, problems: [] });
  });

  test("the desktop job must report the mode that was decided: the window's checks are not the native ones", () => {
    expect(JSON.parse(DESKTOP_WINDOW).jobs.desktop.mode).toBe("window");
    expect(JSON.parse(DESKTOP_NATIVE).jobs.desktop.mode).toBe("full");
    // A native change whose job ran only the window's checks is a false success.
    expect(evaluate(withJob(DESKTOP_NATIVE, "desktop", { executed: "window" }), DESKTOP_NATIVE).problems).toEqual([
      "desktop: expected success, executed full; got success, executed window",
    ]);
    // More than decided is a mismatch too, and so is a run that reports nothing.
    expect(evaluate(withJob(DESKTOP_WINDOW, "desktop", { executed: "full" }), DESKTOP_WINDOW).ok).toBe(false);
    expect(evaluate(withJob(DESKTOP_NATIVE, "desktop", { executed: "" }), DESKTOP_NATIVE).ok).toBe(false);
    for (const result of ["skipped", "failure", "cancelled"])
      expect([result, evaluate(withJob(DESKTOP_WINDOW, "desktop", { result }), DESKTOP_WINDOW).ok]).toEqual([result, false]);
    // Where it was routed off, a run is as wrong as a skip elsewhere.
    expect(evaluate(withJob(WEBSITE_ONLY, "desktop", { result: "success", executed: "full" }), WEBSITE_ONLY).ok).toBe(false);
    // A decision whose mode contradicts `run`, or names no known mode, is not a decision.
    for (const desktop of [
      { run: true, mode: "none", reason: "x" },
      { run: false, mode: "full", reason: "x" },
      { run: true, mode: "some", reason: "x" },
      { run: true, reason: "x" },
    ]) {
      const d = JSON.parse(DESKTOP_NATIVE);
      d.jobs.desktop = desktop;
      const raw = JSON.stringify(d);
      expect(evaluate(faithful(DESKTOP_NATIVE), raw).problems).toContain("the impact decision is missing or unreadable; every job must have run in full");
    }
  });
  test("the examples job runs only where it was decided, and may not be skipped there", () => {
    expect(JSON.parse(EXAMPLES_ONLY).jobs.examples.run).toBe(true);
    expect(JSON.parse(PACKAGE_ONLY).jobs.examples.run).toBe(false);
    expect(evaluate(withJob(EXAMPLES_ONLY, "examples", { result: "skipped" }), EXAMPLES_ONLY).ok).toBe(false);
    expect(evaluate(withJob(EXAMPLES_ONLY, "examples", { result: "failure" }), EXAMPLES_ONLY).ok).toBe(false);
    expect(evaluate(withJob(PACKAGE_ONLY, "examples", { result: "success" }), PACKAGE_ONLY).ok).toBe(false);
  });

  test("an intentional skip is accepted only where it was decided", () => {
    expect(evaluate(faithful(PACKAGE_ONLY), PACKAGE_ONLY).rows.find((r) => r.job === "website")).toMatchObject({
      expected: "skipped",
      actual: "skipped",
      ok: true,
    });
    // The same skip under a decision that wanted the site built is a failure.
    expect(evaluate(withJob(FULL, "website", { result: "skipped" }), FULL).ok).toBe(false);
    expect(evaluate(withJob(WEBSITE_ONLY, "website", { result: "skipped" }), WEBSITE_ONLY).ok).toBe(false);
  });

  test.each(EXPECTED_JOBS.map((job) => [job]))("%s failed, was cancelled, was skipped or is missing", (job) => {
    for (const result of ["failure", "cancelled", "skipped", "", "neutral"]) {
      const v = evaluate(withJob(FULL, job, { result }), FULL);
      expect([job, result, v.ok]).toEqual([job, result, false]);
    }
    const needs = faithful(FULL);
    delete needs[job];
    const v = evaluate(needs, FULL);
    expect(v.ok).toBe(false);
    expect(v.problems).toContain(`${job}: no result`);
  });

  test("a job that succeeded but did less than decided is a false success", () => {
    for (const job of ["test", "worker-user", "rehearsal"]) {
      expect([job, evaluate(withJob(FULL, job, { executed: "none" }), FULL).ok]).toEqual([job, false]);
      expect([job, evaluate(withJob(FULL, job, { executed: "" }), FULL).ok]).toEqual([job, false]);
      const needs = faithful(FULL);
      needs[job] = { result: "success", outputs: {} };
      expect([job, evaluate(needs, FULL).ok]).toEqual([job, false]);
    }
    expect(evaluate(withJob(FULL, "test", { executed: "selected" }), FULL).ok).toBe(false);
    expect(evaluate(withJob(PACKAGE_ONLY, "test", { executed: "none" }), PACKAGE_ONLY).ok).toBe(false);
  });

  test("a job that did more than decided is also a mismatch: the decision and the run must agree", () => {
    expect(evaluate(withJob(WEBSITE_ONLY, "test", { executed: "full" }), WEBSITE_ONLY).ok).toBe(false);
    expect(evaluate(withJob(PACKAGE_ONLY, "website", { result: "success" }), PACKAGE_ONLY).ok).toBe(false);
  });

  test("a routed-off job may be skipped as a job (no runner), but only where the decision routed it off", () => {
    for (const job of ["test", "worker-user", "rehearsal"]) {
      expect([job, evaluate(withJob(WEBSITE_ONLY, job, { result: "skipped" }), WEBSITE_ONLY).ok]).toEqual([job, true]);
      // The same skip where the decision runs the job is a false success.
      expect([job, evaluate(withJob(FULL, job, { result: "skipped" }), FULL).ok]).toEqual([job, false]);
    }
    // A package change runs the tests and the rehearsal: skipping either fails.
    expect(evaluate(withJob(PACKAGE_ONLY, "test", { result: "skipped" }), PACKAGE_ONLY).ok).toBe(false);
    expect(evaluate(withJob(PACKAGE_ONLY, "rehearsal", { result: "skipped" }), PACKAGE_ONLY).ok).toBe(false);
    // Skipped with a claimed no-op is still skipped, and accepted only when routed off.
    expect(evaluate(withJob(KNOWLEDGE_ONLY, "worker-user", { result: "skipped", executed: "full" }), KNOWLEDGE_ONLY).ok).toBe(true);
  });

  test("the package security and API suites in checks cannot be skipped where a package is affected", () => {
    expect(evaluate(withJob(PACKAGE_ONLY, "checks", { executed: "governance" }), PACKAGE_ONLY).ok).toBe(false);
    expect(evaluate(withJob(FULL, "checks", { executed: "governance" }), FULL).ok).toBe(false);
    expect(evaluate(withJob(FULL, "checks", { executed: "" }), FULL).ok).toBe(false);
    expect(evaluate(withJob(WEBSITE_ONLY, "checks", { executed: "governance" }), WEBSITE_ONLY).ok).toBe(true);
    // And without a decision they must have run.
    expect(evaluate(withJob(WEBSITE_ONLY, "checks", { executed: "governance" }), undefined).problems.join("\n")).toContain(
      "checks: expected success, executed full",
    );
  });

  test("a job the gate does not know is rejected", () => {
    const v = evaluate({ ...faithful(FULL), deploy: { result: "success" } }, FULL);
    expect(v.ok).toBe(false);
    expect(v.problems).toContain("unexpected job deploy");
  });

  test("without a readable decision nothing passes, even when every job ran in full", () => {
    for (const raw of [
      undefined,
      "",
      "not json",
      "{}",
      JSON.stringify({ schema: "other/v1" }),
      JSON.stringify({ ...JSON.parse(FULL), tests: { mode: "maybe" } }),
    ]) {
      const v = evaluate(faithful(FULL), raw);
      expect([raw, v.ok]).toEqual([raw, false]);
      expect(v.problems[0]).toContain("missing or unreadable");
    }
    // And with no decision, a routed-off run is rejected job by job as well.
    const v = evaluate(faithful(WEBSITE_ONLY), undefined);
    expect(v.problems.join("\n")).toContain("test: expected success, executed full; got success, executed none");
  });

  test("an empty or unreadable needs context fails", () => {
    expect(evaluate({}, FULL).problems).toHaveLength(EXPECTED_JOBS.length);
    const r = spawnSync("bun", [path.join(REPO, "tooling/ci/gate.ts")], {
      cwd: REPO,
      encoding: "utf8",
      env: { ...process.env, CI_NEEDS: "not json", CI_DECISION: FULL, GITHUB_STEP_SUMMARY: "" },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("CI gate: failed");
  });

  test("the command exits 0 for a faithful run", () => {
    const r = spawnSync("bun", [path.join(REPO, "tooling/ci/gate.ts")], {
      cwd: REPO,
      encoding: "utf8",
      env: { ...process.env, CI_NEEDS: JSON.stringify(faithful(WEBSITE_ONLY)), CI_DECISION: WEBSITE_ONLY, GITHUB_STEP_SUMMARY: "" },
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("CI gate: passed");
  });
});

describe("the test plan", () => {
  const FULL_PLAN = { mode: "full", packages: [...PACKAGE_IDS], repository: true };
  test("full is exactly bun run test", () => {
    expect(commands(parsePlan(JSON.stringify(FULL_PLAN)).plan)).toEqual([["bun", "run", "test"]]);
  });
  test("selected keeps the process groups of bun run test", () => {
    const plan = parsePlan(JSON.stringify({ mode: "selected", packages: ["mcp", "ledger", "cli"], repository: true })).plan;
    expect(commands(plan)).toEqual([
      ["bun", "test", "--isolate", "--timeout", "30000", "packages/cli"],
      ["bun", "test", "--isolate", "--timeout", "30000", "--path-ignore-patterns=**/stdio.test.ts", "packages/mcp"],
      ["bun", "run", "test:mcp-modern"],
      ["bun", "test", "--isolate", "--timeout", "30000", "packages/ledger"],
      ["bun", "run", "test:stdio"],
      ["bun", "run", "test:repo"],
    ]);
    expect(commands(parsePlan(JSON.stringify({ mode: "selected", packages: [], repository: true })).plan)).toEqual([["bun", "run", "test:repo"]]);
    expect(commands(parsePlan(JSON.stringify({ mode: "none", packages: [], repository: false })).plan)).toEqual([]);
  });
  test("the groups are the ones package.json runs, so a selected plan of every package equals the full run", () => {
    const scripts = (JSON.parse(require("node:fs").readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts.test).toBe("bun run test:packages && bun run test:repo");
    const others = PACKAGE_IDS.filter((id) => id !== "cli" && id !== "mcp")
      .map((id) => `packages/${id}`)
      .join(" ");
    expect(scripts["test:packages"]).toBe(
      `bun test --isolate --timeout 30000 packages/cli && bun test --isolate --timeout 30000 --path-ignore-patterns='**/stdio.test.ts' packages/mcp && bun run test:mcp-modern && bun test --isolate --timeout 30000 ${others} && bun run test:stdio`,
    );
    const all = commands({ mode: "selected", packages: [...PACKAGE_IDS], repository: true }).map((c) => c.join(" "));
    expect(all).toEqual([
      "bun test --isolate --timeout 30000 packages/cli",
      "bun test --isolate --timeout 30000 --path-ignore-patterns=**/stdio.test.ts packages/mcp",
      "bun run test:mcp-modern",
      `bun test --isolate --timeout 30000 ${others}`,
      "bun run test:stdio",
      "bun run test:repo",
    ]);
  });
  test.each([
    ["nothing", undefined],
    ["an empty string", ""],
    ["text", "full"],
    ["a list", "[]"],
    ["null", "null"],
    ["an unknown mode", JSON.stringify({ mode: "fast", packages: [], repository: true })],
    ["a path instead of an id", JSON.stringify({ mode: "selected", packages: ["../../etc"], repository: true })],
    ["an option instead of an id", JSON.stringify({ mode: "selected", packages: ["--preload=./x"], repository: true })],
    ["an unknown package", JSON.stringify({ mode: "selected", packages: ["mcp", "nope"], repository: true })],
    ["no repository flag", JSON.stringify({ mode: "selected", packages: ["mcp"] })],
    ["a selection of nothing", JSON.stringify({ mode: "selected", packages: [], repository: false })],
  ])("%s is not a plan: every test runs", (_name, raw) => {
    const parsed = parsePlan(raw);
    expect(parsed.fallback).toBeDefined();
    expect(parsed.plan).toEqual(FULL_PLAN as never);
  });
});
