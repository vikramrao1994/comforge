import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { WEBSITE_SOURCES } from "../../apps/website/lib/sources";
import { EXPECTED_JOBS } from "../../tooling/ci/gate";

type Job = {
  name?: string;
  if?: string;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  environment?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  steps: { id?: string; if?: string; name?: string; run?: string; uses?: string; env?: Record<string, string> }[];
};
/** A GitHub Actions expression as it appears in the workflow text. */
const expr = (body: string) => `${"$"}{{ ${body} }}`;
const REPO = path.resolve(import.meta.dir, "../..");
const load = (f: string) =>
  Bun.YAML.parse(readFileSync(path.join(REPO, ".github/workflows", f), "utf8")) as {
    on: unknown;
    permissions: Record<string, string>;
    concurrency?: { group: string; "cancel-in-progress": string | boolean };
    jobs: Record<string, Job>;
  };

describe("release.yml", () => {
  const wf = load("release.yml");
  test("starts only after green CI on main or by dispatch, read-only by default, one run at a time", () => {
    expect(Object.keys(wf.on as object).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
    const run = (wf.on as { workflow_run: { workflows: string[]; types: string[]; branches: string[] } }).workflow_run;
    expect(run).toEqual({ workflows: ["CI"], types: ["completed"], branches: ["main"] });
    expect(wf.permissions).toEqual({ contents: "read" });
  });
  test("only the release job sees a credential, through the main-restricted environment", () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      const usesSecret = JSON.stringify(job).includes("secrets.");
      expect([name, usesSecret]).toEqual([name, name === "release"]);
    }
    expect(wf.jobs.release?.environment).toBe("comforge-release");
  });
  test("only the release job publishes, only when this repository is the active publisher", () => {
    expect(wf.jobs.release?.if).toContain("vars.COMFORGE_PUBLISHER == 'comforge'");
    expect(wf.jobs.candidate?.if ?? "").not.toContain("COMFORGE_PUBLISHER");
    expect(wf.jobs.authorize).toBeUndefined();
  });
  test("the exact branch is checked before any step that receives a secret", () => {
    const steps = wf.jobs.release?.steps ?? [];
    const first = steps.findIndex((s) => JSON.stringify(s).includes("secrets."));
    expect(steps[0]?.run).toBe('test "$GITHUB_REF" = "refs/heads/main"');
    expect(first).toBeGreaterThan(0);
  });
  test("every action is pinned to a full commit SHA", () => {
    for (const f of ["release.yml", "ci.yml"])
      for (const job of Object.values(load(f).jobs)) for (const s of job.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});

describe("ci.yml", () => {
  const wf = load("ci.yml");
  const needs = (job: string) => [wf.jobs[job]?.needs ?? []].flat();
  test("holds no credential, writes nothing, deploys nothing and publishes nothing", () => {
    const text = JSON.stringify(wf);
    expect(text).not.toContain("secrets.");
    expect(wf.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(wf.jobs)) expect(job.permissions).toBeUndefined();
    const commands = Object.values(wf.jobs)
      .flatMap((job) => job.steps.map((s) => `${s.run ?? ""} ${s.uses ?? ""}`))
      .join("\n")
      .toLowerCase();
    for (const word of ["wrangler deploy", "npm publish", "bun publish", "gh release", "vercel", "git push"]) expect(commands).not.toContain(word);
  });
  test("always starts: no path filter can leave a required check pending", () => {
    const on = wf.on as Record<string, unknown>;
    expect(Object.keys(on).sort()).toEqual(["merge_group", "pull_request", "push", "schedule", "workflow_dispatch"]);
    expect(on.push).toEqual({ branches: ["main"] });
    expect(JSON.stringify(on)).not.toContain("paths");
  });
  test("only a pull request's superseded run is cancelled; a run on main never is", () => {
    expect(wf.concurrency).toEqual({
      group: `ci-${expr("github.event_name == 'pull_request' && github.ref || github.run_id")}`,
      "cancel-in-progress": expr("github.event_name == 'pull_request'"),
    });
  });
  test("tests every supported runtime on Linux and macOS", () => {
    const matrix = (wf.jobs.test as unknown as { strategy: { matrix: { os: string[]; node: number[] } } }).strategy.matrix;
    expect(matrix.os).toEqual(["ubuntu-latest", "macos-latest"]);
    expect(matrix.node).toEqual([22, 24, 26]);
  });
  test("event values and changed paths never reach a command line", () => {
    for (const [name, job] of Object.entries(wf.jobs))
      for (const s of job.steps) if (s.run) expect([name, s.run.includes(expr("").slice(0, 3))]).toEqual([name, false]);
    const classify = wf.jobs.impact?.steps.find((s) => s.id === "classify");
    expect(classify?.run).toBe("bun tooling/ci/impact.ts --out ci-impact.json");
    expect(Object.keys(classify?.env ?? {}).sort()).toEqual(["CI_EVENT", "CI_PR_BASE", "CI_PR_HEAD", "CI_PUSH_AFTER", "CI_PUSH_BEFORE", "CI_REF"].sort());
    // The classifier runs before any install: no dependency's code sees the event.
    expect(wf.jobs.impact?.steps.some((s) => (s.run ?? "").includes("install"))).toBe(false);
  });
  test("a required job that is routed off still reports, unless the owner switched to job-level skips", () => {
    const routedOff: Record<string, string> = {
      test: "needs.impact.outputs.tests != 'none'",
      "worker-user": "needs.impact.outputs.worker-user != 'false'",
      rehearsal: "needs.impact.outputs.rehearsal != 'false'",
    };
    for (const id of ["test", "worker-user", "rehearsal"]) {
      const job = wf.jobs[id] as Job;
      // The job runs unless the switch is on AND the decision routed it off; an empty output (the
      // classifier failed) never equals 'none' or 'false', so a failed classifier runs every job.
      expect([id, job.if]).toEqual([id, expr(`!cancelled() && needs.checks.result == 'success' && (vars.CI_SKIP_ROUTED_JOBS != 'true' || ${routedOff[id]})`)]);
      expect(needs(id).sort()).toEqual(["checks", "impact"]);
      // An empty output (the classifier failed) means full work, never none.
      expect(job.env?.MODE).toMatch(/\|\| 'full' \}\}$/);
      const last = job.steps.at(-1);
      expect(last).toEqual({ name: "Report what ran", id: "done", run: 'echo "executed=$MODE" >> "$GITHUB_OUTPUT"' });
      expect(job.outputs).toEqual({ executed: expr("steps.done.outputs.executed") });
      const [notice, ...work] = job.steps.slice(0, -1);
      expect(notice?.if).toBe("env.MODE == 'none'");
      for (const s of work) expect([id, s.name ?? s.uses, (s.if ?? "").includes("env.MODE != 'none'")]).toEqual([id, s.name ?? s.uses, true]);
    }
  });
  test("checks always runs, even when the classifier failed, and runs the package suites unless told not to", () => {
    const job = wf.jobs.checks as Job;
    expect(job.if).toBe(expr("!cancelled()"));
    expect(needs("checks")).toEqual(["impact"]);
    expect(job.env?.PACKAGE_SUITES).toBe(expr("needs.impact.outputs.package-suites == 'false' && 'governance' || 'full'"));
    const conditional = job.steps.filter((s) => s.if !== undefined);
    expect(conditional.map((s) => s.if)).toEqual(["env.PACKAGE_SUITES == 'full'", "env.PACKAGE_SUITES == 'full'"]);
    // Governance never depends on the decision.
    const always = job.steps
      .filter((s) => s.if === undefined)
      .map((s) => s.run ?? "")
      .join("\n");
    for (const command of ["bun run lint", "bun run typecheck", "bun run validate", "tests/repository", "tests/ci", "bun run release:plan"])
      expect(always).toContain(command);
    expect(job.steps.at(-1)).toEqual({ name: "Report what ran", id: "done", run: 'echo "executed=$PACKAGE_SUITES" >> "$GITHUB_OUTPUT"' });
  });
  test("the website job runs unless the decision says no, and installs only its own lockfile", () => {
    const job = wf.jobs.website as Job;
    expect(job.if).toBe(expr("!cancelled() && needs.impact.outputs.website != 'false'"));
    const runs = job.steps.map((s) => s.run ?? "");
    expect(runs).toContain("bun install --frozen-lockfile");
    expect(runs.join("\n")).not.toContain("harness:install");
    expect((job as unknown as { defaults: { run: { "working-directory": string } } }).defaults.run["working-directory"]).toBe("apps/website");
    // No command names a host or a deployment; `hosting:check` is a Wrangler dry run.
    expect(runs.filter((r) => /wrangler|cloudflare|deploy/i.test(r))).toEqual([]);
    expect(runs).toContain("bun run hosting:check");
  });
  test("the knowledge host job runs unless the decision says no, installs only its own lockfile and uploads nothing", () => {
    const job = wf.jobs["knowledge-host"] as Job;
    expect(job.if).toBe(expr("!cancelled() && needs.impact.outputs.knowledge-host != 'false'"));
    const runs = job.steps.map((s) => s.run ?? "");
    expect(runs).toContain("bun install --frozen-lockfile");
    expect(runs.join("\n")).not.toContain("harness:install");
    expect((job as unknown as { defaults: { run: { "working-directory": string } } }).defaults.run["working-directory"]).toBe("apps/knowledge-mcp");
    // `hosting:check` is a Wrangler dry run; no command names a deployment or a credential.
    expect(runs.filter((r) => /wrangler|cloudflare|deploy|secret/i.test(r))).toEqual([]);
    expect(runs).toContain("bun run hosting:check");
    expect(runs).toContain("bun run test:integration");
  });
  test("the gate always runs and depends on exactly the jobs it evaluates", () => {
    const gate = wf.jobs.gate as Job;
    expect(gate.if).toBe("always()");
    expect(needs("gate").sort()).toEqual([...EXPECTED_JOBS].sort());
    expect(Object.keys(wf.jobs).sort()).toEqual([...EXPECTED_JOBS, "gate"].sort());
    const step = gate.steps.at(-1);
    expect(step?.run).toBe("bun tooling/ci/gate.ts");
    expect(step?.env).toEqual({ CI_NEEDS: expr("toJSON(needs)"), CI_DECISION: expr("needs.impact.outputs.decision") });
  });
  test("the website's sources name this workflow, the only one that builds the site", () => {
    expect(WEBSITE_SOURCES as readonly string[]).toContain(".github/workflows/ci.yml");
  });
});
