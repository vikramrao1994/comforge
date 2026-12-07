/**
 * `bun scripts/deploy.ts [--env production|staging] [--plan]` — the deploy command Cloudflare
 * Workers Builds runs for this Worker on `main` (apps/knowledge-mcp/README.md, "Deployment").
 * Workers Builds holds the Cloudflare credential; GitHub Actions never does.
 *
 * It deploys only when every check passes, and otherwise exits without deploying:
 *   1. the build is for `main` and its commit is the current head of `main` on GitHub (a newer
 *      push supersedes it; that build deploys instead);
 *   2. production only: GitHub Actions' own `CI` run (.github/workflows/ci.yml) for exactly this
 *      commit, started by the push to `main` of this repository, completed successfully, and in
 *      it the `CI gate` job and the `Knowledge MCP host` job both succeeded. It is read from the
 *      workflow-run API, which only GitHub Actions writes, so a check run another app posts
 *      cannot satisfy it, and a pull request, fork or other-commit run does not match. Workers
 *      Builds starts at the same push as CI, so a pending run is polled (at most 15 minutes);
 *      a host job that impact routing skipped means the host is not affected, and nothing
 *      deploys;
 *   3. the active version's tag names a commit that is an ancestor of this one (no out-of-order
 *      build can move production back); a first deployment needs KNOWLEDGE_FIRST_DEPLOYMENT=1;
 *   4. the snapshot of exactly this commit builds and verifies, and the Worker bundles;
 *   5. `wrangler deploy --tag <commit>` creates and activates the version (code and knowledge
 *      together), and a readback confirms the active version carries this commit's tag.
 * Superseded, already-active and not-affected builds exit 0 (nothing to do); every other refusal
 * exits 1. GITHUB_READ_TOKEN (a fine-grained token with read-only Actions access to this one
 * repository) raises GitHub's anonymous rate limit; it is optional and never needs write access.
 *
 * Residual race: two builds can pass check 1 and 2 at nearly the same time. Workers Builds runs
 * one build at a time on the Free plan; on Paid, the readback in step 4 reports a mismatch.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const APP = path.join(import.meta.dirname, "..");
const SHA = /^[0-9a-f]{40}$/;
export const GITHUB_REPOSITORY = "vikramrao1994/comforge";
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const CI_GATE_JOB = "CI gate";
export const HOST_JOB_PREFIX = "Knowledge MCP host";

/** What GitHub Actions says about this exact commit. */
export type CiVerdict =
  | { state: "passed" }
  | { state: "not-affected" }
  | { state: "pending" | "failed" | "missing" | "unreadable"; detail: string };

interface WorkflowRun {
  id?: unknown;
  path?: unknown;
  event?: unknown;
  head_branch?: unknown;
  head_sha?: unknown;
  status?: unknown;
  conclusion?: unknown;
  head_repository?: { full_name?: unknown } | null;
  repository?: { full_name?: unknown } | null;
}
interface WorkflowJob {
  name?: unknown;
  conclusion?: unknown;
  head_sha?: unknown;
}

/**
 * The CI verdict for `commit`, from `GET /repos/{repo}/actions/runs?head_sha=…&event=push` and
 * that run's `GET …/runs/{id}/jobs`. Only a run of ci.yml, started by a push to `main` of this
 * repository at exactly this commit, counts; of several (a re-push), the newest decides.
 */
export function assessCi(
  commit: string,
  runsJson: unknown,
  jobsFor: (runId: number) => unknown,
): CiVerdict {
  const runs = (runsJson as { workflow_runs?: WorkflowRun[] } | null)?.workflow_runs;
  if (!Array.isArray(runs)) return { state: "unreadable", detail: "no workflow runs" };
  const own = runs
    .filter(
      (r) =>
        r.path === CI_WORKFLOW_PATH &&
        r.event === "push" &&
        r.head_branch === "main" &&
        r.head_sha === commit &&
        r.head_repository?.full_name === GITHUB_REPOSITORY &&
        r.repository?.full_name === GITHUB_REPOSITORY &&
        typeof r.id === "number",
    )
    .sort((a, b) => (b.id as number) - (a.id as number));
  const run = own[0];
  if (!run) return { state: "missing", detail: "no CI run for a push to main at this commit" };
  if (run.status !== "completed")
    return { state: "pending", detail: `CI run ${run.id} is ${String(run.status)}` };
  if (run.conclusion !== "success")
    return { state: "failed", detail: `CI run ${run.id} concluded ${String(run.conclusion)}` };
  const jobs = (jobsFor(run.id as number) as { jobs?: WorkflowJob[] } | null)?.jobs;
  if (!Array.isArray(jobs)) return { state: "unreadable", detail: `jobs of CI run ${run.id}` };
  const named = (match: (name: string) => boolean) =>
    jobs.filter((j) => typeof j.name === "string" && match(j.name) && j.head_sha === commit);
  const gate = named((n) => n === CI_GATE_JOB);
  const host = named((n) => n.startsWith(HOST_JOB_PREFIX));
  if (gate.length !== 1 || gate[0]?.conclusion !== "success")
    return {
      state: "failed",
      detail: `${CI_GATE_JOB}: ${gate.length === 1 ? String(gate[0]?.conclusion) : "not exactly one"}`,
    };
  if (host.length !== 1) return { state: "failed", detail: `${HOST_JOB_PREFIX}: not exactly one` };
  if (host[0]?.conclusion === "skipped") return { state: "not-affected" };
  if (host[0]?.conclusion !== "success")
    return { state: "failed", detail: `${HOST_JOB_PREFIX}: ${String(host[0]?.conclusion)}` };
  return { state: "passed" };
}

export type DeployDecision =
  | { deploy: true; reason: string }
  | { deploy: false; exit: 0 | 1; reason: string };

export function decideDeploy(input: {
  branch: string | undefined;
  commit: string;
  mainHead: string | null;
  activeTag: string | null | "none";
  activeIsAncestor: boolean | null;
  firstDeployment: boolean;
  /** Production requires a verdict; staging passes "not-required". */
  ci: CiVerdict | "not-required";
}): DeployDecision {
  if (input.branch !== "main")
    return {
      deploy: false,
      exit: 0,
      reason: `branch ${input.branch ?? "(unknown)"} never deploys`,
    };
  if (!SHA.test(input.commit))
    return { deploy: false, exit: 1, reason: "the build commit is unknown" };
  if (!input.mainHead)
    return { deploy: false, exit: 1, reason: "the head of main could not be read" };
  if (input.mainHead !== input.commit)
    return {
      deploy: false,
      exit: 0,
      reason: `superseded: main is now ${input.mainHead.slice(0, 12)}`,
    };
  if (input.ci !== "not-required") {
    if (input.ci.state === "not-affected")
      return {
        deploy: false,
        exit: 0,
        reason: "CI routed the knowledge host off at this commit: the host is not affected",
      };
    if (input.ci.state !== "passed")
      return {
        deploy: false,
        exit: 1,
        reason: `CI has not passed for exactly this commit (${input.ci.state}: ${input.ci.detail})`,
      };
  }
  if (input.activeTag === "none")
    return input.firstDeployment
      ? { deploy: true, reason: "first deployment, authorized by KNOWLEDGE_FIRST_DEPLOYMENT=1" }
      : {
          deploy: false,
          exit: 1,
          reason: "no active version found; a first deployment needs KNOWLEDGE_FIRST_DEPLOYMENT=1",
        };
  if (input.activeTag === null || !SHA.test(input.activeTag))
    return {
      deploy: false,
      exit: 1,
      reason: "the active version carries no commit tag; refusing to guess",
    };
  if (input.activeTag === input.commit)
    return { deploy: false, exit: 0, reason: "this commit is already active" };
  if (input.activeIsAncestor !== true)
    return {
      deploy: false,
      exit: 1,
      reason: `the active commit ${input.activeTag.slice(0, 12)} is not an ancestor of this one (or its history is missing); an out-of-order build never deploys`,
    };
  return {
    deploy: true,
    reason: `advances ${input.activeTag.slice(0, 12)} → ${input.commit.slice(0, 12)}`,
  };
}

/** The tag of the version at 100% in `wrangler deployments status --json` + `versions view --json`. */
export function activeVersionId(statusJson: unknown): string | null {
  const s = statusJson as { versions?: { version_id?: unknown; percentage?: unknown }[] } | null;
  const full = (s?.versions ?? []).find((v) => v.percentage === 100);
  return typeof full?.version_id === "string" ? full.version_id : null;
}
export function versionTag(viewJson: unknown): string | null {
  const v = viewJson as { annotations?: Record<string, unknown> } | null;
  const tag = v?.annotations?.["workers/tag"];
  return typeof tag === "string" ? tag : null;
}

/** Reads the CI verdict from GitHub, polling every 30 s while the run is pending, for `waitMs`. */
async function readCi(commit: string, waitMs: number): Promise<CiVerdict> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "comforge-knowledge-mcp-deploy",
    "x-github-api-version": "2022-11-28",
  };
  const token = process.env.GITHUB_READ_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;
  const api = `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions`;
  const get = async (url: string): Promise<unknown> => {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    return r.ok ? r.json() : null;
  };
  const deadline = Date.now() + waitMs;
  for (;;) {
    let verdict: CiVerdict;
    try {
      const runs = await get(`${api}/runs?head_sha=${commit}&event=push&branch=main&per_page=20`);
      const jobs = new Map<number, unknown>();
      for (const r of (runs as { workflow_runs?: { id?: unknown }[] } | null)?.workflow_runs ?? [])
        if (typeof r.id === "number")
          jobs.set(r.id, await get(`${api}/runs/${r.id}/jobs?filter=latest&per_page=100`));
      verdict = assessCi(commit, runs, (id) => jobs.get(id) ?? null);
    } catch {
      verdict = { state: "unreadable", detail: "the GitHub API request failed" };
    }
    if (verdict.state !== "pending" || Date.now() >= deadline) return verdict;
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

function sh(cmd: string, args: string[], cwd = APP) {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

const wrangler = (args: string[]) => sh(path.join(APP, "node_modules", ".bin", "wrangler"), args);

if (import.meta.main) {
  const envIndex = process.argv.indexOf("--env");
  const env = envIndex >= 0 ? (process.argv[envIndex + 1] ?? "") : "production";
  if (!["production", "staging"].includes(env)) {
    console.error("--env must be production or staging");
    process.exit(2);
  }
  const plan = process.argv.includes("--plan");
  const commit = process.env.WORKERS_CI_COMMIT_SHA ?? sh("git", ["rev-parse", "HEAD"]).out;
  const branch =
    process.env.WORKERS_CI_BRANCH ?? sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]).out;
  const remote = sh("git", [
    "ls-remote",
    "https://github.com/vikramrao1994/comforge.git",
    "refs/heads/main",
  ]);
  const mainHead = remote.ok ? (remote.out.split(/\s+/)[0] ?? null) : null;

  let activeTag: string | null | "none" = null;
  const status = wrangler(["deployments", "status", "--env", env, "--json"]);
  if (!status.ok && /no deployments|not found|does not exist/i.test(`${status.out} ${status.err}`))
    activeTag = "none";
  else if (status.ok) {
    try {
      const id = activeVersionId(JSON.parse(status.out));
      const view = id ? wrangler(["versions", "view", id, "--env", env, "--json"]) : null;
      activeTag = view?.ok ? versionTag(JSON.parse(view.out)) : null;
    } catch {
      activeTag = null;
    }
  }
  let activeIsAncestor: boolean | null = null;
  if (typeof activeTag === "string" && SHA.test(activeTag)) {
    if (!sh("git", ["cat-file", "-e", `${activeTag}^{commit}`]).ok)
      sh("git", ["fetch", "--quiet", "origin", activeTag]);
    activeIsAncestor = sh("git", ["merge-base", "--is-ancestor", activeTag, commit]).ok;
  }
  // Read (and polled) only when production could otherwise proceed. 15 minutes stays inside the
  // Workers Builds time limit; the CI run normally completes well within it.
  const ci: CiVerdict | "not-required" =
    env === "staging"
      ? "not-required"
      : branch === "main" && SHA.test(commit) && mainHead === commit
        ? await readCi(commit, plan ? 0 : 15 * 60_000)
        : { state: "missing", detail: "not read: this build is not the head of main" };
  const decision = decideDeploy({
    branch: env === "staging" ? "main" : branch,
    commit,
    mainHead: env === "staging" ? commit : mainHead,
    activeTag,
    activeIsAncestor,
    firstDeployment: process.env.KNOWLEDGE_FIRST_DEPLOYMENT === "1",
    ci,
  });
  console.log(
    JSON.stringify({ env, commit, mainHead, ci, activeTag, activeIsAncestor, ...decision }),
  );
  if (!decision.deploy || plan) process.exit(decision.deploy ? 0 : decision.exit);

  for (const [cmd, args] of [
    ["bun", ["scripts/snapshot.ts", "--revision", commit]],
    ["bun", ["build.ts"]],
  ] as const) {
    const r = sh(cmd, [...args]);
    if (!r.ok) {
      console.error(r.err || r.out);
      process.exit(1);
    }
    console.log(r.out);
  }
  const deployed = wrangler([
    "deploy",
    "--env",
    env,
    "--tag",
    commit,
    "--message",
    `knowledge snapshot of ${commit}`,
    "--strict",
  ]);
  console.log(deployed.out);
  if (!deployed.ok) {
    console.error(deployed.err);
    process.exit(1);
  }
  const after = wrangler(["deployments", "status", "--env", env, "--json"]);
  let readback: string | null = null;
  try {
    const id = activeVersionId(JSON.parse(after.out));
    const view = id ? wrangler(["versions", "view", id, "--env", env, "--json"]) : null;
    readback = view?.ok ? versionTag(JSON.parse(view.out)) : null;
  } catch {
    readback = null;
  }
  console.log(JSON.stringify({ readback, expected: commit, ok: readback === commit }));
  process.exit(readback === commit ? 0 : 1);
}
