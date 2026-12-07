/**
 * `bun scripts/deploy.ts [--env production|staging] [--plan]` — the deploy command Cloudflare
 * Workers Builds runs for this Worker on `main` (apps/knowledge-mcp/README.md, "Deployment").
 * Workers Builds holds the Cloudflare credential; GitHub Actions never does.
 *
 * It deploys only when every check passes, and otherwise exits without deploying:
 *   1. the build is for `main` and its commit is the current head of `main` on GitHub (a newer
 *      push supersedes it; that build deploys instead);
 *   2. the active version's tag names a commit that is an ancestor of this one (no out-of-order
 *      build can move production back); a first deployment needs KNOWLEDGE_FIRST_DEPLOYMENT=1;
 *   3. the snapshot of exactly this commit builds and verifies, and the Worker bundles;
 *   4. `wrangler deploy --tag <commit>` creates and activates the version (code and knowledge
 *      together), and a readback confirms the active version carries this commit's tag.
 * Superseded builds exit 0 (nothing to do); every other refusal exits 1.
 *
 * Residual race: two builds can pass check 1 and 2 at nearly the same time. Workers Builds runs
 * one build at a time on the Free plan; on Paid, the readback in step 4 reports a mismatch.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const APP = path.join(import.meta.dirname, "..");
const SHA = /^[0-9a-f]{40}$/;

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
  const decision = decideDeploy({
    branch: env === "staging" ? "main" : branch,
    commit,
    mainHead: env === "staging" ? commit : mainHead,
    activeTag,
    activeIsAncestor,
    firstDeployment: process.env.KNOWLEDGE_FIRST_DEPLOYMENT === "1",
  });
  console.log(JSON.stringify({ env, commit, mainHead, activeTag, activeIsAncestor, ...decision }));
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
