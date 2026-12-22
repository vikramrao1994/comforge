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
  "continue-on-error"?: boolean;
  concurrency?: { group: string; "cancel-in-progress": boolean };
  defaults?: { run?: { "working-directory"?: string } };
  permissions?: Record<string, string>;
  steps: { id?: string; if?: string; name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> }[];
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

describe("the Bun each job runs", () => {
  const bunOf = (f: string, job: string) => String(load(f).jobs[job]?.steps.find((s) => s.uses?.startsWith("oven-sh/setup-bun@"))?.with?.["bun-version"]);
  test("a job that runs the repository's suites has the lost child exit fixed (oven-sh/bun#44581, 1.4.3)", () => {
    const suites = ["ci.yml", "release.yml"].flatMap((f) =>
      Object.entries(load(f).jobs)
        .filter(([, job]) => job.steps.some((s) => /bun test --isolate|tooling\/ci\/runTests\.ts|release:rehearse/.test(s.run ?? "")))
        .map(([name]) => [f, name] as const),
    );
    expect(suites.map(([, name]) => name).sort()).toEqual(["candidate", "checks", "rehearsal", "test", "worker-user"]);
    for (const [f, name] of suites) expect([name, Bun.semver.satisfies(bunOf(f, name), ">=1.4.3")]).toEqual([name, true]);
    expect(new Set(suites.map(([f, name]) => bunOf(f, name))).size).toBe(1);
  });
  test("the desktop jobs run exactly the runtime the application ships", () => {
    const { comforge } = JSON.parse(readFileSync(path.join(REPO, "apps/desktop/package.json"), "utf8")) as { comforge: { runtime: string } };
    expect(bunOf("ci.yml", "desktop")).toBe(comforge.runtime);
    for (const job of Object.keys(load("desktop-release.yml").jobs)) expect([job, bunOf("desktop-release.yml", job)]).toEqual([job, comforge.runtime]);
  });
});

describe("ci.yml", () => {
  const wf = load("ci.yml");
  const needs = (job: string) => [wf.jobs[job]?.needs ?? []].flat();
  test("writes nothing and publishes nothing; only the knowledge deployment holds a credential", () => {
    const { "knowledge-deploy": deploy, ...rest } = wf.jobs;
    expect(JSON.stringify(rest)).not.toContain("secrets.");
    expect(JSON.stringify(deploy)).toContain("secrets.");
    expect(wf.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(rest)) expect(job.permissions).toBeUndefined();
    expect(deploy?.permissions).toEqual({ contents: "read", actions: "read" });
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
    expect(Object.keys(classify?.env ?? {}).sort()).toEqual(
      ["CI_BASE_DECISION", "CI_EVENT", "CI_PR_BASE", "CI_PR_HEAD", "CI_PUSH_AFTER", "CI_PUSH_BEFORE", "CI_REF"].sort(),
    );
    // The base branch's decision reaches the classifier as a file path the workflow composes from
    // the runner's own temporary directory, never from the event.
    expect(classify?.env?.CI_BASE_DECISION).toBe(expr("github.event_name == 'pull_request' && format('{0}/base-impact.json', runner.temp) || ''"));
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
    // Browsers come without apt unless a launch probe fails, and diagrams are re-rendered offline.
    const browsers = runs.find((r) => r.startsWith("bunx playwright install chromium")) ?? "";
    expect(browsers).not.toContain("--with-deps");
    expect(browsers).toMatch(/if ! bun -e .*chromium\.launch/);
    expect(runs).toContain("bun run diagrams:check");
    expect(runs.indexOf("bun run diagrams:check")).toBeGreaterThan(runs.indexOf(browsers));
  });
  test("the desktop job runs unless the decision says no, installs only its own lockfile, and neither signs nor publishes", () => {
    const job = wf.jobs.desktop as Job;
    expect(job.if).toBe(expr("!cancelled() && needs.impact.outputs.desktop != 'false'"));
    const runs = job.steps.map((s) => s.run ?? "");
    expect(runs).toContain("bun install --frozen-lockfile");
    expect(runs.join("\n")).not.toContain("harness:install");
    expect((job as unknown as { defaults: { run: { "working-directory": string } } }).defaults.run["working-directory"]).toBe("apps/desktop");
    // Candidates only: no signing identity, no notarization, no release, no credential.
    expect(runs.filter((r) => /codesign|notar|gh release|APPLE_|secret/i.test(r))).toEqual([]);
    expect(JSON.stringify(job)).not.toContain("secrets.");
    // The order that makes the result mean something: tests before the build, the packaged smoke test last.
    const at = (needle: string) => runs.findIndex((r) => r.includes(needle));
    for (const needle of [
      "bun run check:types",
      "bun run test:engine",
      "bun run test:ui",
      "bun run test:e2e",
      "bun run test:native",
      "tauri build",
      "bun run smoke",
    ])
      expect([needle, at(needle) >= 0]).toEqual([needle, true]);
    expect(at("bun run test:native")).toBeLessThan(at("tauri build"));
    expect(at("tauri build")).toBeLessThan(at("bun run smoke"));
    // Two modes (tooling/ci/impact.ts): the window's checks run in both; everything the window
    // mode leaves out is a step that runs only in full, and without a decision the mode is full.
    const env = (job as unknown as { env: Record<string, string> }).env;
    expect(env.MODE).toBe(expr("needs.impact.outputs.desktop-mode == 'window' && 'window' || 'full'"));
    const cond = (needle: string) => String((job.steps.find((s) => (s.run ?? "").includes(needle)) as { if?: string }).if ?? "");
    for (const needle of ["bun run check:types", "bun run test:ui", "bun run test:e2e"]) expect([needle, cond(needle)]).toEqual([needle, ""]);
    for (const needle of ["bun run test:engine", "engine:build", "cargo clippy", "bun run test:native", "tauri build"])
      expect([needle, cond(needle)]).toEqual([needle, "env.MODE == 'full'"]);
    for (const step of job.steps.filter((s) => (s.run ?? "").includes("bun run smoke"))) expect((step as { if?: string }).if).toContain("env.MODE == 'full'");
    const windowBundle = job.steps.find((s) => (s as { if?: string }).if === "env.MODE == 'window'") as { run: string };
    expect(windowBundle.run).toBe("bun run ui:build");
    // The cells are constants the classifier chose; the fallback is both targets.
    const matrix = (job as unknown as { strategy: { matrix: { include: string } } }).strategy.matrix.include;
    expect(matrix).toContain("fromJSON(needs.impact.outputs.desktop-matrix ||");
    expect(JSON.parse(matrix.slice(matrix.indexOf("'[") + 1, matrix.lastIndexOf("]'") + 1))).toEqual([
      { os: "macos-latest", target: "aarch64-apple-darwin" },
      { os: "ubuntu-latest", target: "x86_64-unknown-linux-gnu" },
    ]);
    expect((job as unknown as { outputs: { executed: string } }).outputs.executed).toBe(expr("steps.done.outputs.executed"));
    expect(job.steps.at(-1)?.run).toBe('echo "executed=$MODE" >> "$GITHUB_OUTPUT"');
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
    // The knowledge deployment jobs are outside the gate: they run after it, on main only.
    expect(Object.keys(wf.jobs).sort()).toEqual([...EXPECTED_JOBS, "gate", "knowledge-build", "knowledge-deploy"].sort());
    const step = gate.steps.at(-1);
    expect(step?.run).toBe("bun tooling/ci/gate.ts");
    expect(step?.env).toEqual({ CI_NEEDS: expr("toJSON(needs)"), CI_DECISION: expr("needs.impact.outputs.decision") });
  });
  describe("the knowledge host deployment", () => {
    const build = wf.jobs["knowledge-build"] as Job;
    const deploy = wf.jobs["knowledge-deploy"] as Job;
    const MAIN_PUSH =
      "github.event_name == 'push' && github.ref == 'refs/heads/main' && github.repository == 'vikramrao1994/comforge' && vars.KNOWLEDGE_DEPLOY == 'enabled'";
    test("runs only for a push to main of this repository, with the owner's switch on, and the deployment only after the gate", () => {
      expect(build.if).toBe(expr(MAIN_PUSH));
      expect(needs("knowledge-build")).toEqual([]);
      expect(deploy.if).toBe(
        expr(
          `${MAIN_PUSH} && needs.gate.result == 'success' && needs.knowledge-build.result == 'success' && needs.knowledge-build.outputs.worker-sha256 != ''`,
        ),
      );
      expect(needs("knowledge-deploy").sort()).toEqual(["gate", "knowledge-build"]);
    });
    test("never changes CI's conclusion: both jobs continue on error and the gate does not wait for them", () => {
      expect(build["continue-on-error"]).toBe(true);
      expect(deploy["continue-on-error"]).toBe(true);
      expect(needs("gate")).not.toContain("knowledge-build");
      expect(needs("gate")).not.toContain("knowledge-deploy");
    });
    test("the exact pushed commit is checked out without persisted credentials, and confirmed", () => {
      for (const job of [build, deploy]) {
        const checkout = job.steps.find((s) => (s.uses ?? "").startsWith("actions/checkout@"));
        expect(checkout?.with).toMatchObject({ "persist-credentials": false });
        expect(checkout?.with?.ref).toBeUndefined();
        expect(job.steps.map((s) => s.run)).toContain('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"');
        expect(job.defaults?.run?.["working-directory"]).toBe("apps/knowledge-mcp");
        expect(job.steps.map((s) => s.run)).toContain("bun install --frozen-lockfile");
        expect(JSON.stringify(job)).not.toContain("harness:install");
      }
    });
    test("only the activation step sees the Cloudflare credential, through the main-restricted environment", () => {
      expect(JSON.stringify(build)).not.toContain("secrets.");
      expect(build.environment).toBeUndefined();
      expect(deploy.environment).toBe("knowledge-production");
      const withSecret = deploy.steps.filter((s) => JSON.stringify(s).includes("secrets."));
      expect(withSecret.map((s) => s.name)).toEqual(["Verify, gate, activate, read back, probe"]);
      const env = withSecret[0]?.env ?? {};
      expect(Object.entries(env).filter(([, v]) => v.includes("secrets."))).toEqual([["CLOUDFLARE_API_TOKEN", expr("secrets.CLOUDFLARE_API_TOKEN")]]);
    });
    test("fixed commands; the bundle checksum travels as a job output, which the artifact cannot change", () => {
      expect(build.steps.find((s) => s.id === "build")?.run).toBe(
        'bun scripts/deploy.ts build --revision "$GITHUB_SHA" --out "$RUNNER_TEMP/knowledge-artifact"',
      );
      expect(build.outputs).toEqual({ "worker-sha256": expr("steps.build.outputs.worker-sha256") });
      const activate = deploy.steps.find((s) => (s.run ?? "").includes("deploy.ts activate"));
      expect(activate?.run).toBe(
        'bun scripts/deploy.ts activate --revision "$GITHUB_SHA" --ci-run "$GITHUB_RUN_ID" --artifact "$RUNNER_TEMP/knowledge-artifact" --worker-sha256 "$WORKER_SHA256" --record "$RUNNER_TEMP/deployment.json"',
      );
      expect(activate?.env?.WORKER_SHA256).toBe(expr("needs.knowledge-build.outputs.worker-sha256"));
      // Only this run's artifact: no run id, repository or token that would reach another run's.
      const downloads = deploy.steps.filter((s) => (s.uses ?? "").startsWith("actions/download-artifact@"));
      expect(downloads.map((s) => s.with)).toEqual([{ name: "knowledge-artifact", path: `${expr("runner.temp")}/knowledge-artifact` }]);
    });
    test("activations are serialized, and one in progress is never cancelled", () => {
      expect(deploy.concurrency).toEqual({ group: "knowledge-production", "cancel-in-progress": false });
    });
  });

  test("the website's sources name this workflow, the only one that builds the site", () => {
    expect(WEBSITE_SOURCES as readonly string[]).toContain(".github/workflows/ci.yml");
  });
});
