/**
 * The one way the production Worker (`comforge-knowledge-mcp` at mcp.comforge.dev) is activated
 * (docs/decisions/0010-knowledge-host-continuous-delivery.md, apps/knowledge-mcp/README.md).
 *
 *   bun scripts/deploy.ts build --revision SHA --out DIR
 *     Credential-free. Builds the snapshot of exactly SHA from committed blobs, bundles the Worker
 *     and writes DIR/worker.js, DIR/manifest.json and DIR/build.json (the build manifest: revision,
 *     worker and manifest checksums, logical and policy digests). Refuses a checkout whose HEAD is
 *     not SHA or whose tracked files differ from it.
 *
 *   bun scripts/deploy.ts activate --revision SHA --artifact DIR [--ci-run ID] [--worker-sha256 HEX]
 *       [--record FILE] [--plan]
 *     Needs the Cloudflare credential (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID). Verifies the
 *     artifact against its build manifest (and the checksum the build job reported), re-runs the
 *     gate below immediately before activation, runs `wrangler deploy --tag SHA` with the verified
 *     bundle, reads the active version back, probes the endpoint, and rolls back to the version
 *     it replaced if the new one is active but fails the probe. Writes a deployment record.
 *
 *   bun scripts/deploy.ts [--plan]          (package script `deploy:guarded`)
 *     Manual recovery by the owner from a clean checkout of `main`: `build` into .deploy, then
 *     `activate`, with the same checks. It cannot pick a revision: it deploys the checkout's HEAD.
 *
 * The gate, read fresh before every activation (decideDeploy):
 *   1. GitHub Actions' own `CI` run for exactly this commit (ci.yml, a push to `main` of this
 *      repository) has `CI gate` green and the `Knowledge MCP host` job green or routed off, and
 *      did not conclude otherwise. Read from the workflow-run API, which only GitHub Actions
 *      writes; with --ci-run (the run the deployment job belongs to), that run must be the newest
 *      matching one. The deployment job runs in that run after its gate, so the gate has already
 *      finished: it is read once, and nothing polls.
 *   2. The commit is on `main` (an ancestor of, or equal to, its current head).
 *   3. The active version's tag is a strict ancestor of the commit: production only moves forward.
 *      An active tag equal to or newer than the commit is a no-op (exit 0).
 *   4. If `main` has moved and the newer head's gate already passed, this commit is superseded:
 *      that head's own deployment job follows, so this one does nothing (exit 0). If the newer
 *      head's gate has not passed, this commit deploys: it is the newest validated head.
 *   5. A first deployment (no active version) needs KNOWLEDGE_FIRST_DEPLOYMENT=1.
 * Every other refusal exits 1. Usage errors exit 2.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertManifest, REPOSITORY, sha256Hex } from "../src/snapshotFormat.ts";
import { HOST_VERSION } from "../src/version.ts";

const APP = path.join(import.meta.dirname, "..");
const SHA = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
export const GITHUB_REPOSITORY = REPOSITORY;
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const CI_GATE_JOB = "CI gate";
export const HOST_JOB_PREFIX = "Knowledge MCP host";
export const PRODUCTION_ORIGIN = "https://mcp.comforge.dev";
export const BUILD_SCHEMA = "comforge-knowledge-build/v1";
export const RECORD_SCHEMA = "comforge-knowledge-deployment/v1";
const ENV = "production";

// ─── CI verdict ──────────────────────────────────────────────────────────────────────────────────

/** What GitHub Actions says about this exact commit. */
export type CiVerdict =
  | { state: "passed"; runId?: number; hostJob?: "success" | "skipped" }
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
 * repository at exactly this commit, counts; of several, the newest decides. With `expectRunId`
 * (the run that triggered the deployment workflow), the newest must be that run.
 *
 * A host job that impact routing skipped passes: the gate checked that the skip was decided, so
 * neither the host's code nor its corpus changed, and the deployment rebuilds and re-verifies the
 * snapshot of this commit itself. Every main revision deploys, so the served revision can equal
 * `main`.
 */
export function assessCi(
  commit: string,
  runsJson: unknown,
  jobsFor: (runId: number) => unknown,
  expectRunId?: number,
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
  if (expectRunId !== undefined && run.id !== expectRunId)
    return {
      state: "failed",
      detail: `the triggering run ${expectRunId} is not the newest CI run for this commit (${String(run.id)})`,
    };
  // The deployment jobs run inside this CI run, after its gate: a run still in progress passes
  // only on the gate's own success; a completed run must also have succeeded.
  if (run.status === "completed" && run.conclusion !== "success")
    return { state: "failed", detail: `CI run ${run.id} concluded ${String(run.conclusion)}` };
  const jobs = (jobsFor(run.id as number) as { jobs?: WorkflowJob[] } | null)?.jobs;
  if (!Array.isArray(jobs)) return { state: "unreadable", detail: `jobs of CI run ${run.id}` };
  const named = (match: (name: string) => boolean) =>
    jobs.filter((j) => typeof j.name === "string" && match(j.name) && j.head_sha === commit);
  const gate = named((n) => n === CI_GATE_JOB);
  const host = named((n) => n.startsWith(HOST_JOB_PREFIX));
  if (run.status !== "completed" && gate.length === 1 && gate[0]?.conclusion == null)
    return {
      state: "pending",
      detail: `CI run ${run.id} is ${String(run.status)}; its gate has not finished`,
    };
  if (gate.length !== 1 || gate[0]?.conclusion !== "success")
    return {
      state: "failed",
      detail: `${CI_GATE_JOB}: ${gate.length === 1 ? String(gate[0]?.conclusion) : "not exactly one"}`,
    };
  if (host.length !== 1) return { state: "failed", detail: `${HOST_JOB_PREFIX}: not exactly one` };
  const hostJob = host[0]?.conclusion;
  if (hostJob !== "success" && hostJob !== "skipped")
    return { state: "failed", detail: `${HOST_JOB_PREFIX}: ${String(hostJob)}` };
  return { state: "passed", runId: run.id as number, hostJob };
}

// ─── The gate ────────────────────────────────────────────────────────────────────────────────────

/** How the active version's commit relates to the commit being deployed. */
export type Relation = "none" | "untagged" | "equal" | "ancestor" | "descendant" | "unrelated";

export type DeployDecision =
  | { deploy: true; reason: string }
  | { deploy: false; exit: 0 | 1; reason: string };

export function decideDeploy(input: {
  commit: string;
  mainHead: string | null;
  /** The commit is an ancestor of, or equal to, the head of main. */
  onMain: boolean | null;
  /** When main moved past the commit: the newer head's CI verdict. */
  newerHeadCi: CiVerdict | null;
  activeTag: string | null;
  relation: Relation | null;
  firstDeployment: boolean;
  ci: CiVerdict;
}): DeployDecision {
  if (!SHA.test(input.commit))
    return { deploy: false, exit: 1, reason: "the commit is not a full SHA" };
  if (!input.mainHead || !SHA.test(input.mainHead))
    return { deploy: false, exit: 1, reason: "the head of main could not be read" };
  if (input.onMain !== true)
    return {
      deploy: false,
      exit: 1,
      reason: "the commit is not on main (or its history is missing); only main deploys",
    };
  if (input.ci.state !== "passed")
    return {
      deploy: false,
      exit: 1,
      reason: `CI has not passed for exactly this commit (${input.ci.state}: ${input.ci.detail})`,
    };
  switch (input.relation) {
    case "equal":
      return { deploy: false, exit: 0, reason: "this commit is already active" };
    case "descendant":
      return {
        deploy: false,
        exit: 0,
        reason: `superseded: the active commit ${input.activeTag?.slice(0, 12)} is newer; production never moves back`,
      };
    case "none":
      if (!input.firstDeployment)
        return {
          deploy: false,
          exit: 1,
          reason: "no active version found; a first deployment needs KNOWLEDGE_FIRST_DEPLOYMENT=1",
        };
      break;
    case "ancestor":
      break;
    case "unrelated":
      return {
        deploy: false,
        exit: 1,
        reason: `the active commit ${input.activeTag?.slice(0, 12)} is not an ancestor of this one (or its history is missing); an out-of-order build never deploys`,
      };
    default:
      return {
        deploy: false,
        exit: 1,
        reason: "the active version carries no commit tag, or could not be read; refusing to guess",
      };
  }
  if (input.mainHead !== input.commit && input.newerHeadCi?.state === "passed")
    return {
      deploy: false,
      exit: 0,
      reason: `superseded: main is now ${input.mainHead.slice(0, 12)}, whose CI passed; its deployment follows`,
    };
  return {
    deploy: true,
    reason:
      input.relation === "none"
        ? "first deployment, authorized by KNOWLEDGE_FIRST_DEPLOYMENT=1"
        : `advances ${input.activeTag?.slice(0, 12)} → ${input.commit.slice(0, 12)}`,
  };
}

// ─── Wrangler answers ────────────────────────────────────────────────────────────────────────────

/** The version at 100% in `wrangler deployments status --json`. */
export function activeVersionId(statusJson: unknown): string | null {
  const s = statusJson as { versions?: { version_id?: unknown; percentage?: unknown }[] } | null;
  const full = (s?.versions ?? []).find((v) => v.percentage === 100);
  return typeof full?.version_id === "string" ? full.version_id : null;
}
const annotation = (viewJson: unknown, key: string): string | null => {
  const v = viewJson as { annotations?: Record<string, unknown> } | null;
  const value = v?.annotations?.[key];
  return typeof value === "string" ? value : null;
};
export const versionTag = (viewJson: unknown) => annotation(viewJson, "workers/tag");
export const versionMessage = (viewJson: unknown) => annotation(viewJson, "workers/message");
/** The version id `wrangler deploy` printed ("Current Version ID: …"). */
export function uploadedVersionId(deployOutput: string): string | null {
  return /Current Version ID:\s*([0-9a-f-]{36})/i.exec(deployOutput)?.[1] ?? null;
}
/** The version message binds the uploaded bundle: the active version must carry it. */
export const versionMessageFor = (workerSha256: string) => `worker sha256:${workerSha256}`;

// ─── The build manifest ──────────────────────────────────────────────────────────────────────────

export interface BuildManifest {
  schema: typeof BUILD_SCHEMA;
  repository: string;
  revision: string;
  host: string;
  worker: { file: "worker.js"; sha256: string; bytes: number };
  snapshotManifest: {
    file: "manifest.json";
    sha256: string;
    logicalDigest: string;
    policyDigest: string;
    documents: number;
    sections: number;
  };
}

export function buildManifestFor(
  revision: string,
  workerText: string,
  manifestText: string,
): BuildManifest {
  const m = assertManifest(JSON.parse(manifestText));
  if (m.revision !== revision || m.repository !== REPOSITORY)
    throw new Error(`the snapshot manifest names ${m.repository}@${m.revision}, not ${revision}`);
  // build.ts verified the snapshot against this manifest before embedding both; esbuild re-quotes
  // the literal, so the bundle is matched by the manifest's identifying values, not its bytes.
  const identity = [
    `"revision": "${m.revision}"`,
    `"logicalDigest": "${m.bundle.logicalDigest}"`,
    `"digest": "${m.corpusPolicy.digest}"`,
    `"sha256": "${m.snapshot.sha256}"`,
  ];
  if (!identity.every((value) => workerText.includes(value)))
    throw new Error("the Worker bundle does not embed this snapshot manifest");
  return {
    schema: BUILD_SCHEMA,
    repository: REPOSITORY,
    revision,
    host: HOST_VERSION,
    worker: {
      file: "worker.js",
      sha256: sha256Hex(workerText),
      bytes: Buffer.byteLength(workerText),
    },
    snapshotManifest: {
      file: "manifest.json",
      sha256: sha256Hex(manifestText),
      logicalDigest: m.bundle.logicalDigest,
      policyDigest: m.corpusPolicy.digest,
      documents: m.bundle.documents,
      sections: m.bundle.sections,
    },
  };
}

/**
 * Verifies an artifact against its build manifest and the expected revision, and, when given,
 * against the worker checksum the build job reported through a job output (which the artifact
 * cannot change). Returns the verified build manifest, or throws with the first mismatch.
 */
export function verifyArtifact(
  files: { worker: string; manifest: string; build: string },
  revision: string,
  expectedWorkerSha256?: string,
): BuildManifest {
  const recorded = JSON.parse(files.build) as BuildManifest;
  if (recorded?.schema !== BUILD_SCHEMA) throw new Error("not a build manifest");
  if (recorded.revision !== revision)
    throw new Error(`the artifact was built for ${String(recorded.revision)}, not ${revision}`);
  const recomputed = buildManifestFor(revision, files.worker, files.manifest);
  if (recomputed.worker.sha256 !== recorded.worker?.sha256)
    throw new Error("the Worker bundle does not match its build manifest");
  if (recomputed.snapshotManifest.sha256 !== recorded.snapshotManifest?.sha256)
    throw new Error("the snapshot manifest does not match its build manifest");
  if (JSON.stringify(recomputed) !== JSON.stringify(recorded))
    throw new Error("the build manifest does not match the artifact");
  if (expectedWorkerSha256 !== undefined && expectedWorkerSha256 !== recorded.worker.sha256)
    throw new Error("the Worker bundle is not the one the build job reported");
  return recorded;
}

// ─── The deployment record ───────────────────────────────────────────────────────────────────────

export type Status = "activated" | "skipped" | "refused" | "failed" | "rolled-back";

export interface ProbeResult {
  ok: boolean;
  health: number | null;
  anonymousMcp: number | null;
  challenge: boolean;
  attempts: number;
}

export interface DeploymentRecord {
  schema: typeof RECORD_SCHEMA;
  status: Status;
  reason: string;
  repository: string;
  /** The commit CI validated and this deployment was asked to activate. */
  revision: string;
  ciRunId: number | null;
  mainHead: string | null;
  /** The version active before this deployment. */
  previous: { versionId: string | null; revision: string | null };
  /** The version active when this deployment ended, read back from Cloudflare. */
  active: { versionId: string | null; revision: string | null };
  uploadedVersionId: string | null;
  build: BuildManifest | null;
  probe: ProbeResult | null;
  startedAt: string;
  finishedAt: string;
  retry: string;
}

export const RETRY =
  "Re-run the 'Knowledge host deployment' run of the newest main commit whose CI passed, or run `bun run deploy:guarded` from a clean checkout of main (apps/knowledge-mcp/README.md, 'Recovery').";

/** `activated` and `skipped` succeed; a rollback is still a failed deployment. */
export const exitFor = (status: Status): 0 | 1 =>
  status === "activated" || status === "skipped" ? 0 : 1;

// ─── Ports: everything that reaches outside the process ──────────────────────────────────────────

export interface CommandResult {
  ok: boolean;
  out: string;
  err: string;
}
export interface Ports {
  wrangler(args: string[]): CommandResult;
  /** `git merge-base --is-ancestor a b`: true, false, or null when unknown. */
  isAncestor(a: string, b: string): boolean | null;
  mainHead(): Promise<string | null>;
  ci(commit: string, expectRunId?: number): Promise<CiVerdict>;
  probe(): Promise<ProbeResult>;
  now(): string;
  log(line: string): void;
  /** Waits between readbacks of a just-activated version (Cloudflare's read-after-write lag). */
  sleep(ms: number): Promise<void>;
}

/**
 * Right after `wrangler deploy`, Cloudflare can report the upload as active before its version
 * metadata (the tag and message annotations) reads back. Bounded: about 20 seconds in all.
 */
export const READBACK_ATTEMPTS = 8;
export const READBACK_DELAY_MS = 2500;

export interface Active {
  versionId: string | null;
  tag: string | null;
  message: string | null;
  /** The Worker has no deployment at all. */
  none: boolean;
}

export function readActive(ports: Ports): Active {
  const nothing = { versionId: null, tag: null, message: null };
  const status = ports.wrangler(["deployments", "status", "--env", ENV, "--json"]);
  if (!status.ok)
    return {
      ...nothing,
      none: /no deployments|not found|does not exist/i.test(`${status.out} ${status.err}`),
    };
  try {
    const id = activeVersionId(JSON.parse(status.out));
    if (!id) return { ...nothing, none: false };
    const view = ports.wrangler(["versions", "view", id, "--env", ENV, "--json"]);
    const parsed = view.ok ? JSON.parse(view.out) : null;
    return { versionId: id, tag: versionTag(parsed), message: versionMessage(parsed), none: false };
  } catch {
    return { ...nothing, none: false };
  }
}

export function relationOf(ports: Ports, active: Active, commit: string): Relation {
  if (active.none) return "none";
  if (!active.tag || !SHA.test(active.tag)) return "untagged";
  if (active.tag === commit) return "equal";
  if (ports.isAncestor(active.tag, commit) === true) return "ancestor";
  if (ports.isAncestor(commit, active.tag) === true) return "descendant";
  return "unrelated";
}

/**
 * Activates a verified build. Never throws for an expected failure: every outcome is a record.
 * Order: gate → upload and activate → readback → probe → rollback if the probe fails.
 */
export async function activate(
  ports: Ports,
  input: {
    commit: string;
    build: BuildManifest;
    ciRunId?: number;
    firstDeployment: boolean;
    plan: boolean;
  },
): Promise<DeploymentRecord> {
  const startedAt = ports.now();
  const record = (
    status: Status,
    reason: string,
    extra: Partial<DeploymentRecord> = {},
  ): DeploymentRecord => ({
    schema: RECORD_SCHEMA,
    status,
    reason,
    repository: REPOSITORY,
    revision: input.commit,
    ciRunId: input.ciRunId ?? null,
    mainHead: null,
    previous: { versionId: null, revision: null },
    active: { versionId: null, revision: null },
    uploadedVersionId: null,
    build: input.build,
    probe: null,
    startedAt,
    finishedAt: ports.now(),
    retry: exitFor(status) === 0 ? "" : RETRY,
    ...extra,
  });

  // The gate, read fresh immediately before activation.
  const mainHead = await ports.mainHead();
  const ci = await ports.ci(input.commit, input.ciRunId);
  const onMain = mainHead && SHA.test(mainHead) ? ports.isAncestor(input.commit, mainHead) : null;
  const before = readActive(ports);
  const relation = relationOf(ports, before, input.commit);
  const newerHeadCi =
    mainHead && SHA.test(mainHead) && mainHead !== input.commit ? await ports.ci(mainHead) : null;
  const decision = decideDeploy({
    commit: input.commit,
    mainHead,
    onMain,
    newerHeadCi,
    activeTag: before.tag,
    relation,
    firstDeployment: input.firstDeployment,
    ci,
  });
  const previous = { versionId: before.versionId, revision: before.tag };
  const known = { mainHead, previous, active: previous };
  ports.log(JSON.stringify({ step: "gate", mainHead, ci, relation, previous, ...decision }));
  if (!decision.deploy)
    return record(decision.exit === 0 ? "skipped" : "refused", decision.reason, known);
  if (input.plan)
    return record("skipped", `plan only, nothing deployed: would ${decision.reason}`, known);

  // Upload and activate the verified bundle: code and knowledge together. Wrangler keeps the
  // Worker's secrets; nothing here sets, reads or rotates one.
  const deployed = ports.wrangler([
    "deploy",
    "--env",
    ENV,
    "--tag",
    input.commit,
    "--message",
    versionMessageFor(input.build.worker.sha256),
    "--strict",
  ]);
  const uploaded = uploadedVersionId(deployed.out);
  if (!deployed.ok) {
    const after = readActive(ports);
    const unchanged = after.versionId !== null && after.versionId === before.versionId;
    return record(
      "failed",
      `wrangler deploy failed${uploaded ? ` after uploading ${uploaded}` : ""}; ${unchanged ? "the previous version is still active" : "the active version could not be confirmed unchanged"}`,
      {
        ...known,
        uploadedVersionId: uploaded,
        active: { versionId: after.versionId, revision: after.tag },
      },
    );
  }

  // Readback: the active version must be the upload, with this commit and this bundle. The
  // metadata of a just-activated version can lag behind its activation, so while the active
  // version is the upload (or the previous one is still reported) it is read again, bounded.
  const message = versionMessageFor(input.build.worker.sha256);
  const matches = (a: Active) =>
    a.tag === input.commit &&
    a.message === message &&
    (uploaded === null || a.versionId === uploaded);
  const settling = (a: Active) =>
    a.versionId === null ||
    a.versionId === before.versionId ||
    (uploaded !== null && a.versionId === uploaded);
  let after = readActive(ports);
  for (let i = 1; i < READBACK_ATTEMPTS && !matches(after) && settling(after); i++) {
    await ports.sleep(READBACK_DELAY_MS);
    after = readActive(ports);
  }
  const activeNow = { versionId: after.versionId, revision: after.tag };
  if (!matches(after))
    return record(
      "failed",
      `readback mismatch: ${
        uploaded !== null && after.versionId === uploaded
          ? "the upload is active, but its tag and message did not read back; it was not probed"
          : after.versionId !== null && after.versionId === before.versionId
            ? "the upload did not become active; the previous version still is"
            : "another version is active (a concurrent activation?); nothing is rolled back over it"
      }`,
      { ...known, uploadedVersionId: uploaded, active: activeNow },
    );

  // The endpoint answers as this version should, within a bounded number of attempts.
  const probe = await ports.probe();
  const done = {
    ...known,
    uploadedVersionId: uploaded ?? after.versionId,
    active: activeNow,
    probe,
  };
  if (probe.ok) return record("activated", decision.reason, done);

  // Recovery: back to the version this run replaced, only a verified, tagged ancestor.
  if (!before.versionId || relation !== "ancestor")
    return record(
      "failed",
      "the new version failed its probe and there is no verified version to roll back to",
      done,
    );
  const rolled = ports.wrangler([
    "rollback",
    before.versionId,
    "--env",
    ENV,
    "--message",
    `automatic: ${input.commit.slice(0, 12)} failed its post-activation probe`,
    "--yes",
  ]);
  const final = readActive(ports);
  const back = rolled.ok && final.versionId === before.versionId && final.tag === before.tag;
  return record(
    back ? "rolled-back" : "failed",
    back
      ? `the new version failed its probe; rolled back to ${before.versionId} (${before.tag?.slice(0, 12)})`
      : "the new version failed its probe and the rollback could not be confirmed",
    { ...done, active: { versionId: final.versionId, revision: final.tag } },
  );
}

// ─── The process: real ports ─────────────────────────────────────────────────────────────────────

function sh(cmd: string, args: string[], cwd = APP, env: NodeJS.ProcessEnv = process.env) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

async function githubJson(url: string): Promise<unknown> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "comforge-knowledge-mcp-deploy",
    "x-github-api-version": "2022-11-28",
  };
  // GITHUB_TOKEN in Actions (actions: read); GITHUB_READ_TOKEN for the owner's manual run.
  const token = process.env.GITHUB_TOKEN ?? process.env.GITHUB_READ_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  return r.ok ? r.json() : null;
}

async function readCi(commit: string, expectRunId?: number): Promise<CiVerdict> {
  const api = `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions`;
  try {
    const runs = await githubJson(
      `${api}/runs?head_sha=${commit}&event=push&branch=main&per_page=20`,
    );
    const jobs = new Map<number, unknown>();
    for (const r of (runs as { workflow_runs?: { id?: unknown }[] } | null)?.workflow_runs ?? [])
      if (typeof r.id === "number")
        jobs.set(r.id, await githubJson(`${api}/runs/${r.id}/jobs?filter=latest&per_page=100`));
    return assessCi(commit, runs, (id) => jobs.get(id) ?? null, expectRunId);
  } catch {
    return { state: "unreadable", detail: "the GitHub API request failed" };
  }
}

/** /health answers `ok`, and an anonymous MCP request is refused with the OAuth challenge. */
async function probeProduction(): Promise<ProbeResult> {
  let last: ProbeResult = {
    ok: false,
    health: null,
    anonymousMcp: null,
    challenge: false,
    attempts: 0,
  };
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const health = await fetch(`${PRODUCTION_ORIGIN}/health`, {
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await health.text()).trim();
      const mcp = await fetch(`${PRODUCTION_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: "{}",
        signal: AbortSignal.timeout(10_000),
      });
      await mcp.body?.cancel();
      const challenge = /resource_metadata=/.test(mcp.headers.get("www-authenticate") ?? "");
      last = {
        ok: health.status === 200 && body === "ok" && mcp.status === 401 && challenge,
        health: health.status,
        anonymousMcp: mcp.status,
        challenge,
        attempts: attempt,
      };
    } catch {
      last = { ...last, attempts: attempt };
    }
    if (last.ok) return last;
    if (attempt < 6) await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  return last;
}

function realPorts(): Ports {
  const repo = path.join(APP, "..", "..");
  const has = (c: string) => sh("git", ["cat-file", "-e", `${c}^{commit}`], repo).ok;
  return {
    wrangler: (args) =>
      sh(path.join(APP, "node_modules", ".bin", "wrangler"), args, APP, {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
      }),
    isAncestor(a, b) {
      for (const c of [a, b])
        if (!has(c)) sh("git", ["fetch", "--quiet", "--no-tags", "origin", c], repo);
      const r = spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repo });
      return r.status === 0 ? true : r.status === 1 ? false : null;
    },
    async mainHead() {
      const r = sh(
        "git",
        ["ls-remote", `https://github.com/${GITHUB_REPOSITORY}.git`, "refs/heads/main"],
        repo,
      );
      const head = r.ok ? (r.out.split(/\s+/)[0] ?? null) : null;
      if (head && SHA.test(head) && !has(head))
        sh("git", ["fetch", "--quiet", "--no-tags", "origin", "main"], repo);
      return head;
    },
    ci: readCi,
    probe: probeProduction,
    now: () => new Date().toISOString(),
    log: (line) => console.log(line),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** Builds the artifact of `revision` from this checkout, which must be exactly that commit. */
function build(revision: string, out: string): BuildManifest {
  const repo = path.join(APP, "..", "..");
  const head = sh("git", ["rev-parse", "HEAD"], repo).out;
  if (head !== revision) throw new Error(`the checkout is at ${head}, not ${revision}`);
  const dirty = sh("git", ["status", "--porcelain", "--untracked-files=no"], repo);
  if (!dirty.ok || dirty.out !== "")
    throw new Error("the checkout has tracked changes; build from a clean checkout");
  const snapshotDir = path.join(APP, ".snapshot");
  for (const args of [
    ["scripts/snapshot.ts", "--revision", revision, "--out", snapshotDir],
    ["build.ts", "--snapshot", snapshotDir],
  ]) {
    const r = sh("bun", args);
    if (!r.ok) throw new Error(r.err || r.out || `${args[0]} failed`);
    console.log(r.out);
  }
  const worker = readFileSync(path.join(APP, "dist", "worker.js"), "utf8");
  const manifest = readFileSync(path.join(snapshotDir, "manifest.json"), "utf8");
  const built = buildManifestFor(revision, worker, manifest);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "worker.js"), worker);
  writeFileSync(path.join(out, "manifest.json"), manifest);
  writeFileSync(path.join(out, "build.json"), `${JSON.stringify(built, null, 2)}\n`);
  return built;
}

function usage(message: string): never {
  console.error(
    `${message}\nusage: deploy.ts build --revision SHA --out DIR\n       deploy.ts activate --revision SHA --artifact DIR [--ci-run ID] [--worker-sha256 HEX] [--record FILE] [--plan]\n       deploy.ts [--plan]   (manual recovery from a clean checkout of main)`,
  );
  process.exit(2);
}

/** `--name value` pairs and a bare `--plan`; anything else is a usage error. */
export function parseArgs(
  argv: string[],
  allowed: string[],
): Record<string, string | true> | string {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const name = a.startsWith("--") ? a.slice(2) : "";
    if (name === "plan" && allowed.includes("plan")) out.plan = true;
    else if (name !== "plan" && allowed.includes(name) && argv[i + 1] !== undefined && !out[name])
      out[name] = argv[++i] as string;
    else return `unknown, repeated or incomplete argument: ${a}`;
  }
  return out;
}

async function runActivate(
  revision: string,
  dir: string,
  opts: { ciRun?: number; workerSha256?: string; record?: string; plan: boolean },
): Promise<never> {
  const startedAt = new Date().toISOString();
  const finish = (r: DeploymentRecord): never => {
    if (opts.record) writeFileSync(opts.record, `${JSON.stringify(r, null, 2)}\n`);
    console.log(
      JSON.stringify({
        status: r.status,
        reason: r.reason,
        previous: r.previous,
        active: r.active,
      }),
    );
    process.exit(exitFor(r.status));
  };
  const refuse = (reason: string): never =>
    finish({
      schema: RECORD_SCHEMA,
      status: "refused",
      reason,
      repository: REPOSITORY,
      revision,
      ciRunId: opts.ciRun ?? null,
      mainHead: null,
      previous: { versionId: null, revision: null },
      active: { versionId: null, revision: null },
      uploadedVersionId: null,
      build: null,
      probe: null,
      startedAt,
      finishedAt: new Date().toISOString(),
      retry: RETRY,
    });
  const missing = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"].filter((k) => !process.env[k]);
  if (missing.length > 0 && !opts.plan)
    refuse(`missing deployment credential: ${missing.join(", ")} (README, 'Owner setup')`);
  let verified: BuildManifest;
  try {
    verified = verifyArtifact(
      {
        worker: readFileSync(path.join(dir, "worker.js"), "utf8"),
        manifest: readFileSync(path.join(dir, "manifest.json"), "utf8"),
        build: readFileSync(path.join(dir, "build.json"), "utf8"),
      },
      revision,
      opts.workerSha256,
    );
  } catch (error) {
    return refuse(`artifact verification failed: ${(error as Error).message}`);
  }
  // Wrangler uploads dist/worker.js as-is (`no_bundle`): exactly the verified bytes go there.
  const target = path.join(APP, "dist", "worker.js");
  mkdirSync(path.dirname(target), { recursive: true });
  if (path.resolve(dir, "worker.js") !== target) copyFileSync(path.join(dir, "worker.js"), target);
  if (sha256Hex(readFileSync(target, "utf8")) !== verified.worker.sha256)
    return refuse("dist/worker.js differs from the verified bundle");
  return finish(
    await activate(realPorts(), {
      commit: revision,
      build: verified,
      ciRunId: opts.ciRun,
      firstDeployment: process.env.KNOWLEDGE_FIRST_DEPLOYMENT === "1",
      plan: opts.plan,
    }),
  );
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "build") {
    const a = parseArgs(rest, ["revision", "out"]);
    if (typeof a === "string") usage(a);
    if (typeof a.revision !== "string" || !SHA.test(a.revision) || typeof a.out !== "string")
      usage("build needs --revision SHA (40 hex) and --out DIR");
    try {
      const m = build(a.revision, path.resolve(a.out));
      console.log(JSON.stringify({ ok: true, ...m }));
      if (process.env.GITHUB_OUTPUT)
        writeFileSync(process.env.GITHUB_OUTPUT, `worker-sha256=${m.worker.sha256}\n`, {
          flag: "a",
        });
    } catch (error) {
      console.error(JSON.stringify({ ok: false, message: (error as Error).message }));
      process.exit(1);
    }
  } else if (command === "activate") {
    const a = parseArgs(rest, [
      "revision",
      "artifact",
      "ci-run",
      "worker-sha256",
      "record",
      "plan",
    ]);
    if (typeof a === "string") usage(a);
    if (typeof a.revision !== "string" || !SHA.test(a.revision) || typeof a.artifact !== "string")
      usage("activate needs --revision SHA (40 hex) and --artifact DIR");
    const ciRun = typeof a["ci-run"] === "string" ? Number(a["ci-run"]) : undefined;
    if (ciRun !== undefined && !(Number.isSafeInteger(ciRun) && ciRun > 0))
      usage("--ci-run must be a run id");
    const workerSha256 = typeof a["worker-sha256"] === "string" ? a["worker-sha256"] : undefined;
    if (workerSha256 !== undefined && !HEX64.test(workerSha256))
      usage("--worker-sha256 must be 64 hex");
    await runActivate(a.revision, path.resolve(a.artifact), {
      ciRun,
      workerSha256,
      record: typeof a.record === "string" ? path.resolve(a.record) : undefined,
      plan: a.plan === true,
    });
  } else if (command === undefined || (command === "--plan" && rest.length === 0)) {
    // Manual recovery: this checkout's HEAD, built here, then the same verification and gate.
    const revision = sh("git", ["rev-parse", "HEAD"]).out;
    const dir = path.join(APP, ".deploy");
    try {
      build(revision, dir);
    } catch (error) {
      console.error(JSON.stringify({ ok: false, message: (error as Error).message }));
      process.exit(1);
    }
    await runActivate(revision, dir, {
      plan: command === "--plan",
      record: path.join(dir, "deployment.json"),
    });
  } else usage(`unknown command: ${[command, ...rest].join(" ")}`);
}
