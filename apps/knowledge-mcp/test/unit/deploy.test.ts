import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  activeVersionId,
  assessCi,
  type CiVerdict,
  decideDeploy,
  versionTag,
} from "../../scripts/deploy.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const PASSED: CiVerdict = { state: "passed" };
const base = {
  branch: "main",
  commit: B,
  mainHead: B,
  activeTag: A,
  activeIsAncestor: true,
  firstDeployment: false,
  ci: PASSED,
} as const;

describe("the guarded deploy", () => {
  test("advances production only from an ancestor, at the head of main, after CI passed", () => {
    expect(decideDeploy(base)).toMatchObject({ deploy: true });
  });

  test("refuses every unsafe or unknown situation", () => {
    const cases: [string, Partial<Parameters<typeof decideDeploy>[0]>, 0 | 1][] = [
      ["another branch", { branch: "feature" }, 0],
      ["superseded by a newer push", { mainHead: "c".repeat(40) }, 0],
      ["already active", { activeTag: B }, 0],
      ["main unreadable", { mainHead: null }, 1],
      ["an out-of-order build (active is not an ancestor)", { activeIsAncestor: false }, 1],
      ["history missing", { activeIsAncestor: null }, 1],
      ["active version without a commit tag", { activeTag: null }, 1],
      ["first deployment without authorization", { activeTag: "none" }, 1],
      ["malformed commit", { commit: "HEAD", mainHead: "HEAD" }, 1],
      ["CI still running", { ci: { state: "pending", detail: "in_progress" } }, 1],
      ["CI failed", { ci: { state: "failed", detail: "failure" } }, 1],
      ["no CI run for this commit", { ci: { state: "missing", detail: "none" } }, 1],
      ["CI unreadable", { ci: { state: "unreadable", detail: "rate limited" } }, 1],
      ["host routed off by CI", { ci: { state: "not-affected" } }, 0],
    ];
    for (const [name, over, exit] of cases)
      expect({ name, d: decideDeploy({ ...base, ...over }) }).toMatchObject({
        name,
        d: { deploy: false, exit },
      });
    expect(decideDeploy({ ...base, activeTag: "none", firstDeployment: true }).deploy).toBe(true);
    // A first deployment still needs CI.
    expect(
      decideDeploy({
        ...base,
        activeTag: "none",
        firstDeployment: true,
        ci: { state: "pending", detail: "queued" },
      }).deploy,
    ).toBe(false);
    expect(decideDeploy({ ...base, ci: "not-required" }).deploy).toBe(true);
  });

  test("reads the active version and its tag, and nothing that is not there", () => {
    expect(activeVersionId({ versions: [{ version_id: "v1", percentage: 100 }] })).toBe("v1");
    expect(
      activeVersionId({
        versions: [
          { version_id: "v1", percentage: 50 },
          { version_id: "v2", percentage: 50 },
        ],
      }),
    ).toBeNull();
    expect(activeVersionId(null)).toBeNull();
    expect(versionTag({ annotations: { "workers/tag": A } })).toBe(A);
    expect(versionTag({ annotations: {} })).toBeNull();
  });
});

describe("the exact-head CI verdict", () => {
  const REPO = { full_name: "vikramrao1994/comforge" };
  const run = (over: Record<string, unknown> = {}) => ({
    id: 10,
    path: ".github/workflows/ci.yml",
    event: "push",
    head_branch: "main",
    head_sha: B,
    status: "completed",
    conclusion: "success",
    head_repository: REPO,
    repository: REPO,
    ...over,
  });
  const job = (name: string, conclusion: string, head_sha = B) => ({ name, conclusion, head_sha });
  const HOST = "Knowledge MCP host · snapshot, Worker build, workerd tests";
  const okJobs = {
    jobs: [job("Impact routing", "success"), job(HOST, "success"), job("CI gate", "success")],
  };
  const verdict = (runs: unknown[], jobs: unknown = okJobs) =>
    assessCi(B, { workflow_runs: runs }, () => jobs);

  test("passes only the push run of ci.yml on main at exactly this commit, with gate and host green", () => {
    expect(verdict([run()])).toEqual({ state: "passed" });
  });

  test("a pending, failed or cancelled run does not pass", () => {
    expect(verdict([run({ status: "in_progress", conclusion: null })]).state).toBe("pending");
    expect(verdict([run({ status: "queued", conclusion: null })]).state).toBe("pending");
    expect(verdict([run({ conclusion: "failure" })]).state).toBe("failed");
    expect(verdict([run({ conclusion: "cancelled" })]).state).toBe("failed");
  });

  test("runs that are not this repository's push to main at this commit are ignored", () => {
    for (const over of [
      { head_sha: A }, // another commit
      { event: "pull_request" }, // a pull request run, even at the same head
      { event: "workflow_dispatch" },
      { head_branch: "feature" },
      { path: ".github/workflows/other.yml" }, // another workflow, even one named CI
      { head_repository: { full_name: "someone/fork" } },
      { repository: { full_name: "someone/fork" } },
      { id: "10" },
    ])
      expect({ over, v: verdict([run(over)]).state }).toEqual({ over, v: "missing" });
    expect(verdict([]).state).toBe("missing");
  });

  test("the newest matching run decides (a later failing re-push wins over an older success)", () => {
    expect(verdict([run({ id: 10 }), run({ id: 11, conclusion: "failure" })]).state).toBe("failed");
    expect(verdict([run({ id: 12 }), run({ id: 11, conclusion: "failure" })]).state).toBe("passed");
  });

  test("the gate and the host job must each be present once, for this commit, and green", () => {
    const states = (jobs: unknown) => verdict([run()], jobs).state;
    expect(states({ jobs: [job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success")] })).toBe("failed");
    expect(states({ jobs: [...okJobs.jobs, job("CI gate", "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success", A), job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "failure"), job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success"), job(HOST, "failure")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success"), job(HOST, "cancelled")] })).toBe("failed");
    expect(verdict([run()], { jobs: [job("CI gate", "success"), job(HOST, "skipped")] })).toEqual({
      state: "not-affected",
    });
    expect(states(null)).toBe("unreadable");
  });

  test("malformed API answers are unreadable, never passed", () => {
    expect(assessCi(B, null, () => okJobs).state).toBe("unreadable");
    expect(assessCi(B, { message: "API rate limit exceeded" }, () => okJobs).state).toBe(
      "unreadable",
    );
  });

  test("the live GitHub shape: main before this host existed has no host job, so nothing deploys", () => {
    const live = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, "..", "fixtures", "github-ci-ac5408f.json"),
        "utf8",
      ),
    );
    const sha = live.runs.workflow_runs[0].head_sha as string;
    expect(assessCi(sha, live.runs, () => live.jobs)).toEqual({
      state: "failed",
      detail: "Knowledge MCP host: not exactly one",
    });
    // The same answer with a green host job added passes: the fields read are the real ones.
    const withHost = { jobs: [...live.jobs.jobs, job(HOST, "success", sha)] };
    expect(assessCi(sha, live.runs, () => withHost)).toEqual({ state: "passed" });
  });
});
