import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import type * as DispatchModule from "@comforge/dispatch";
import { GitHubAdapterError, readSpecificationIssue } from "@comforge/github";
import { loadInitiative, openContext } from "../context.ts";
import { CliError, ERROR_CODES, type ErrorCode, EXIT, fail } from "../errors.ts";
import { lifecycleFacts } from "../lifecycleEvents.ts";
import { specificationProtocol } from "../protocols.ts";
import { locateRepository, trustedBase } from "../repository.ts";
import { gitRun, type Runtime } from "../runtime.ts";
import { createLifecycleServices, type ServiceResult } from "../services.ts";
import { artifactReader } from "./artifacts.ts";
import { completionTemplate } from "./delivery.ts";
import { type CommandResult, observeMerge as observeMergeInLifecycle } from "./lifecycle.ts";
import { loadSecurity } from "./security.ts";

/**
 * `comforge dispatch`: the optional local dispatcher (`@comforge/dispatch`). It finds work the
 * owner authorized, runs a locally signed-in coding agent in the governed checkout, and verifies
 * and delivers through this CLI's own lifecycle services; it adds no write path of its own.
 *
 * The package is optional and loaded on first use, like `knowledge`. Its configuration is a local
 * file (`~/.config/comforge/dispatch.json`, or `--config`), off until it says `enabled: true`.
 * Every command that starts work or changes a job's course is a plan without `--execute` (run,
 * watch, retry, recover). `scan --record` and `enqueue` only queue work, which runs nothing until
 * the owner authorizes it; `authorize`, `cancel`, `pause` and `resume` are the owner's direct acts.
 */

export const DISPATCH_ACTIONS = [
  "doctor",
  "policy",
  "readiness",
  "prepare",
  "capabilities",
  "reconcile",
  "mcp",
  "mcp-probe",
  "scan",
  "authorize",
  "answer",
  "run",
  "watch",
  "status",
  "inspect",
  "events",
  "pause",
  "resume",
  "cancel",
  "recover",
  "retry",
  "enqueue",
  "adapter",
  "follow-up",
  // 0.29.0 (issue #216, R2): the launch profile, its estimate, and a person's own terminal.
  "options",
  "estimate",
  "handoff",
  "takeover",
  "return",
] as const;

const PROFILE_FLAGS = ["--model", "--effort", "--max-output-tokens", "--max-thinking-tokens"];
export type DispatchAction = (typeof DISPATCH_ACTIONS)[number];

/** The flags each action takes (besides `--config` and the global ones). */
export const DISPATCH_ACTION_FLAGS: Readonly<Record<DispatchAction, readonly string[]>> = {
  doctor: ["--offline", "--repository"],
  policy: ["--repository", "--client"],
  // 0.28.0 (issue #206 R1): the declared checks' readiness, by configuration key.
  readiness: ["--repository", "--client", "--probe"],
  // 0.28.0 (issue #206 R3): what a job may do, as outcomes, with each agent's support.
  capabilities: ["--repository"],
  // 0.28.0 (issue #206 R2): a held job whose work the lifecycle shows delivered outside it.
  reconcile: ["--pr", "--expect-head", "--execute", "--confirm"],
  mcp: ["--repository"],
  "mcp-probe": ["--repository", "--server", "--client", "--scope", "--timeout"],
  // 0.28.0 (issue #206 R2): the engine-derived unsigned grant for one job, for a remote signer.
  prepare: [
    ...PROFILE_FLAGS,
    "--defer",
    "--client",
    "--delivery",
    "--hours",
    "--launches",
    "--follow-up",
    "--follow-up-rounds",
    "--follow-up-launches",
    "--follow-up-hours",
    "--follow-up-reviewers",
  ],
  scan: ["--record"],
  authorize: [
    ...PROFILE_FLAGS,
    "--repository",
    "--issue",
    "--pr",
    "--expect-digest",
    "--expect-head",
    "--grant",
    "--client",
    "--delivery",
    "--hours",
    "--launches",
    "--replace",
    // 0.27.0 (issue #198, second revision): a follow-up budget on an initial job's grant.
    "--follow-up",
    "--follow-up-rounds",
    "--follow-up-launches",
    "--follow-up-hours",
    "--follow-up-reviewers",
    // 0.28.0 (issue #206 R1): checks the owner defers to themselves.
    "--defer",
    // Issue #181 (10): `authorize` records the grant when run (it has no dry run); both write
    // flags are accepted so that the same habit as run, retry and answer is not refused.
    "--execute",
    "--write",
  ],
  answer: ["--request-id", "--text", "--grant", "--execute"],
  run: ["--once", "--execute", "--scan"],
  watch: ["--execute", "--max-cycles", "--attended"],
  status: [],
  inspect: [],
  events: [
    "--since",
    "--limit",
    "--format",
    "--deliver",
    "--execute",
    "--lifecycle",
    "--lifecycle-refusals",
  ],
  pause: [],
  resume: [],
  cancel: [],
  recover: ["--execute", "--terminate", "--confirm"],
  retry: ["--execute"],
  enqueue: ["--request"],
  adapter: ["--register", "--remove", "--execute"],
  "follow-up": ["--stop", "--resume"],
  options: ["--client"],
  estimate: ["--client", ...PROFILE_FLAGS],
  handoff: ["--client"],
  takeover: ["--expect-head", "--execute"],
  return: ["--expect-head", "--execute"],
};

const PACKAGE = "@comforge/dispatch";

/** Where a person's own agent may leave its outcome (issue #216, R2): in the Git directory. */
const MANUAL_OUTCOME = "comforge-manual-outcome.json";

/** Where the agent clients read project settings (permissions, hooks, environment). */
const AGENT_SETTINGS_PATHS = [
  ".claude",
  ".codex",
  ".opencode",
  "opencode.json",
  "opencode.jsonc",
  ".mcp.json",
];

/**
 * Issue #181 (7): under `.claude`, the files Claude Code reads as settings, instructions, hooks,
 * agents, skills, commands, output styles or plugins. Everything else under the client paths
 * (`.codex`, `.opencode`, `opencode.json*`, `.mcp.json`) is read as a whole, so all of it counts.
 */
const CLAUDE_READ = [
  /^\.claude\/settings(?:\.local)?\.json$/,
  /^\.claude\/CLAUDE(?:\.local)?\.md$/,
  /^\.claude\/(?:agents|commands|skills|hooks|output-styles|rules|plugins)\//,
];

/** Whether a client reads this ignored file as configuration (a path relative to the checkout). */
export function clientReads(file: string): boolean {
  if (!file.startsWith(".claude/")) return true;
  return CLAUDE_READ.some((r) => r.test(file));
}

async function load(): Promise<typeof DispatchModule> {
  const specifier = PACKAGE;
  try {
    return (await import(specifier)) as typeof DispatchModule;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code) || !code)
      return fail(
        "usage",
        `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
        { reason: "dispatch-not-installed", package: PACKAGE },
      );
    throw error;
  }
}

export interface DispatchOptions {
  action: DispatchAction;
  job?: string;
  config?: string;
  record?: boolean;
  repository?: string;
  issue?: number;
  pr?: number;
  expectDigest?: string;
  expectHead?: string;
  /** 0.28.0 (issue #206 R1): checks the owner defers to themselves (authorize, prepare). */
  defer?: string;
  grant?: string;
  /** 0.4.0 revision: `answer`'s request id and local answer text. */
  requestId?: string;
  text?: string;
  client?: string;
  /** readiness (0.28.0, issue #206 R4): the owner's bounded network and browser probes. */
  probe?: boolean;
  /** 0.28.0 (issue #206 R4): `mcp-probe`'s server alias, and the discovered entry's scope. */
  server?: string;
  scope?: string;
  timeout?: number;
  /** 0.29.0 (issue #216, R2): the launch profile a person chooses. */
  model?: string;
  effort?: string;
  maxOutputTokens?: number;
  maxThinkingTokens?: number;
  delivery?: string;
  hours?: number;
  launches?: number;
  once?: boolean;
  execute?: boolean;
  /** authorize: supersede the job's live grant explicitly (dispatch 0.4.0). */
  replace?: boolean;
  /** authorize (0.27.0): a follow-up budget: `ci`, `reviews` or `ci,reviews`, and its limits. */
  followUp?: string;
  followUpRounds?: number;
  followUpLaunches?: number;
  followUpHours?: number;
  /** Comma-separated GitHub logins whose trusted reviews the budget may run. */
  followUpReviewers?: string;
  /** follow-up: stop or resume a budget's rounds. */
  stop?: boolean;
  resume?: boolean;
  /** run: scan (recording) before choosing the job (dispatch 0.4.0). */
  scan?: boolean;
  /** watch: an attended loop, by the operator's consent at an interactive terminal (dispatch 0.4.0). */
  attended?: boolean;
  maxCycles?: number;
  since?: string;
  limit?: number;
  /** events: `journal` (default) or `cloudevents`, the CloudEvents 1.0 envelope. */
  format?: string;
  /** events: one delivery pass to the configured webhooks (a plan unless `execute`). */
  deliver?: boolean;
  /** events: the lifecycle's events of the configured repositories (dispatch 0.4.0). */
  lifecycle?: boolean;
  /** Revision 2: `events --lifecycle-refusals`. */
  lifecycleRefusals?: boolean;
  terminate?: boolean;
  /**
   * recover: the owner confirms that no agent process of the job remains. recover, reconcile: that
   * a checkout that cannot be compared holds nothing newer than what was published.
   */
  confirm?: boolean;
  offline?: boolean;
  request?: string;
  /** adapter: a definition file to register under the id, or the removal of that id. */
  register?: string;
  remove?: boolean;
  /** For `enqueue` without `--request`: the request read from standard input. */
  stdin?: () => string;
}

/** The launch profile the flags ask for; undefined when none is given. */
function profileOf(options: DispatchOptions): DispatchModule.ProfileRequest | undefined {
  const p = {
    ...(options.model !== undefined ? { modelId: options.model } : {}),
    ...(options.effort !== undefined ? { effort: options.effort } : {}),
    ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options.maxThinkingTokens !== undefined
      ? { maxThinkingTokens: options.maxThinkingTokens }
      : {}),
  };
  return Object.keys(p).length > 0 ? p : undefined;
}

/** The follow-up budget `authorize` asks for, from its flags; undefined without `--follow-up`. */
function followUpOf(options: DispatchOptions) {
  const limits =
    options.followUpRounds !== undefined ||
    options.followUpLaunches !== undefined ||
    options.followUpHours !== undefined ||
    options.followUpReviewers !== undefined;
  if (options.followUp === undefined) {
    if (limits) fail("usage", "the --follow-up-* limits go with --follow-up ci|reviews|ci,reviews");
    return undefined;
  }
  const parts = options.followUp.split(",").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p !== "ci" && p !== "reviews"))
    fail("usage", "--follow-up is ci, reviews or ci,reviews");
  return {
    ci: parts.includes("ci"),
    reviews: parts.includes("reviews"),
    ...(options.followUpRounds !== undefined ? { rounds: options.followUpRounds } : {}),
    ...(options.followUpLaunches !== undefined ? { launches: options.followUpLaunches } : {}),
    ...(options.followUpHours !== undefined ? { hours: options.followUpHours } : {}),
    ...(options.followUpReviewers !== undefined
      ? { reviewers: options.followUpReviewers.split(",").filter(Boolean) }
      : {}),
  };
}

const CODE_MAP: Record<string, ErrorCode> = {
  usage: "usage",
  "config-invalid": "config-invalid",
  "config-missing": "config-missing",
  "config-unsafe": "config-invalid",
  "not-found": "not-found",
  conflict: "conflict",
  stale: "stale",
  "policy-denied": "policy-denied",
  unauthorized: "unauthorized",
  "authorization-required": "authorization-required",
  io: "io",
};

/** An artifact exchange refusal as the dispatcher's verified-read status. */
const ARTIFACT_STATUS: Readonly<
  Record<string, "missing" | "revoked" | "expired" | "untrusted" | "integrity">
> = {
  "not-found": "missing",
  revoked: "revoked",
  expired: "expired",
  forbidden: "untrusted",
  unauthorized: "untrusted",
  integrity: "integrity",
  "unsafe-name": "untrusted",
};

/** A code the lifecycle refuses with (usage or refused exit): nothing was written for it. */
const refusalCode = (code: string): boolean => {
  const exit = (ERROR_CODES as Record<string, number>)[code];
  return exit === EXIT.refused || exit === EXIT.usage;
};

/** The fields a completion contract's refusal names (`issues`), as bounded identifiers. */
function contractFields(detail: unknown): string[] {
  const issues = (detail as { issues?: unknown } | null | undefined)?.issues;
  return (
    (Array.isArray(issues) ? issues : [])
      // A top-level issue (an unknown or missing key at the root) is named `root`.
      .map((i) => String(i).split(":")[0]?.trim() ?? "")
      .map((f) => (f === "(root)" ? "root" : f))
      .filter((f) => /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(f))
      .slice(0, 10)
  );
}

/**
 * Issue #206 (R1): the fields an inconsistent or unsafe completion result must change, as bounded
 * identifiers for the corrective launch, from the contract's own problem sentences. Never the
 * sentences, and never the text they quote: only which part of the result to redo.
 */
const PROBLEM_FIELDS: [RegExp, string[]][] = [
  [/cannot have failing gates/, ["outcome", "validation"]],
  [/cannot have a blocker|needs a blocker/, ["blocker"]],
  [/needs at least one limitation/, ["limitations"]],
  [/needs at least one next step/, ["nextSteps"]],
  [/^gate ".*" is [A-Z]+ and needs a reason$/, ["validation.reason"]],
  [/section "/, ["sections"]],
  [/pull request|sourceRevision|pullRequest\.reason/, ["pullRequest"]],
  [/@mention/, ["text.mention"]],
  [/HTML comment/, ["text.html"]],
  [/local filesystem path/, ["text.path"]],
  [/secret-like values/, ["text.secret"]],
  [/reserved server marker/, ["text.marker"]],
];
function problemFields(detail: unknown): string[] {
  const problems = (detail as { problems?: unknown } | null | undefined)?.problems;
  const out = new Set<string>();
  for (const p of Array.isArray(problems) ? problems : []) {
    const hit = PROBLEM_FIELDS.find(([re]) => re.test(String(p)));
    for (const f of hit?.[1] ?? ["completion"]) out.add(f);
  }
  return [...out].slice(0, 10);
}

/**
 * A refusal of the agent's own completion result, by the contract: its shape (`usage`) or its
 * consistency and content (`policy-denied`). The work is verified; the result is the agent's to
 * redo, so the dispatcher relaunches within the approval rather than resending it as it is.
 * Anything else the lifecycle refuses (a publication, a policy of the repository) is not this.
 */
function completionRefusal(
  error: { code?: unknown; message?: unknown; detail?: unknown } | undefined,
): string[] | null {
  if (!error || typeof error.message !== "string") return null;
  if (error.code === "usage" && /^the completion result/.test(error.message))
    return contractFields(error.detail);
  if (
    error.code === "policy-denied" &&
    /^the completion result is inconsistent or unsafe/.test(error.message)
  )
    return problemFields(error.detail);
  return null;
}

/** A lifecycle service result as the dispatcher's typed port error. */
function unwrap<T>(d: typeof DispatchModule, r: ServiceResult<T>): T {
  if (r.ok) return r.value;
  const kind =
    r.error.exit === EXIT.incomplete
      ? "incomplete"
      : r.error.exit === EXIT.failed
        ? "failed"
        : "refused";
  throw new d.LifecycleError(kind, r.error.code, r.error.message, r.error.detail);
}

function ports(
  d: typeof DispatchModule,
  rt: Runtime,
  entry: DispatchModule.RepositoryEntry,
): DispatchModule.RepositoryPorts {
  const repoRt: Runtime = { ...rt, cwd: entry.checkout };
  const repository = locateRepository(repoRt);
  const ctx = openContext(repoRt, { repository });
  const services = createLifecycleServices({ runtime: repoRt, repository });
  let trustedCache: ReturnType<typeof trustedBase>["config"] | null = null;
  const trusted = () => {
    trustedCache ??= trustedBase(repoRt, repository.root, ctx.working()).config;
    return trustedCache;
  };
  const gh = () => ctx.github(trusted());
  const gate = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      if (error instanceof GitHubAdapterError)
        throw new d.LifecycleError("failed", "github-failed", error.message);
      throw error;
    }
  };
  const initiativeFor = async (branch: string) => {
    const records = await ctx.state.list();
    const r = records.find((x) => x.branch === branch && !x.cleanedAt && x.specification);
    return r?.specification
      ? { ticket: r.ticket, issue: r.specification.issueNumber, digest: r.specification.digest }
      : null;
  };

  let readerCache: ReturnType<typeof artifactReader> | null = null;
  let identityCache: {
    at: number;
    value: { repository: string; repositoryId: number; defaultBranch: string };
  } | null = null;
  const safeGit = (cwd: string, args: readonly string[]) =>
    gitRun(rt, cwd, ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args]);
  const tracker: DispatchModule.TrackerPort = {
    async identity() {
      // Read once per five minutes, not once per candidate.
      if (identityCache && rt.now() - identityCache.at < 300_000) return identityCache.value;
      const t = trusted();
      const body = (await gate(() =>
        gh().transport.get(`/repos/${t.repository.owner}/${t.repository.name}`),
      )) as {
        id?: unknown;
        full_name?: unknown;
        default_branch?: unknown;
      };
      if (typeof body.id !== "number" || typeof body.full_name !== "string")
        throw new d.LifecycleError("failed", "github-failed", "the repository could not be read");
      const value = {
        repository: body.full_name,
        repositoryId: body.id,
        defaultBranch:
          typeof body.default_branch === "string" ? body.default_branch : t.repository.baseBranch,
      };
      identityCache = { at: rt.now(), value };
      return value;
    },
    async discover(since) {
      const evidence = gh().evidence;
      // The published marker in this repository's own namespace; the tracker verifies it again.
      const marker = `<!-- ${trusted().specification?.markerNamespace ?? "comforge-spec"}:engineering-spec v1 ticket=`;
      const refs: DispatchModule.CandidateRef[] = [];
      const id = await tracker.identity();
      const after = (at: string | null) => since === null || (at !== null && at >= since);
      for (const issue of await gate(() => evidence.listIssues({ state: "open" })))
        if (!issue.isPullRequest && issue.body.text.includes(marker) && after(issue.updatedAt))
          refs.push({ repositoryId: id.repositoryId, kind: "initial", issue: issue.number });
      for (const pr of await gate(() => evidence.listPullRequests({ state: "open" })))
        if (after(pr.updatedAt) && (await initiativeFor(pr.headRef)))
          refs.push({
            repositoryId: id.repositoryId,
            kind: "revision",
            pullRequest: pr.number,
            reviewedHead: pr.headSha,
          });
      return refs;
    },
    async specification(issue) {
      const spec = specificationProtocol(trusted());
      if (!spec)
        throw new d.LifecycleError("refused", "config-invalid", "no specification section");
      try {
        const r = await readSpecificationIssue(gh().evidence, spec, issue);
        return {
          issue,
          open: r.issue.state === "open",
          digestMatches: r.verified,
          ticket: r.verification?.ticketId ?? null,
          digest: r.verification?.digest ?? null,
          isPullRequest: false,
          // Who GitHub authenticated as the author, from the API's own representation of the
          // issue. Identity only: the dispatcher weighs it against the repository's pinned
          // `publishers` policy, and the issue's own text is never part of it.
          publisher: r.publisher,
          // Only verified text: the agent reads it as data, never an unverified edit.
          text:
            r.verified && typeof r.specification === "string"
              ? { title: r.issue.title.text, body: r.specification }
              : null,
        };
      } catch (error) {
        if (error instanceof GitHubAdapterError && error.code === "wrong-target")
          return {
            issue,
            open: false,
            digestMatches: false,
            ticket: null,
            digest: null,
            isPullRequest: true,
          };
        if (error instanceof GitHubAdapterError)
          throw new d.LifecycleError("failed", "github-failed", error.message);
        throw error;
      }
    },
    async pullRequest(number) {
      const t = trusted();
      const pr = await gate(() => gh().evidence.getPullRequest(number));
      const full = `${t.repository.owner}/${t.repository.name}`.toLowerCase();
      return {
        number,
        open: pr.state === "open",
        merged: pr.merged,
        headSha: pr.head.sha,
        baseBranch: pr.base.ref,
        sameRepository: (pr.head.repository ?? "").toLowerCase() === full,
        initiative: await initiativeFor(pr.head.ref),
      };
    },
    async latestReview(number) {
      // A repository without a review section has no trusted reviewer: no review, no revision.
      if (!trusted().review) return null;
      const r = await services.advisoryReviews({ pr: number, select: "latest" });
      if (!r.ok) {
        if (r.error.code === "not-found") return null;
        throw new d.LifecycleError("failed", r.error.code, r.error.message);
      }
      const review = (r.value as { review?: Record<string, unknown> }).review;
      if (
        !review ||
        typeof review.reviewedHeadSha !== "string" ||
        typeof review.reviewDigest !== "string"
      )
        return null;
      return {
        commentId: review.commentId as number,
        reviewedHead: review.reviewedHeadSha,
        digest: review.reviewDigest,
        verdict: review.verdict as DispatchModule.ReviewState["verdict"],
        trusted: review.integrity === "verified" && review.provenance === "trusted_author",
        stale: review.stale === true,
        // 0.27.0: the forge-authenticated author of a trusted review (a follow-up budget may name it).
        reviewer:
          review.provenance === "trusted_author" && typeof review.author === "string"
            ? review.author
            : null,
        // The review as the agent needs it: its findings and summary, bounded; no metadata.
        content: (() => {
          const { integrity: _i, provenance: _p, ...rest } = review;
          const text = JSON.stringify(rest, null, 2);
          return text.length <= 65_536 ? text : null;
        })(),
      };
    },
    async comments(issue, options) {
      // Every page (an incomplete listing is refused, never returned short), and GitHub's own
      // `updated_at` on each comment, which the dispatcher keeps as its watermark for `since`.
      const list = await gate(() =>
        gh().evidence.listIssueComments(issue, options?.since ? { since: options.since } : {}),
      );
      return list.map((c) => ({ commentId: c.id, body: c.body.text, updatedAt: c.updatedAt }));
    },
    async trustedKeys() {
      const a = trusted().security.authorization;
      return a?.mode === "owner-grant"
        ? a.trustedKeys.map((k) => ({ keyId: k.keyId, publicKeyPem: k.publicKeyPem }))
        : [];
    },
    async artifact(request) {
      // The supervisor's own verified read (`artifacts get`); the agent never reads GitHub.
      let reader: Awaited<ReturnType<typeof artifactReader>>;
      try {
        readerCache ??= artifactReader(repoRt);
        reader = await readerCache;
      } catch {
        readerCache = null;
        return { status: "unavailable" };
      }
      try {
        const r = await reader.exchange.get(request.target, request.id, {
          maxBytes: request.maxBytes,
        });
        const m = r.manifest;
        return {
          status: "ok",
          bytes: r.bytes,
          manifest: {
            id: m.id,
            filename: m.filename,
            mime: m.mime,
            bytes: m.bytes,
            sha256: m.sha256,
            purpose: m.purpose,
            repository: m.repository,
            association: { kind: m.association.kind, number: m.association.number },
            expiresAt: m.retention.expiresAt,
            // What the bytes are, as the exchange sniffed them: checked against the name.
            presentation: r.presentation,
          },
        };
      } catch (error) {
        if (!(error instanceof reader.A.ArtifactError)) return { status: "unavailable" };
        return { status: ARTIFACT_STATUS[error.code] ?? "unavailable" };
      }
    },
    async checks(number) {
      const pr = await gate(() => gh().evidence.getPullRequest(number));
      const evidence = await gate(() => gh().evidence.getChecks(pr.head.sha));
      // 0.27.0: commit statuses too (the older API some CI services use). A credential that may
      // not read them leaves the verdict incomplete, never passing by omission.
      const statuses = await gate(() => gh().evidence.getCommitStatuses(pr.head.sha)).catch(
        () => null,
      );
      const done = evidence.checks.filter((c) => c.status === "completed");
      const failing = done.filter(
        (c) => !["success", "neutral", "skipped"].includes(c.conclusion ?? ""),
      ).length;
      return {
        headSha: pr.head.sha,
        open: pr.state === "open",
        state:
          evidence.checks.length === 0
            ? "none"
            : failing > 0
              ? "failing"
              : done.length < evidence.checks.length
                ? "pending"
                : "passing",
        total: evidence.checks.length,
        failing,
        checks: [
          ...evidence.checks.map((c) => ({
            id: c.id,
            name: c.name,
            source: "check-run" as const,
            status: c.status,
            conclusion: c.conclusion,
          })),
          ...(statuses?.statuses ?? []).map((s) => ({
            id: s.id,
            name: s.context,
            source: "status" as const,
            status: s.state,
            conclusion: s.state,
          })),
        ],
        statusesRead: statuses !== null,
      };
    },
  };

  const lifecycle: DispatchModule.LifecyclePort = {
    async prepare(input) {
      if (input.kind === "revision") {
        const v = unwrap(
          d,
          await services.revise({
            pr: input.pullRequest as number,
            ...(input.reviewedHead ? { reviewedHead: input.reviewedHead } : {}),
          }),
        );
        return { initiative: v.initiative, checkout: v.checkout };
      }
      const started = await services.start({
        id: input.ticket,
        issue: input.issue,
        expectDigest: input.specDigest,
        // dispatch 0.7.0 (issue #198): the repository's configured mode; it can only raise.
        ...(input.tdd ? { tdd: input.tdd } : {}),
      });
      if (started.ok)
        return { initiative: started.value.initiative, checkout: started.value.checkout };
      // An explicit retry finds its own initiative started: reuse it only if it is the same work.
      const existing = await ctx.state.get(input.ticket);
      if (
        started.error.code === "conflict" &&
        existing &&
        !existing.cleanedAt &&
        existing.specification?.issueNumber === input.issue &&
        existing.specification.digest === input.specDigest &&
        existing.publications.length === 0
      )
        return { initiative: existing.operationId, checkout: existing.checkout };
      return unwrap(d, started);
    },
    async status(initiative) {
      const v = unwrap(d, await services.status({ id: initiative })) as {
        stage?: unknown;
        checkout?: unknown;
        lastPublication?: { prNumber?: unknown; commit?: unknown } | null;
      };
      return {
        stage: typeof v.stage === "string" ? v.stage : "unknown",
        checkout: typeof v.checkout === "string" ? v.checkout : null,
        pullRequest:
          typeof v.lastPublication?.prNumber === "number" ? v.lastPublication.prNumber : null,
        publishedHead:
          typeof v.lastPublication?.commit === "string" &&
          /^[0-9a-f]{40}$/.test(v.lastPublication.commit)
            ? v.lastPublication.commit
            : null,
      };
    },
    async head(checkout) {
      // Git in a checkout an agent wrote: no credential in the environment, and nothing the
      // checkout's own config could make Git run (fsmonitor, hooks).
      const sha = safeGit(checkout, ["rev-parse", "HEAD"]);
      const porcelain = safeGit(checkout, ["status", "--porcelain", "--untracked-files=normal"]);
      const dirs = safeGit(checkout, [
        "rev-parse",
        "--path-format=absolute",
        "--git-dir",
        "--git-common-dir",
      ]);
      if (sha.status !== 0 || porcelain.status !== 0 || dirs.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "the checkout's head could not be read");
      const [gitDir, commonDir] = dirs.stdout.trim().split("\n") as [string, string];
      return {
        sha: sha.stdout.trim(),
        clean: porcelain.stdout.trim() === "",
        // A commit writes its worktree's own Git directory and the shared objects, refs and logs.
        gitWritable: [gitDir, ...["objects", "refs", "logs"].map((d) => `${commonDir}/${d}`)],
        gitDirs: gitDir === commonDir ? [gitDir] : [gitDir, commonDir],
      };
    },
    async workingTree(checkout, since) {
      const status = safeGit(checkout, [
        "--no-optional-locks",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=normal",
      ]);
      if (status.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "the checkout could not be read");
      const branch = safeGit(checkout, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
      const descends = safeGit(checkout, ["merge-base", "--is-ancestor", since, "HEAD"]);
      const at = safeGit(checkout, [
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        MANUAL_OUTCOME,
      ]);
      return {
        status: status.stdout,
        branch: branch.status === 0 ? branch.stdout.trim() : null,
        descends: descends.status === 0,
        // A regular file of bounded size, read without following a link.
        outcome: at.status === 0 ? d.readRegular(at.stdout.trim(), 262_144) : null,
      };
    },
    async clearManualOutcome(checkout) {
      const at = safeGit(checkout, [
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        MANUAL_OUTCOME,
      ]);
      if (at.status === 0) rmSync(at.stdout.trim(), { force: true });
    },
    async agentSettingsChanged(initiative) {
      const record = await ctx.state.get(initiative);
      if (!record) throw new d.LifecycleError("refused", "not-found", "no such initiative");
      // The agent clients' own settings must be the base's: a pull request head (or an earlier
      // run) cannot loosen the permissions or remove the hooks the next agent runs under. The
      // working tree counts, not only commits: a client reads the files that are there, so a
      // settings file an earlier launch left uncommitted, untracked or ignored is a change too.
      const tracked = safeGit(record.checkout, [
        "diff",
        "--name-only",
        record.base.sha,
        "--",
        ...AGENT_SETTINGS_PATHS,
      ]);
      // Issue #181 (7): untracked files the repository does not ignore count, all of them; an
      // ignored one counts only where a client reads it (`.claude/settings.local.json`, the
      // agents, commands, skills and hooks directories...), so a repository's own tooling state
      // (`.claude/checkpoint.md`, its ignored caches) does not stop a continuation.
      const untracked = safeGit(record.checkout, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "--",
        ...AGENT_SETTINGS_PATHS,
      ]);
      const ignored = safeGit(record.checkout, [
        "ls-files",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--",
        ...AGENT_SETTINGS_PATHS,
      ]);
      if (tracked.status !== 0 || untracked.status !== 0 || ignored.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "agent settings could not be compared");
      return [
        ...new Set([
          ...`${tracked.stdout}\n${untracked.stdout}`.split("\n").filter(Boolean),
          ...ignored.stdout.split("\n").filter(Boolean).filter(clientReads),
        ]),
      ];
    },
    // 0.4.0 (issue #175 revision): the validation commands the agent is told to run, from the
    // initiative's trusted configuration, for the launch preflight to check before a launch.
    async validationCommands(initiative) {
      const { trusted } = await loadInitiative(ctx, initiative);
      return trusted.validation.commands.map((c) => ({
        name: c.name,
        run: [...c.run],
        // Issue #206 R1: the programs a check declares, for the launch preflight to find.
        ...(c.requires?.programs ? { requires: { programs: [...c.requires.programs] } } : {}),
      }));
    },
    // Issue #206 R1: the trusted base's declared checks, for `readiness` before any initiative.
    async repositoryChecks() {
      const t = trusted();
      const of = (
        c: { name: string; run: readonly string[]; requires?: Record<string, unknown> },
        required: boolean,
      ) => ({
        name: c.name,
        run: [...c.run],
        required,
        ...(c.requires ? { requires: JSON.parse(JSON.stringify(c.requires)) } : {}),
        ...((c as { defer?: string }).defer === "owner" ? { defer: "owner" as const } : {}),
      });
      return [
        ...t.validation.commands.map((c) => of(c, true)),
        ...t.verification.optional.map((c) => of(c, false)),
      ];
    },
    // Issue #181 (5): verification's own prerequisites, in this CLI, from the trusted base.
    async verificationPrerequisites() {
      const out: { id: string; ok: boolean; remediation: string }[] = [];
      if (trusted().verification.security) {
        let ok = true;
        try {
          await loadSecurity();
        } catch {
          ok = false;
        }
        out.push({
          id: "security-engine",
          ok,
          remediation: ok
            ? "verification.security: @comforge/validation with the security engine is installed next to this CLI"
            : "verification.security needs @comforge/validation with the security engine next to the CLI the dispatcher runs: install it with the CLI (npm install --save-exact @comforge/validation, the version the CLI pins as its peer)",
        });
      }
      return out;
    },
    async completionTemplate() {
      const t = completionTemplate(ctx, { issueType: "implementation", outcome: "completed" })
        .result as Record<string, unknown>;
      // The identity the lifecycle states itself (see deliver below) is not the agent's to fill.
      for (const k of [
        "contract",
        "issueNumber",
        "ticketId",
        "specificationDigest",
        "sourceRevision",
        "pullRequest",
      ])
        delete t[k];
      const execution = t.execution as Record<string, unknown> | undefined;
      if (execution) delete execution.runner;
      // One placeholder per list, so an agent sees the element type (a model wrote objects where
      // the contract takes paths); empty lists showed none. Replace or remove each.
      t.changedArtifacts = ["<repository-relative path of a file you changed>"];
      t.limitations = ["<a limitation, or remove this entry>"];
      t.nextSteps = ["<a next step, or remove this entry>"];
      return t;
    },
    async verify(initiative, options) {
      // Issue #178 revision: the dispatcher's own verification environment and values to mask.
      const r = await services.verify({
        id: initiative,
        ...(options?.environment ? { environment: options.environment } : {}),
        ...(options?.redact ? { redact: options.redact } : {}),
        ...(options?.defer?.length ? { defer: options.defer } : {}),
      });
      // The lifecycle's trailer rule, as its own code: the agent can reword its unpublished commits.
      if (!r.ok && r.error.code === "policy-denied" && /^commits without /.test(r.error.message))
        throw new d.LifecycleError("refused", "trailer-missing", r.error.message, {
          commits: Array.isArray(r.error.detail.commits) ? r.error.detail.commits.length : 0,
        });
      // A failing validation is a result, not an error.
      if (!r.ok && r.error.code === "validation-failed")
        return { status: "FAIL", commit: String(r.error.detail.commit ?? "") };
      const v = unwrap(d, r);
      return {
        status: v.status,
        commit: v.commit,
        ...(Array.isArray((v as { deferred?: unknown }).deferred)
          ? { deferred: (v as { deferred: string[] }).deferred }
          : {}),
      };
    },
    async deliver(input) {
      const record = await ctx.state.get(input.initiative);
      if (!record) throw new d.LifecycleError("refused", "not-found", "no such initiative");
      const t = trusted();
      // The head being delivered: what the checkout holds now (deliver refuses any other).
      const headNow = safeGit(record.checkout, ["rev-parse", "HEAD"]);
      const verified = headNow.status === 0 ? headNow.stdout.trim() : undefined;
      // Identity is the lifecycle's to state, never the agent's: the contract, the issue, the
      // ticket, the specification digest, the verified head and the runner come from the record
      // and the trusted configuration. The agent's result keeps only what it alone can say.
      const given = input.result as Record<string, unknown>;
      const execution = (given.execution ?? {}) as Record<string, unknown>;
      const result: Record<string, unknown> = {
        ...given,
        ...(t.completion ? { contract: t.completion.scheme } : {}),
        ...(record.specification
          ? {
              issueNumber: record.specification.issueNumber,
              specificationDigest: record.specification.digest,
            }
          : {}),
        ticketId: record.ticket,
        ...(verified ? { sourceRevision: verified } : {}),
        execution: {
          ...execution,
          ...(t.completion ? { runner: t.completion.runner.id } : {}),
          model:
            typeof execution.model === "string" && execution.model
              ? execution.model
              : "unspecified",
        },
      };
      delete result.pullRequest;
      const r = await services.deliver({
        id: input.initiative,
        title: input.title,
        raw: result,
        draft: input.draft,
        execute: input.execute,
      });
      // A completion result its contract refuses: the work stands; the result needs redoing. Its
      // shape, and since issue #206 its consistency and content too: 0.7.0 held an inconsistent
      // result as delivery-refused, and each retry re-sent the same bytes to the same refusal.
      const refusedResult = r.ok ? null : completionRefusal(r.error);
      if (!r.ok && refusedResult)
        throw new d.LifecycleError("refused", "completion-invalid", r.error.message, {
          fields: refusedResult,
        });
      const v = unwrap(d, r);
      // Issue #181 (2): a delivery that stopped part-way says where and why, never only that it
      // did. The attempt's own outcome decides: a clean stop (a refusal before the stage's write)
      // is `incomplete`; a lost answer, or anything that is not a lifecycle error, `uncertain`.
      if (v.delivery === "incomplete") {
        const e = (v as { error?: { code?: unknown; message?: unknown; detail?: unknown } }).error;
        const code =
          typeof e?.code === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(e.code) ? e.code : "error";
        const stage = String((v as { failedStage?: unknown }).failedStage ?? "unknown");
        const contract = completionRefusal(e);
        return {
          delivery: v.delivery,
          pullRequest: v.pullRequest ?? null,
          stopped: {
            stage: /^[a-z][a-z_-]{0,31}$/.test(stage) ? stage : "unknown",
            code: contract ? "completion-invalid" : code,
            outcome: contract || refusalCode(code) ? "refused" : "uncertain",
            ...(contract ? { fields: contract } : {}),
          },
        };
      }
      return { delivery: v.delivery, pullRequest: v.pullRequest ?? null };
    },
    async remote(initiative) {
      const record = await ctx.state.get(initiative);
      if (!record || record.cleanedAt)
        throw new d.LifecycleError("refused", "not-found", "no such initiative");
      const t = trusted();
      const head = safeGit(record.checkout, ["rev-parse", "HEAD"]);
      const line = safeGit(record.checkout, [
        "ls-remote",
        t.repository.remote,
        `refs/heads/${record.branch}`,
      ]);
      if (head.status !== 0 || line.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "the remote branch could not be read");
      const local = head.stdout.trim();
      const remoteHead = line.stdout.trim().split(/\s/)[0] || null;
      let relation: DispatchModule.RemoteState["relation"] = "absent";
      if (remoteHead === local) relation = "at-head";
      else if (remoteHead) {
        // An ancestor of the head this checkout already has is an earlier publication of this
        // branch. A commit the checkout does not know, or one that is not an ancestor, is not.
        const known = safeGit(record.checkout, ["cat-file", "-e", `${remoteHead}^{commit}`]);
        const ancestor =
          known.status === 0 &&
          safeGit(record.checkout, ["merge-base", "--is-ancestor", remoteHead, local]).status === 0;
        relation = ancestor ? "behind" : "diverged";
      }
      const open = await gate(() => gh().evidence.listPullRequests({ state: "open" }));
      const full = `${t.repository.owner}/${t.repository.name}`.toLowerCase();
      const mine = [];
      for (const p of open.filter((x) => x.headRef === record.branch)) {
        // A fork's branch of the same name is someone else's pull request.
        const pull = await gate(() => gh().evidence.getPullRequest(p.number));
        if ((pull.head.repository ?? "").toLowerCase() === full) mine.push(p);
      }
      // Two open pull requests of one branch is not a state the lifecycle makes: not ours to guess.
      if (mine.length > 1) relation = "diverged";
      const pr = mine[0];
      return {
        head: remoteHead,
        relation,
        pullRequest: pr ? { number: pr.number, headSha: pr.headSha } : null,
      };
    },
    async cleanup(input) {
      // The lifecycle's own cleanup, by the pull request, with its checks and authorization.
      // Bound to the job's initiative and, executing, to the steps the dispatcher approved:
      // the lifecycle refuses anything else before a step runs.
      const r = await services.cleanup({
        target: String(input.pullRequest),
        execute: input.execute,
        expectInitiative: input.initiative,
        ...(input.execute ? { allowSteps: input.allowSteps ?? [] } : {}),
      });
      const v = unwrap(d, r) as {
        initiative?: unknown;
        stepIds?: unknown;
        cleanup?: unknown;
        failedStep?: unknown;
      };
      // The pull request resolved to another initiative than the job's: not this job's to clean.
      if (v.initiative !== input.initiative)
        throw new d.LifecycleError(
          "refused",
          "conflict",
          "the pull request is another initiative's",
        );
      const steps = Array.isArray(v.stepIds) ? v.stepIds.map(String) : [];
      if (!input.execute) return { status: "planned" as const, steps };
      return v.cleanup === "incomplete"
        ? {
            status: "incomplete" as const,
            steps,
            ...(typeof v.failedStep === "string" ? { failedStep: v.failedStep } : {}),
          }
        : { status: "cleaned" as const, steps };
    },
    async observeMerge(input) {
      // Verified by the lifecycle on its own (its last publication, merged at the published commit,
      // on the base), apart from everything a cleanup also needs; removes nothing.
      try {
        const r = await observeMergeInLifecycle(ctx, input);
        return { recorded: r.recorded };
      } catch (error) {
        if (error instanceof CliError)
          throw new d.LifecycleError("refused", error.code, error.message);
        throw error;
      }
    },
    async reconcileWrites(initiative, options) {
      // `comforge recover`: it reads GitHub and settles the write ledger. With `abandon`, the
      // lifecycle gives up only a write of which a complete search found no copy.
      const r = await services.recover({
        id: initiative,
        execute: true,
        ...(options?.abandonUnfound ? { abandon: true } : {}),
      });
      if (!r.ok) throw new d.LifecycleError("failed", r.error.code, r.error.message);
      const reconciled = (r.value as { reconciled?: { status?: unknown }[] }).reconciled ?? [];
      return {
        unresolved: reconciled.filter((o) => o.status !== "verified" && o.status !== "abandoned")
          .length,
      };
    },
  };
  return { tracker, lifecycle };
}

/**
 * The lifecycle's events of every configured repository (dispatch 0.4.0, issue #175): each
 * repository's own lifecycle record, read from its primary checkout's state, projected by
 * `lifecycleFacts`. Initiatives started by hand are there as much as dispatched ones. Read on
 * each page: the record is the durable source, so nothing is lost while nothing reads it.
 */
function lifecycleProducer(
  d: typeof DispatchModule,
  rt: Runtime,
  config: DispatchModule.DispatchConfig,
): DispatchModule.CloudEventProducer<DispatchModule.LifecycleCloudEvent> {
  // One projection per delivery pass (issue #175 revision, R6): the first page of a pass (no
  // cursor) projects every record; the pages after it read that snapshot instead of projecting
  // everything again for each page. A record whose version is unchanged is not projected again.
  let snapshot: { at: number; events: DispatchModule.LifecycleCloudEvent[] } | null = null;
  const projected = new Map<
    string,
    { version: number; events: DispatchModule.LifecycleCloudEvent[] }
  >();
  const all = async (): Promise<DispatchModule.LifecycleCloudEvent[]> => {
    const out: DispatchModule.LifecycleCloudEvent[] = [];
    for (const entry of Object.values(config.repositories)) {
      let records: Awaited<ReturnType<ReturnType<typeof openContext>["state"]["list"]>>;
      try {
        const repoRt: Runtime = { ...rt, cwd: entry.checkout };
        records = await openContext(repoRt, { repository: locateRepository(repoRt) }).state.list();
      } catch {
        // A repository whose state cannot be read contributes nothing this time, and is read
        // again next time; its events are not lost, only later.
        continue;
      }
      for (const record of records) {
        // An initiative id the contract cannot carry is left out, as is a record that cannot be
        // projected: each on its own, never the stream with it.
        if (!/^[A-Za-z][A-Za-z0-9._-]{0,79}$/.test(record.ticket)) continue;
        const memo = `${entry.repositoryId}/${record.ticket}`;
        const known = projected.get(memo);
        if (known && known.version === record.version) {
          out.push(...known.events);
          continue;
        }
        try {
          const events: DispatchModule.LifecycleCloudEvent[] = [];
          for (const { attempt, facts } of lifecycleFacts(record))
            for (const fact of facts) {
              const e = d.lifecycleCloudEvent(fact, {
                repositoryId: entry.repositoryId,
                repository: entry.repository,
                initiative: record.ticket,
                attempt,
              });
              if (d.parseLifecycleEvent(e).ok) events.push(e);
            }
          projected.set(memo, { version: record.version, events });
          out.push(...events);
        } catch {
          // A damaged record: its events wait until it is readable.
        }
      }
    }
    // Code-unit order, the same order the cursor compares with (never locale order).
    return out.sort((a, b) => {
      const x = d.lifecycleEventKey(a);
      const y = d.lifecycleEventKey(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  };
  return {
    types: [d.LIFECYCLE_EVENT_TYPE],
    async page(cursor, limit) {
      if (!cursor || !snapshot || rt.now() - snapshot.at > 60_000)
        snapshot = { at: rt.now(), events: await all() };
      const after = snapshot.events.filter((e) => !cursor || d.lifecycleEventKey(e) > cursor);
      const events = after.slice(0, limit);
      const last = events.at(-1);
      return {
        events,
        nextCursor: last ? d.lifecycleEventKey(last) : cursor,
        more: after.length > events.length,
      };
    },
  };
}

/**
 * Revision 2 (R9): the lifecycle's refusal audit of every configured repository, as events (its
 * own type). Read from the audit store, never from the initiative records' success state.
 */
function refusalProducer(
  d: typeof DispatchModule,
  rt: Runtime,
  config: DispatchModule.DispatchConfig,
): DispatchModule.CloudEventProducer<DispatchModule.LifecycleRefusalCloudEvent> {
  const all = async (): Promise<DispatchModule.LifecycleRefusalCloudEvent[]> => {
    const out: DispatchModule.LifecycleRefusalCloudEvent[] = [];
    for (const entry of Object.values(config.repositories)) {
      try {
        const repoRt: Runtime = { ...rt, cwd: entry.checkout };
        const state = openContext(repoRt, { repository: locateRepository(repoRt) }).state;
        for (const record of await state.list()) {
          if (!/^[A-Za-z][A-Za-z0-9._-]{0,79}$/.test(record.ticket)) continue;
          // By the initiative's own id (a phased initiative's included), as it is audited.
          if (!/^[A-Za-z][A-Za-z0-9._-]{0,79}$/.test(record.operationId)) continue;
          for (const r of await state.audit(record.operationId)) {
            const e = d.lifecycleRefusalEvent(r, {
              repositoryId: entry.repositoryId,
              repository: entry.repository,
              initiative: record.operationId,
            });
            if (d.parseLifecycleRefusalEvent(e).ok) out.push(e);
          }
        }
      } catch {
        // Unreadable now: read again next time.
      }
    }
    return out.sort((a, b) => {
      const x = d.refusalEventKey(a);
      const y = d.refusalEventKey(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  };
  // One read per delivery pass: later pages read the snapshot (review of revision 2).
  let snapshot: { at: number; events: DispatchModule.LifecycleRefusalCloudEvent[] } | null = null;
  return {
    types: [d.LIFECYCLE_REFUSAL_EVENT_TYPE],
    async page(cursor, limit) {
      if (!cursor || !snapshot || rt.now() - snapshot.at > 60_000)
        snapshot = { at: rt.now(), events: await all() };
      const after = snapshot.events.filter((e) => !cursor || d.refusalEventKey(e) > cursor);
      const events = after.slice(0, limit);
      const last = events.at(-1);
      return {
        events,
        nextCursor: last ? d.refusalEventKey(last) : cursor,
        more: after.length > events.length,
      };
    },
  };
}

/** This host, as a short digest of its name: compared, never shown. */
function hostId(): string {
  return createHash("sha256").update(hostname()).digest("hex").slice(0, 16);
}

interface HeartbeatRecord {
  at: string;
  restartRequired?: string[];
  pid?: number;
  instance?: string;
  mode?: string;
  startedAt?: string;
  host?: string;
  configRevision?: string | null;
  stoppedAt?: string;
}

function readHeartbeatRecord(file: string): HeartbeatRecord | null {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    return typeof r.at === "string" ? (r as unknown as HeartbeatRecord) : null;
  } catch {
    return null;
  }
}

/** Whether a process of this host exists: `unknown` when it cannot be asked (another user's). */
function processState(pid: number): "running" | "exited" | "unknown" {
  try {
    process.kill(pid, 0);
    return "running";
  } catch (error) {
    const code = (error as { code?: string }).code;
    return code === "ESRCH" ? "exited" : "unknown";
  }
}

/**
 * Issue #206 (R1): status with the heartbeat's writer. A heartbeat whose writer has exited, or
 * a watch that stopped, is stale however recent; one from another host, or a writer that cannot
 * be asked, keeps its age as before (`process: "unknown"`). A 0.7.0 heartbeat has no writer:
 * `runtime: null`, and its age alone decides, as it did. The pid is checked here; a client that
 * can also compare the process start (PID reuse) does so itself.
 */
function withRuntime(
  status: Record<string, unknown>,
  record: HeartbeatRecord | null,
): Record<string, unknown> {
  const heartbeat = status.heartbeat as Record<string, unknown> | undefined;
  if (!heartbeat || typeof heartbeat !== "object") return status;
  const known =
    record && typeof record.pid === "number" && Number.isSafeInteger(record.pid) && record.pid > 0;
  if (!record || !known) return { ...status, heartbeat: { ...heartbeat, runtime: null } };
  const sameHost = record.host === hostId();
  const proc = sameHost ? processState(record.pid as number) : "unknown";
  const stopped =
    typeof record.stoppedAt === "string" && Date.parse(record.stoppedAt) >= Date.parse(record.at);
  return {
    ...status,
    heartbeat: {
      ...heartbeat,
      stale: heartbeat.stale === true || stopped || proc === "exited",
      stopped,
      runtime: {
        pid: record.pid,
        instance: typeof record.instance === "string" ? record.instance : null,
        mode: typeof record.mode === "string" ? record.mode : null,
        startedAt: typeof record.startedAt === "string" ? record.startedAt : null,
        configRevision: typeof record.configRevision === "string" ? record.configRevision : null,
        // Issue #206 R1: saved changes this watch could not take on without a restart.
        restartRequired: Array.isArray(record.restartRequired)
          ? record.restartRequired.slice(0, 32)
          : [],
        sameHost,
        process: proc,
        stoppedAt: stopped ? record.stoppedAt : null,
      },
    },
  };
}

function uid(): number | undefined {
  return typeof process.getuid === "function" ? process.getuid() : undefined;
}

export async function dispatch(rt: Runtime, options: DispatchOptions): Promise<CommandResult> {
  const d = await load();
  const file = options.config ?? d.defaultPaths(rt.env).config;
  let config: DispatchModule.DispatchConfig;
  // Issue #206: the revision (sha256 of the file's bytes, as Studio names a save) this run loaded,
  // known only when the file read the same before and after the load.
  const bytesOf = () => {
    try {
      return readFileSync(file);
    } catch {
      return null;
    }
  };
  const loadedBefore = bytesOf();
  let configRevision: string | null = null;
  try {
    config = d.loadDispatchConfig(file, { uid: uid() });
    const loadedAfter = bytesOf();
    configRevision =
      loadedBefore && loadedAfter && loadedBefore.equals(loadedAfter)
        ? createHash("sha256").update(loadedAfter).digest("hex")
        : null;
  } catch (error) {
    // `doctor` diagnoses: a missing or unsafe configuration is its first failed check.
    if (error instanceof d.ConfigError && options.action === "doctor")
      return {
        result: {
          action: "doctor",
          schema: d.SCHEMAS.result,
          ok: false,
          checks: [
            {
              id: "config",
              status: "fail",
              detail: `${error.message} (${error.code})${
                Array.isArray(error.detail.issues) ? `: ${error.detail.issues.join("; ")}` : ""
              }`,
            },
          ],
          next:
            error.code === "config-missing"
              ? `write ${file} (mode 600): see docs/guides/local-dispatch.md`
              : `fix ${file} (yours alone, mode 600, the keys above)`,
        },
        exit: EXIT.refused,
      };
    if (error instanceof d.ConfigError)
      return fail(CODE_MAP[error.code] ?? "config-invalid", error.message, error.detail);
    throw error;
  }
  const store = d.createDispatchStore({
    directory: d.stateDirectoryOf(config, rt.env),
    clock: () => rt.now(),
  });
  const sinks: DispatchModule.EventSink[] = [];
  if (config.events.mode === "local-jsonl" && config.events.path) {
    const target = config.events.path;
    const { appendFileSync } = await import("node:fs");
    sinks.push({
      async publish(event) {
        appendFileSync(target, `${JSON.stringify(event)}\n`, { mode: 0o600 });
      },
    });
  }
  const stateDir = d.stateDirectoryOf(config, rt.env);
  // One state directory per repository on this account (dispatch 0.4.0, issue #175): two would
  // each spend the same signed grant. Checked before anything is recorded or run.
  const writes =
    (options.action === "scan" && options.record === true) ||
    options.action === "authorize" ||
    (options.action === "answer" && options.execute === true) ||
    options.action === "enqueue" ||
    options.action === "watch" ||
    options.action === "cancel" ||
    options.action === "retry" ||
    options.action === "recover" ||
    options.action === "pause" ||
    options.action === "resume" ||
    (options.action === "events" && options.deliver === true && options.execute === true) ||
    (options.action === "run" && options.execute === true);
  if (writes && typeof d.fenceRepositories === "function") {
    const registry = path.join(path.dirname(d.defaultPaths(rt.env).state), "dispatch-owners");
    const fence = d.fenceRepositories({
      registry,
      stateDirectory: stateDir,
      repositories: Object.values(config.repositories).map((e) => ({
        repository: e.repository,
        repositoryId: e.repositoryId,
      })),
    });
    if (!fence.ok)
      fail(
        "policy-denied",
        `another state directory dispatches ${fence.conflicts.map((c) => c.repository).join(", ")} on this account: one dispatcher state per repository. Stop that dispatcher, then remove its entry in ${registry}`,
        {
          reason: "repository-owned-elsewhere",
          repositories: fence.conflicts.map((c) => c.repository),
        },
      );
  }
  const heartbeatFile = path.join(stateDir, "heartbeat.json");
  // Issue #206 (R1): who writes the heartbeat. A heartbeat alone said only "someone was alive
  // lately"; Studio took a fresh one after its own dispatcher stopped for another runtime's.
  const writer: {
    pid: number;
    instance: string;
    mode: string;
    startedAt: string;
    host: string;
    configRevision: string | null;
    /** The changed paths a running watch could not take on (they need a restart), or none. */
    restartRequired?: string[];
  } = {
    pid: process.pid,
    instance: randomBytes(8).toString("hex"),
    mode: options.action,
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    host: hostId(),
    configRevision,
  };
  const lifecycle =
    typeof d.lifecycleCloudEvent === "function" ? lifecycleProducer(d, rt, config) : undefined;
  const refusals =
    typeof d.lifecycleRefusalEvent === "function" ? refusalProducer(d, rt, config) : undefined;
  const observability = {
    ...(lifecycle ? { lifecycle } : {}),
    ...(refusals ? { lifecycleRefusals: refusals } : {}),
    webhookState: d.fileWebhookState(stateDir),
    fetch: rt.fetchImpl ?? fetch,
    heartbeat: {
      read(): string | null {
        try {
          const at = (JSON.parse(readFileSync(heartbeatFile, "utf8")) as { at?: unknown }).at;
          return typeof at === "string" ? at : null;
        } catch {
          return null;
        }
      },
      write(at: string) {
        d.writeAtomic(stateDir, "heartbeat.json", `${JSON.stringify({ at, ...writer })}\n`);
      },
    },
  };
  const dispatcher = d.createDispatcher({
    config,
    store,
    observability,
    agents: d.agentRegistryFor(config),
    repositories: (_key, entry) => ports(d, rt, entry),
    processes: d.systemProcesses,
    clock: () => rt.now(),
    env: rt.env,
    sinks,
  });
  const needJob = () => options.job ?? fail("usage", `dispatch ${options.action} needs a job id`);
  const run = async (): Promise<Record<string, unknown>> => {
    switch (options.action) {
      case "doctor":
        return dispatcher.doctor({
          offline: options.offline === true,
          ...(options.repository ? { repository: options.repository } : {}),
        });
      case "policy": {
        // 0.4.0 (issue #175 revision): each repository's effective agent policy per client,
        // before any launch. Read-only, from the configuration alone.
        if (typeof (dispatcher as { policies?: unknown }).policies !== "function")
          return fail("usage", "this @comforge/dispatch has no agent policies: 0.4.0 or later");
        return {
          action: "policy",
          ...dispatcher.policies({
            ...(options.repository ? { repository: options.repository } : {}),
            ...(options.client ? { agent: options.client } : {}),
          }),
        };
      }
      case "readiness": {
        // 0.28.0 (issue #206 R1): whether each declared check can be attempted, before any
        // authorization. Read-only and passive: nothing is run, probed or installed, unless the
        // owner asks with `--probe` (issue #206 R4): one connection to GitHub and a look for a
        // browser runtime, bounded.
        if (typeof (dispatcher as { readiness?: unknown }).readiness !== "function")
          return fail("usage", "this @comforge/dispatch has no readiness: 0.8.0 or later");
        return {
          action: "readiness",
          ...(await (
            dispatcher as unknown as {
              readiness(o: {
                repository?: string;
                agent?: string;
                probe?: boolean;
              }): Promise<Record<string, unknown>>;
            }
          ).readiness({
            ...(options.probe ? { probe: true } : {}),
            ...(options.repository ? { repository: options.repository } : {}),
            ...(options.client ? { agent: options.client } : {}),
          })),
        };
      }
      case "answer": {
        // 0.4.0 (issue #175 revision, R3): the owner's answer to the agent's request. A signed
        // envelope (--grant FILE), or local text (--text) where local authorization is allowed.
        if (typeof (dispatcher as { answer?: unknown }).answer !== "function")
          return fail("usage", "this @comforge/dispatch has no answers: 0.4.0 or later");
        if (options.grant && options.text !== undefined)
          return fail("usage", "--grant (a signed answer) or --text (a local one), not both");
        let envelope: unknown;
        if (options.grant)
          try {
            envelope = JSON.parse(readFileSync(options.grant, "utf8"));
          } catch {
            return fail("usage", `${options.grant} is not a readable JSON answer`);
          }
        else if (!options.requestId || options.text === undefined)
          return fail("usage", "dispatch answer JOB --request-id ID --text TEXT (or --grant FILE)");
        return {
          action: "answer",
          ...(await dispatcher.answer({
            jobId: needJob(),
            execute: options.execute === true,
            ...(envelope !== undefined
              ? { envelope, via: "file" as const }
              : { requestId: options.requestId as string, text: options.text as string }),
          })),
          ...(options.execute ? {} : { next: "add --execute to record it" }),
        };
      }
      case "scan":
        return dispatcher.scan({ record: options.record === true });
      case "status":
        return withRuntime(await dispatcher.status(), readHeartbeatRecord(heartbeatFile));
      case "inspect":
        return dispatcher.inspect(needJob());
      case "events": {
        if (options.format && options.format !== "journal" && options.format !== "cloudevents")
          return fail("usage", "--format is journal or cloudevents");
        if (
          options.lifecycleRefusals &&
          (options.deliver || options.lifecycle || options.format === "journal")
        )
          return fail(
            "usage",
            "--lifecycle-refusals reads refused lifecycle actions alone; delivery is --deliver (targets with lifecycleRefusals: true)",
          );
        if (options.lifecycle && options.deliver)
          return fail(
            "usage",
            "--lifecycle reads the lifecycle's events; delivery is --deliver alone (it covers targets with lifecycle: true)",
          );
        if (options.lifecycle && options.format === "journal")
          return fail("usage", "lifecycle events have no journal form: --format cloudevents");
        if (options.deliver) {
          if (options.execute)
            return { action: "events", delivery: await dispatcher.deliverEvents() };
          // The plan: each target, where it stands, and how many events it would be sent now.
          const targets = [];
          for (const t of config.events.webhooks) {
            const st = observability.webhookState.read(t.id);
            let pending = 0;
            let since = st.cursor ?? undefined;
            for (;;) {
              const page = await dispatcher.events({ ...(since ? { since } : {}), limit: 1000 });
              pending += page.events.filter((e) =>
                d.eventMatches(e, {
                  repositories: t.repositories,
                  ...(t.types ? { types: t.types } : {}),
                }),
              ).length;
              if (!page.more || !page.nextCursor) break;
              since = page.nextCursor;
            }
            targets.push({
              id: t.id,
              url: new URL(t.url).origin,
              repositories: t.repositories,
              secret: !rt.env[t.secretEnv]
                ? `missing: set ${t.secretEnv}`
                : d.webhookKey(rt.env[t.secretEnv] as string).length < d.MIN_WEBHOOK_KEY_BYTES
                  ? `too short: ${t.secretEnv} needs at least ${d.MIN_WEBHOOK_KEY_BYTES} bytes`
                  : "present",
              pending,
              // Lifecycle events this target would be sent now (targets with lifecycle: true).
              ...(t.lifecycle && lifecycle
                ? {
                    lifecyclePending: await (async () => {
                      const seen = observability.webhookState.read(`${t.id}--lifecycle`).seen;
                      const names = new Set(t.repositories.map((r) => r.toLowerCase()));
                      const all = await lifecycle.page(null, Number.MAX_SAFE_INTEGER);
                      return all.events.filter(
                        (e) => !seen[e.id] && names.has(e.data.repository.toLowerCase()),
                      ).length;
                    })(),
                  }
                : {}),
              cursor: st.cursor,
              failures: st.failures,
              nextAttemptAt: st.nextAttemptAt,
            });
          }
          return {
            action: "events",
            executed: false,
            targets,
            next: "dispatch events --deliver --execute",
          };
        }
        if (options.lifecycleRefusals) {
          if (!refusals || options.deliver || options.lifecycle || options.format === "journal")
            return fail(
              "usage",
              "--lifecycle-refusals reads refused lifecycle actions alone (dispatch 0.4.0 or later)",
            );
          return {
            stream: "lifecycle-refusals",
            ...(await refusals.page(options.since ?? null, Math.min(options.limit ?? 100, 1000))),
          };
        }
        if (options.lifecycle) {
          if (!lifecycle)
            return fail("usage", "this @comforge/dispatch has no lifecycle events: 0.4.0 or later");
          if (
            options.since &&
            !/^\d{4}-\d\d-\d\dT[\d:.]+Z\|\d{2}\|lifecycle-[0-9a-f]{40}$/.test(options.since)
          )
            return fail("usage", "--since takes a lifecycle cursor (nextCursor of a page)");
          // Already CloudEvents: the lifecycle's events have no journal form.
          return {
            stream: "lifecycle",
            ...(await lifecycle.page(options.since ?? null, Math.min(options.limit ?? 100, 1000))),
          };
        }
        const page = await dispatcher.events({
          ...(options.since ? { since: options.since } : {}),
          ...(options.limit ? { limit: options.limit } : {}),
        });
        return options.format === "cloudevents"
          ? { ...page, events: page.events.map((e) => d.toCloudEvent(e)) }
          : page;
      }
      case "pause":
        return dispatcher.pause();
      case "resume":
        return dispatcher.resume();
      case "cancel":
        return dispatcher.cancel(needJob());
      case "retry":
        return dispatcher.retry(needJob(), { execute: options.execute === true });
      case "recover":
        return dispatcher.recover(needJob(), {
          execute: options.execute === true,
          terminate: options.terminate === true,
          confirm: options.confirm === true,
        });
      case "enqueue": {
        let raw: string;
        try {
          raw = options.request ? readFileSync(options.request, "utf8") : (options.stdin?.() ?? "");
        } catch {
          return fail("usage", "the enqueue request could not be read");
        }
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          return fail("usage", "the enqueue request is not JSON");
        }
        return dispatcher.enqueue(value);
      }
      case "authorize": {
        let envelope: unknown;
        if (options.grant) {
          try {
            envelope = JSON.parse(readFileSync(options.grant, "utf8"));
          } catch {
            return fail("usage", `${options.grant} is not a readable JSON authorization`);
          }
        }
        if (options.delivery && !(d.DELIVERY_MODES as readonly string[]).includes(options.delivery))
          fail("usage", `--delivery is one of ${d.DELIVERY_MODES.join(", ")}`);
        return dispatcher.authorize({
          ...(options.job ? { jobId: options.job } : {}),
          ...(options.repository ? { repository: options.repository } : {}),
          ...(options.issue !== undefined ? { issue: options.issue } : {}),
          ...(options.pr !== undefined ? { pullRequest: options.pr } : {}),
          ...(options.expectDigest ? { expectDigest: options.expectDigest } : {}),
          ...(options.expectHead ? { expectHead: options.expectHead } : {}),
          ...(envelope !== undefined ? { envelope } : {}),
          ...(options.client ? { agents: options.client.split(",").filter(Boolean) } : {}),
          ...(options.delivery
            ? { delivery: options.delivery as DispatchModule.DeliveryMode }
            : {}),
          ...(options.hours !== undefined ? { hours: options.hours } : {}),
          ...(options.launches !== undefined ? { maxLaunches: options.launches } : {}),
          ...(options.replace ? { replace: true } : {}),
          ...(followUpOf(options) ? { followUp: followUpOf(options) } : {}),
          ...(options.defer ? { deferrals: options.defer.split(",").filter(Boolean) } : {}),
          ...(profileOf(options) ? { profile: profileOf(options) } : {}),
        });
      }
      case "options":
      case "estimate":
      case "handoff":
      case "takeover":
      case "return": {
        if (typeof (dispatcher as { handoff?: unknown }).handoff !== "function")
          return fail("usage", `this @comforge/dispatch has no ${options.action}: 0.9.0 or later`);
        const act = async (): Promise<Record<string, unknown>> => {
          if (options.action === "options")
            return dispatcher.launchOptions(options.client ? { agent: options.client } : {});
          if (options.action === "estimate")
            return dispatcher.estimate({
              jobId: needJob(),
              ...(options.client ? { agent: options.client } : {}),
              ...(profileOf(options) ? { profile: profileOf(options) } : {}),
            });
          if (options.action === "handoff") {
            const client = options.client ?? "generic";
            if (!(d.HANDOFF_CLIENTS as readonly string[]).includes(client))
              fail("usage", `--client is ${d.HANDOFF_CLIENTS.join(", ")}`);
            return dispatcher.handoff({
              jobId: needJob(),
              client: client as DispatchModule.HandoffClient,
            });
          }
          const input = {
            jobId: needJob(),
            ...(options.expectHead ? { expectHead: options.expectHead } : {}),
            execute: options.execute === true,
          };
          return options.action === "takeover"
            ? dispatcher.takeover(input)
            : dispatcher.giveBack(input);
        };
        return { action: options.action, ...(await act()) };
      }
      case "mcp":
      case "mcp-probe": {
        // 0.28.0 (issue #206 R4 §1): the MCP servers this account's clients hold, and the
        // owner's own handshake with one. Discovery reads files only; nothing is launched
        // without `mcp-probe`, which starts the one server named and stops it.
        const d = dispatcher as unknown as {
          mcpServers?: (o: { repository: string }) => Promise<Record<string, unknown>>;
          mcpProbe?: (o: {
            repository: string;
            server: string;
            from?: { client: string; scope: string };
            timeoutSeconds?: number;
          }) => Promise<Record<string, unknown>>;
        };
        if (typeof d.mcpServers !== "function" || typeof d.mcpProbe !== "function")
          return fail("usage", "this @comforge/dispatch has no MCP discovery: 0.8.0 or later");
        if (!options.repository)
          return fail("usage", `dispatch ${options.action} needs --repository`);
        if (options.action === "mcp")
          return { action: "mcp", ...(await d.mcpServers({ repository: options.repository })) };
        if (!options.server) return fail("usage", "dispatch mcp-probe needs --server ALIAS");
        if ((options.client === undefined) !== (options.scope === undefined))
          return fail(
            "usage",
            "a discovered server is named by --client and --scope together; neither names a policy server",
          );
        if (
          options.client !== undefined &&
          !["claude-code", "codex", "opencode"].includes(options.client)
        )
          return fail("usage", "--client claude-code|codex|opencode");
        if (options.scope !== undefined && !["user", "local", "project"].includes(options.scope))
          return fail("usage", "--scope user|local|project");
        return {
          action: "mcp-probe",
          ...(await d.mcpProbe({
            repository: options.repository,
            server: options.server,
            ...(options.client && options.scope
              ? { from: { client: options.client, scope: options.scope } }
              : {}),
            ...(options.timeout !== undefined ? { timeoutSeconds: options.timeout } : {}),
          })),
        };
      }
      case "reconcile": {
        if (
          typeof (dispatcher as { reconcileDelivered?: unknown }).reconcileDelivered !== "function"
        )
          return fail(
            "usage",
            "this @comforge/dispatch cannot reconcile a delivery: 0.8.0 or later",
          );
        if (options.pr === undefined || !options.expectHead)
          return fail(
            "usage",
            "dispatch reconcile JOB --pr N --expect-head SHA: the pull request and the head it delivered",
          );
        return {
          action: "reconcile",
          ...(await (
            dispatcher as unknown as {
              reconcileDelivered(
                id: string,
                o: {
                  pullRequest: number;
                  expectHead: string;
                  execute: boolean;
                  confirm: boolean;
                },
              ): Promise<Record<string, unknown>>;
            }
          ).reconcileDelivered(needJob(), {
            pullRequest: options.pr,
            expectHead: options.expectHead,
            execute: options.execute === true,
            confirm: options.confirm === true,
          })),
        };
      }
      case "capabilities": {
        if (typeof (dispatcher as { capabilities?: unknown }).capabilities !== "function")
          return fail("usage", "this @comforge/dispatch has no capabilities: 0.8.0 or later");
        return {
          action: "capabilities",
          ...(await (
            dispatcher as unknown as {
              capabilities(o: { repository?: string }): Promise<Record<string, unknown>>;
            }
          ).capabilities(options.repository ? { repository: options.repository } : {})),
        };
      }
      case "prepare": {
        // 0.28.0 (issue #206 R2): what a remote signer signs, derived here and recorded nowhere.
        if (typeof (dispatcher as { prepare?: unknown }).prepare !== "function")
          return fail("usage", "this @comforge/dispatch cannot prepare a grant: 0.8.0 or later");
        if (options.delivery && !(d.DELIVERY_MODES as readonly string[]).includes(options.delivery))
          fail("usage", `--delivery is one of ${d.DELIVERY_MODES.join(", ")}`);
        const prepared = await (
          dispatcher as unknown as {
            prepare(i: Record<string, unknown>): Promise<Record<string, unknown>>;
          }
        ).prepare({
          jobId: needJob(),
          ...(options.client ? { agents: options.client.split(",").filter(Boolean) } : {}),
          ...(options.delivery ? { delivery: options.delivery } : {}),
          ...(options.hours !== undefined ? { hours: options.hours } : {}),
          ...(options.launches !== undefined ? { maxLaunches: options.launches } : {}),
          ...(followUpOf(options) ? { followUp: followUpOf(options) } : {}),
          ...(options.defer ? { deferrals: options.defer.split(",").filter(Boolean) } : {}),
          ...(profileOf(options) ? { profile: profileOf(options) } : {}),
        });
        // The configuration revision the grant was prepared from: a signer can tell it is current.
        return { action: "prepare", ...prepared, configRevision };
      }
      case "follow-up": {
        if (options.stop === options.resume)
          return fail("usage", "dispatch follow-up JOB takes --stop or --resume");
        return dispatcher.followUp({ jobId: needJob(), action: options.stop ? "stop" : "resume" });
      }
      case "adapter":
        return adapters(d, file, config, options);
      case "run": {
        if (!options.once) fail("usage", "dispatch run takes --once (the loop is dispatch watch)");
        return dispatcher.runOnce({
          execute: options.execute === true,
          ...(options.scan ? { scan: true } : {}),
        });
      }
      case "watch": {
        if (!options.execute)
          fail("usage", "dispatch watch runs jobs: pass --execute (dispatch run --once plans one)");
        const drain = new AbortController();
        const abort = new AbortController();
        // First signal: drain (no new job; running ones finish). Second: cancel running ones too.
        const onSignal = () => (drain.signal.aborted ? abort.abort() : drain.abort());
        // Attended: the terminal that consented going away is a drain, like the first SIGINT.
        const onHangup = () => drain.abort();
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
        if (options.attended) process.on("SIGHUP", onHangup);
        try {
          await dispatcher.retain();
          // Issue #206 R1: the saved configuration, when it changed since this watch read it.
          let pending: string | null = null;
          return await dispatcher.watch({
            drain: drain.signal,
            abort: abort.signal,
            reload: async () => {
              const bytes = bytesOf();
              if (!bytes) return null;
              const revision = createHash("sha256").update(bytes).digest("hex");
              if (revision === writer.configRevision || revision === pending) return null;
              const next = d.loadDispatchConfig(file, { uid: uid() });
              pending = revision;
              return next;
            },
            onReload: (r) => {
              if (r.applied) {
                writer.configRevision = pending;
                delete writer.restartRequired;
              } else writer.restartRequired = r.restart;
            },
            ...(options.maxCycles !== undefined ? { maxCycles: options.maxCycles } : {}),
            ...(options.attended
              ? {
                  attended: {
                    interactive:
                      rt.interactive?.() ??
                      (process.stdin.isTTY === true && process.stdout.isTTY === true),
                  },
                }
              : {}),
          });
        } finally {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          process.off("SIGHUP", onHangup);
          // Issue #206: a watch that ends says so, so its last heartbeat is never taken for a
          // runtime still listening. Only its own record, never another writer's.
          const last = readHeartbeatRecord(heartbeatFile);
          if (last && last.instance === writer.instance)
            try {
              d.writeAtomic(
                stateDir,
                "heartbeat.json",
                `${JSON.stringify({ ...last, stoppedAt: new Date(rt.now()).toISOString() })}\n`,
              );
            } catch {}
        }
      }
    }
  };
  try {
    const result = await run();
    // A doctor that found a failed check does not exit 0: a start script can gate on it.
    if (options.action === "doctor" && result.ok === false)
      return { result: { action: options.action, ...result }, exit: EXIT.refused };
    return { result: { action: options.action, ...result } };
  } catch (error) {
    if (error instanceof d.DispatchError)
      throw new CliError(CODE_MAP[error.code] ?? "policy-denied", error.message, error.detail);
    if (error instanceof d.LifecycleError) {
      // The lifecycle's own code and exit class pass through; anything else is classed by kind.
      const code: ErrorCode = Object.hasOwn(ERROR_CODES, error.code)
        ? (error.code as ErrorCode)
        : error.kind === "refused"
          ? "policy-denied"
          : error.kind === "incomplete"
            ? "incomplete"
            : "io";
      throw new CliError(code, error.message, error.detail);
    }
    if (error instanceof d.StoreConflict)
      throw new CliError("conflict", error.message, { reason: error.reason });
    throw error;
  }
}

/**
 * `dispatch adapter`: the clients this dispatcher can launch, and the registration of a declared
 * one. A definition is data, validated as a contract and copied into the dispatcher's own local
 * configuration; nothing is loaded or run from it. A file inside an allowlisted repository's
 * checkout, or one another user could have written, is refused: a repository never supplies the
 * program that runs it. Registering allows nothing: `agents.allowed` and the client's executable
 * are the owner's own edits.
 */
async function adapters(
  d: typeof DispatchModule,
  file: string,
  config: DispatchModule.DispatchConfig,
  options: DispatchOptions,
): Promise<Record<string, unknown>> {
  const id = options.job;
  const listed = () => {
    const registry = d.agentRegistryFor(config);
    return registry.ids().map((agent) => {
      const a = registry.get(agent) as DispatchModule.AgentAdapter;
      return {
        id: agent,
        title: a.title,
        kind: (d.BUILT_IN_AGENT_IDS as readonly string[]).includes(agent) ? "built-in" : "declared",
        command: a.command,
        minVersion: a.minVersion,
        allowed: config.agents.allowed.includes(agent),
        hooks: a.capabilities.hooks,
        auth: a.capabilities.auth,
      };
    });
  };
  if (!options.register && !options.remove) {
    if (id) fail("usage", "dispatch adapter ID takes --register FILE or --remove");
    return { adapters: listed() };
  }
  if (options.register && options.remove) fail("usage", "--register or --remove, not both");
  if (!id || !/^[a-z][a-z0-9-]{0,39}$/.test(id))
    return fail("usage", "dispatch adapter needs an id: lowercase letters, digits and dashes");
  if ((d.BUILT_IN_AGENT_IDS as readonly string[]).includes(id))
    fail("policy-denied", `${id} is a built-in client and cannot be replaced`, { id });
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    agents?: { adapters?: Record<string, unknown>; allowed?: string[] };
  };
  const agents = { ...(raw.agents ?? {}) };
  const declared = { ...(agents.adapters ?? {}) };
  let summary: Record<string, unknown> = {};
  if (options.remove) {
    if (!Object.hasOwn(declared, id)) fail("not-found", `no declared adapter ${id}`, { id });
    if (config.agents.allowed.includes(id))
      fail("conflict", `${id} is in agents.allowed: remove it there first`, { id });
    delete declared[id];
  } else {
    const source = options.register as string;
    let real: string;
    try {
      const stat = lstatSync(source);
      const me = uid();
      if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("not a regular file");
      if ((me !== undefined && stat.uid !== me) || (stat.mode & 0o022) !== 0)
        return fail(
          "policy-denied",
          "the definition file is owned by another user or writable by group or others",
          { file: source },
        );
      real = realpathSync(source);
    } catch (error) {
      if (error instanceof CliError) throw error;
      return fail("usage", `${source} is not a readable regular file`);
    }
    // Any Git work tree, not only the allowlisted primaries: governed checkouts, where agents
    // write, are work trees too.
    for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
      let inTree = false;
      try {
        lstatSync(path.join(dir, ".git"));
        inTree = true;
      } catch {
        inTree = false;
      }
      if (inTree)
        fail(
          "policy-denied",
          "the definition file lies inside a Git work tree: a repository never supplies an adapter. Keep it beside the dispatch configuration",
          { file: source },
        );
      if (dir === path.dirname(dir)) break;
    }
    for (const entry of Object.values(config.repositories)) {
      let root = entry.checkout;
      try {
        root = realpathSync(entry.checkout);
      } catch {
        // Compared as written.
      }
      const rel = path.relative(root, real);
      if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
        fail(
          "policy-denied",
          "the definition file lies inside a repository checkout: a repository never supplies an adapter",
          { file: source, repository: entry.repository },
        );
    }
    let definition: DispatchModule.AdapterDefinition;
    try {
      // Read from a descriptor of the very file that was checked, never by path again.
      const fd = openSync(real, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      let text: string;
      try {
        const opened = fstatSync(fd);
        const checked = lstatSync(source);
        if (!opened.isFile() || opened.ino !== checked.ino || opened.size > 65_536)
          return fail("policy-denied", "the definition file changed while it was read", {
            file: source,
          });
        text = readFileSync(fd, "utf8");
      } finally {
        closeSync(fd);
      }
      definition = d.parseAdapterDefinition(JSON.parse(text));
    } catch (error) {
      if (error instanceof CliError) throw error;
      if (error instanceof d.AdapterDefinitionError)
        return fail("config-invalid", error.message, { issues: error.issues });
      return fail("usage", `${source} could not be read as JSON`);
    }
    if (Object.hasOwn(declared, id) && config.agents.allowed.includes(id))
      fail(
        "conflict",
        `${id} is declared and in agents.allowed: a live agent's launch is not replaced in one step. Remove it from agents.allowed first`,
        { id },
      );
    declared[id] = definition;
    summary = {
      title: definition.title,
      command: definition.command,
      minVersion: definition.minVersion,
      prompt: definition.prompt,
      outcome: definition.outcome,
      hooks: definition.hooks,
      args: definition.args,
      replaces: Object.hasOwn(agents.adapters ?? {}, id),
    };
  }
  const next = { ...raw, agents: { ...agents, adapters: declared } };
  // The whole configuration must still be valid with the change, before anything is written.
  try {
    d.parseDispatchConfig(next);
  } catch (error) {
    if (error instanceof d.ConfigError) return fail("config-invalid", error.message, error.detail);
    throw error;
  }
  const change = options.remove ? "remove" : "register";
  const steps = options.remove
    ? [`agents.clients.${id}: remove it too, if you no longer need it`]
    : [
        `agents.clients.${id}: { "executable": "/absolute/path", "acceptUnverifiedAuth": true }`,
        `agents.allowed: add "${id}"`,
        "comforge dispatch doctor",
      ];
  if (!options.execute) return { id, executed: false, change, ...summary, steps };
  // Written beside the configuration and renamed over it: never a partly written file.
  const temp = `${file}.${process.pid}.tmp`;
  let fd: number;
  try {
    fd = openSync(temp, "wx", 0o600);
  } catch {
    return fail(
      "conflict",
      `${temp} exists: another registration is running, or one was cut short (remove the file)`,
    );
  }
  try {
    writeSync(fd, `${JSON.stringify(next, null, 2)}\n`);
    fsyncSync(fd);
    closeSync(fd);
    renameSync(temp, file);
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Already closed.
    }
    rmSync(temp, { force: true });
    throw error;
  }
  return { id, executed: true, change, ...summary, steps };
}

/** The queue, a job, and each action's answer as people read them (`--json` keeps everything). */
export function renderDispatch(result: Record<string, unknown>): string {
  const action = result.action;
  const lines: string[] = [];
  const rows = (items: unknown) =>
    Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
  if (action === "readiness") {
    for (const r of rows(result.readiness)) {
      const summary = r.summary as { ready: number; blocked: number; unknown: number } | null;
      lines.push(
        `${r.repository} · ${r.agent}: ${r.declared === "trusted-base" && summary ? `${summary.ready} ready, ${summary.blocked} blocked, ${summary.unknown} unknown` : `checks not readable (${r.problem})`}`,
      );
      for (const c of rows(r.checks)) {
        lines.push(
          `  ${String(c.status).toUpperCase().padEnd(9)} ${c.name}${c.required ? "" : " (optional)"}`,
        );
        for (const f of rows(c.findings))
          lines.push(`    ${f.phase}: ${f.reason} ${f.subject} — ${f.remedy}`);
      }
    }
    lines.push("Ready means nothing known stands in the way now: not that a check passes.");
    return lines.join("\n");
  }
  if (action === "policy") {
    for (const p of rows(result.policies)) {
      const c = p.commands as { allowed: string[]; enforcement: string };
      const m = p.mcp as { servers: { id: string }[]; enforcement: string };
      const refusals = rows(p.refusals).map((r) => r.capability);
      lines.push(
        `${p.repository} · ${p.agent}: ${p.mode} (${p.source})${refusals.length > 0 ? ` — refused: cannot enforce ${refusals.join(", ")}` : ""}`,
        `  commands ${c.enforcement}: ${c.allowed.length > 0 ? c.allowed.join(", ") : "(the client's own)"}`,
        `  MCP ${m.enforcement}: ${m.servers.length > 0 ? m.servers.map((x) => x.id).join(", ") : "none"}; user settings ${p.userSettings}`,
        `  digest ${String(p.digest).slice(0, 16)}`,
      );
      // 0.25.0 (issue #178): the named secrets this client would be given, never their values.
      const sec = p.secrets as
        | {
            names: string[];
            verify?: string[];
            source: string | null;
            scope: string | null;
            client: string;
            conflicts: string[];
          }
        | undefined;
      if (sec && sec.names.length > 0)
        lines.push(
          `  secrets ${sec.names.join(", ")} from ${sec.source}${sec.verify && sec.verify.length > 0 ? ` (verification too: ${sec.verify.join(", ")})` : ""}: ${sec.client}${sec.conflicts.length > 0 ? ` (${sec.conflicts.join(", ")} would change ${p.agent}'s own sign-in)` : ""}; scope ${String(sec.scope).slice(0, 16)}`,
          "  the agent and every command it runs can read these values",
        );
    }
    return lines.join("\n");
  }
  if (action === "status") {
    const limits = result.limits as { globalConcurrent?: number } | undefined;
    const counts = Object.entries((result.counts as Record<string, number>) ?? {})
      .map(([k, v]) => `${v} ${k}`)
      .join(", ");
    lines.push(
      "comforge dispatch",
      `  dispatcher: ${result.enabled ? "enabled" : "disabled"} · paused: ${result.paused ? "yes" : "no"} · active ${result.active} / ${limits?.globalConcurrent ?? "?"}${counts ? ` · ${counts}` : ""}`,
    );
    for (const src of rows(result.sources)) {
      const last = Object.entries((src.lastScan as Record<string, string | null>) ?? {})
        .map(([k, v]) => `${k} ${v ?? "never"}`)
        .join(", ");
      lines.push(`  source: ${src.kind} every ${src.pollIntervalSeconds} s · last scan: ${last}`);
    }
    const jobs = rows(result.jobs);
    for (const c of rows(result.cooldowns))
      lines.push(
        `  cooldown: ${c.agent} rests until ${c.until}${c.reason ? ` (${c.reason})` : ""}`,
      );
    if (typeof result.needsOwner === "number" && result.needsOwner > 0)
      lines.push(
        `  needs you: ${result.needsOwner} job(s) wait for retry, recover or a new authorization`,
      );
    if (jobs.length === 0) lines.push("  no jobs");
    for (const j of jobs) {
      const where =
        j.kind === "revision"
          ? `PR ${j.pullRequest} · reviewed head ${String(j.reviewedHead ?? "").slice(0, 7)}`
          : `issue ${j.issue}`;
      const auth = j.authorization as { source: string; expiresAt: string } | null;
      const detail =
        j.state === "awaiting_authorization"
          ? "authorization missing"
          : j.state === "ready" && auth
            ? `${auth.source} authorization until ${auth.expiresAt}`
            : `${j.agent ?? "no agent yet"} · attempt ${j.attempts}`;
      lines.push(
        `  ${String(j.ticket).padEnd(22)} ${String(j.state).toUpperCase().padEnd(24)} ${j.repository} / ${where} · ${detail}${j.reason ? ` · ${j.reason}` : ""}`,
        `    ${j.jobId}`,
      );
      const rec = recoveryLine(j as SummaryLike, recoveryOn(result));
      if (rec) lines.push(`    ${rec}`);
      if (j.checks) lines.push(`    checks of the delivered head: ${j.checks}`);
    }
    lines.push(
      "  actions: inspect JOB · authorize JOB · pause · cancel JOB · recover JOB · retry JOB",
    );
    return `${lines.join("\n")}\n`;
  }
  if (action === "inspect") {
    const j = result.job as Record<string, unknown> & {
      candidate: Record<string, unknown> & { revision?: Record<string, unknown> };
      authorization: {
        authorization: Record<string, unknown>;
        source: Record<string, unknown>;
        launchesUsed: number;
      } | null;
      attempts: Record<string, unknown>[];
      lease: { expiresAt: string } | null;
      delivery: { result: string } | null;
    };
    const c = j.candidate;
    const a = j.authorization;
    const last = j.attempts.at(-1);
    const where = c.kind === "revision" ? `PR ${c.revision?.pullRequest}` : `issue ${c.issue}`;
    const at = Date.parse(String(result.at ?? ""));
    const elapsed =
      last && !last.endedAt && Number.isFinite(at)
        ? ` · running ${Math.round((at - Date.parse(String(last.startedAt))) / 60000)} min`
        : "";
    lines.push(
      `comforge dispatch · ${c.ticket} · ${String(j.state).toUpperCase()}${j.reason ? ` (${j.reason})` : ""}`,
      `  job: ${j.operationId}`,
      `  work: ${c.repository} / ${where} · ${c.kind}`,
      c.kind === "revision"
        ? `  reviewed head: ${c.revision?.reviewedHead} · review digest ${c.revision?.reviewDigest}`
        : `  specification digest: ${c.specDigest}`,
      `  authorization: ${a ? `${a.source.kind} · ${a.authorization.delivery} delivery · launches ${a.launchesUsed}/${a.authorization.maxLaunches} · expires ${a.authorization.expiresAt}` : "none"}`,
      `  agent: ${j.agent ?? "-"}${last ? ` · attempt ${last.n} (${last.phase})${elapsed} · exit ${JSON.stringify(last.exit)}` : ""}${j.lease ? ` · lease until ${j.lease.expiresAt}` : ""}`,
      `  lifecycle: ${j.initiative ?? "-"} · head ${j.head ? String(j.head).slice(0, 12) : "-"} · PR ${j.pullRequest ?? "-"}${j.checkpoint ? ` · checkpoint ${j.checkpoint}` : ""}`,
    );
    const rec = recoveryLine(j as SummaryLike, true);
    if (rec) lines.push(`  ${rec}`);
    const remote = (j.recovery as { remote?: Record<string, unknown> | null } | null)?.remote;
    if (remote)
      lines.push(
        `  remote as last read: ${remote.relation} · branch ${remote.head ? String(remote.head).slice(0, 12) : "-"} · PR ${remote.pullRequest ?? "-"}`,
      );
    const ci = j.ci as { state: string; failing: number; total: number; checkedAt: string } | null;
    if (ci)
      lines.push(
        `  checks of the delivered head: ${ci.state} (${ci.failing} failing of ${ci.total}, read ${ci.checkedAt})`,
      );
    lines.push(`  next: ${nextStep(j)}`);
    return `${lines.join("\n")}\n`;
  }
  if (action === "adapter" && Array.isArray(result.adapters)) {
    lines.push("comforge dispatch adapter");
    for (const a of rows(result.adapters))
      lines.push(
        `  ${String(a.id).padEnd(16)} ${String(a.kind).padEnd(9)} ${a.allowed ? "allowed" : "not allowed"} · ${a.title} · ${a.command} >= ${a.minVersion} · hooks ${a.hooks} · sign-in ${a.auth}`,
      );
    lines.push("  register: comforge dispatch adapter ID --register FILE (plan), then --execute");
    return `${lines.join("\n")}\n`;
  }
  if (action === "adapter") {
    const id = String(result.id);
    const steps = Array.isArray(result.steps) ? (result.steps as string[]) : [];
    if (result.change === "remove")
      lines.push(
        result.executed
          ? `comforge dispatch adapter: ${id} removed from the dispatch configuration`
          : `comforge dispatch adapter: ${id} would be removed; nothing written. Rerun with --execute`,
      );
    else {
      lines.push(
        result.executed
          ? `comforge dispatch adapter: ${id} written to the dispatch configuration${result.replaces ? " (REPLACED the earlier definition)" : ""}`
          : `comforge dispatch adapter: ${id} is valid${result.replaces ? " and would REPLACE the definition registered now" : ""}; nothing written. Rerun with --execute`,
        `  ${result.title} · ${result.command} >= ${result.minVersion} · prompt on ${result.prompt} · outcome from ${result.outcome} · hooks ${result.hooks}`,
        `  launch: ${result.command} ${(result.args as string[]).join(" ")}`,
        `  ${id} is declared only: not allowed, no executable. Your own edits make it usable:`,
        ...steps.map((s, i) => `    ${i + 1}. ${s}`),
      );
    }
    return `${lines.join("\n")}\n`;
  }
  if (action === "doctor") {
    lines.push(`comforge dispatch doctor: ${result.ok ? "ok" : "problems found"}`);
    for (const c of rows(result.checks))
      lines.push(`  ${String(c.status).padEnd(5)} ${String(c.id).padEnd(24)} ${c.detail}`);
    if (result.next) lines.push(`  next: ${result.next}`);
    return `${lines.join("\n")}\n`;
  }
  if (action === "scan") {
    const items = rows(result.items);
    lines.push(`comforge dispatch scan: ${items.length} item(s)`);
    for (const i of items) {
      const c = (i.candidate as Record<string, unknown> | undefined) ?? {};
      const what = c.ticket
        ? `${c.ticket} ${c.kind === "revision" ? `PR ${c.pullRequest}` : `issue ${c.issue}`}`
        : JSON.stringify(i.ref ?? {});
      lines.push(
        `  ${String(i.action).padEnd(18)} ${i.repository} · ${what}${i.state ? ` · ${i.state}` : ""}${i.reason ? ` · ${i.reason}` : ""}${i.jobId ? ` · ${i.jobId}` : ""}`,
      );
      if (c.reviewedHead) lines.push(`    reviewed head ${c.reviewedHead}`);
      else if (c.specDigest) lines.push(`    digest ${c.specDigest}`);
    }
    // 0.3.0: signed authorizations and commands read from issue comments on this poll.
    for (const c of rows(result.controls))
      lines.push(
        `  ${`${c.type}${c.action ? ` ${c.action}` : ""}`.padEnd(18)} ${c.repository} · ${c.outcome}${c.reason ? ` (${c.reason})` : ""} · ${c.jobId}${c.id ? ` · ${c.id}` : ""}`,
      );
    return `${lines.join("\n")}\n`;
  }
  if (action === "run") {
    const j = result.job as Record<string, unknown> | null;
    lines.push(
      `comforge dispatch run: ${result.ran ? "ran" : `nothing run (${result.reason})`}`,
      ...(j ? [`  ${j.ticket} · ${j.state}${j.reason ? ` (${j.reason})` : ""} · ${j.jobId}`] : []),
      ...(result.reason === "planned" ? ["  next: dispatch run --once --execute"] : []),
    );
    return `${lines.join("\n")}\n`;
  }
  lines.push(`comforge dispatch ${String(action)}`);
  for (const [key, value] of Object.entries(result))
    if (key === "secrets" && Array.isArray(value))
      // Issue #178: the secret names an authorization lets the agent have.
      lines.push(`  secrets: ${value.length > 0 ? value.join(", ") : "none"}`);
    else if (key !== "action" && value !== undefined)
      lines.push(
        `  ${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`,
      );
  return `${lines.join("\n")}\n`;
}

interface RecoverySummary {
  class: string;
  action: string;
  automatic: number;
  nextRetryAt: string | null;
  stopped: string | null;
  agent?: string | null;
}

interface SummaryLike {
  state?: unknown;
  notBefore?: unknown;
  recovery?: RecoverySummary | null;
}

const recoveryOn = (result: Record<string, unknown>): boolean =>
  (result.recovery as { enabled?: boolean } | undefined)?.enabled === true;

const AUTOMATIC: Readonly<Record<string, string>> = {
  launch: "starts an agent again in the same checkout",
  verify: "verifies the committed head",
  deliver: "resumes the delivery",
};

/** What the dispatcher will do with a job by itself, and when; null when that is nothing to say. */
function scheduled(j: SummaryLike): string | null {
  const r = j.recovery;
  if (j.state === "ready" && typeof j.notBefore === "string")
    return `waits for its agent's cooldown until ${j.notBefore}`;
  if (!r) return null;
  if (j.state === "ready" || !["blocked", "failed", "uncertain"].includes(String(j.state)))
    return r.action !== "none" ? `${AUTOMATIC[r.action] ?? r.action} next` : null;
  if (r.action !== "none" && r.nextRetryAt)
    return `${AUTOMATIC[r.action] ?? r.action} at ${r.nextRetryAt}`;
  if (r.nextRetryAt) return `reads the remote again at ${r.nextRetryAt}`;
  return null;
}

/** One line on what the dispatcher will or will not do by itself. */
function recoveryLine(j: SummaryLike, enabled: boolean): string | null {
  const r = j.recovery;
  const plan = scheduled(j);
  if (!r) return plan ? `recovery: ${plan}` : null;
  if (plan) return `recovery: ${r.class} · ${plan} (${r.automatic} automatic step(s) so far)`;
  if (!["blocked", "failed", "uncertain"].includes(String(j.state))) return null;
  if (!enabled && !r.stopped) return `recovery: ${r.class} · automatic recovery is off`;
  return `recovery: ${r.class} · nothing automatic${r.stopped ? `: stopped by ${r.stopped}` : ""}`;
}

function nextStep(
  j: Record<string, unknown> & {
    candidate: Record<string, unknown> & { revision?: Record<string, unknown> };
    delivery: { result: string } | null;
  },
): string {
  const id = String(j.operationId);
  // USE: while something automatic is scheduled, the owner's part is to wait, or to stop it.
  const plan = scheduled(j as SummaryLike);
  if (plan && j.state !== "awaiting_authorization")
    return `nothing: the dispatcher ${plan}. To stop it: comforge dispatch cancel ${id}`;
  const stopped = (j as SummaryLike).recovery?.stopped;
  if (stopped && (j.state === "blocked" || j.state === "failed"))
    return `automatic recovery ended (${stopped}). Read the reason; comforge dispatch retry ${id} --execute needs attempts left (limits.maxAttempts) and a live authorization with launches left`;
  switch (j.state) {
    case "awaiting_authorization":
      return j.candidate.kind === "revision"
        ? `read the review, then: comforge dispatch authorize ${id} --expect-head ${j.candidate.revision?.reviewedHead}`
        : `read issue #${j.candidate.issue}, then: comforge dispatch authorize ${id} --expect-digest ${j.candidate.specDigest}`;
    case "ready":
      return "comforge dispatch run --once --execute, or a running dispatch watch";
    case "blocked":
    case "failed":
      return `read the reason; comforge dispatch retry ${id} --execute once the cause is fixed`;
    case "uncertain":
      return `comforge dispatch recover ${id} (plan), then --execute; for a delivery, comforge recover ${j.initiative ?? "TICKET"} first`;
    case "completed":
      return j.delivery?.result === "complete"
        ? "people review the pull request; the dispatcher never merges"
        : `verified, not delivered: comforge deliver ${j.initiative ?? "TICKET"} --title … --result … (plan first)`;
    default:
      return "none";
  }
}
