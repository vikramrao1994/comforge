import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type AgentAdapter,
  type AgentRegistry,
  agentEnvironment,
  ExecutableRefusal,
  resolveExecutable,
  versionAtLeast,
} from "./agents/adapter.ts";
import {
  type AcceptedAuthorization,
  AuthorizationRefusal,
  bindAuthorization,
  type DeliveryMode,
  envelopesInComment,
  localAuthorization,
  verifyEnvelope,
} from "./authorization.ts";
import {
  type AgentEntry,
  AgentEntrySchema,
  agentFor,
  type DispatchConfig,
  type RepositoryEntry,
  repositoryEntry,
  SECRET_ENV,
} from "./config.ts";
import {
  ACTIVE_STATES,
  type Candidate,
  CandidateSchema,
  candidateKey,
  type EnqueueRequest,
  EnqueueSchema,
  HELD_STATES,
  type JobState,
  jobIdFor,
  type Reason,
  SCHEMAS,
  streamKey,
  TERMINAL_STATES,
} from "./model.ts";
import {
  type CandidateRef,
  type EventSink,
  githubPollSource,
  LifecycleError,
  type ProcessPort,
  type RepositoryPorts,
  type TriggerSource,
} from "./ports.ts";
import { agentPrompt } from "./prompt.ts";
import {
  type Attempt,
  type DispatchEvent,
  type DispatchStore,
  isoAt,
  type JobRecord,
  LeaseLost,
  StoreConflict,
  transition,
  withEvent,
} from "./store.ts";

/**
 * The dispatcher: discovery, authorization, the durable queue and the supervised run of one job
 * through the published lifecycle. It holds no credential and decides no permission the
 * lifecycle decides: `start`, `revise`, `verify` and `deliver` keep their own checks, and the
 * dispatcher only adds its own (an exact owner authorization, fencing, rechecks before the launch
 * and before the delivery).
 *
 * Never: merge, approve, deploy, publish a package, change repository settings, delete a remote
 * branch, retry an ambiguous launch or write by itself, or trust an agent's report of success.
 */

export const DISPATCH_ERROR_CODES = [
  "usage",
  "config-invalid",
  "not-found",
  "conflict",
  "stale",
  "policy-denied",
  "unauthorized",
  "authorization-required",
  "io",
] as const;
export type DispatchErrorCode = (typeof DISPATCH_ERROR_CODES)[number];

export class DispatchError extends Error {
  readonly code: DispatchErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: DispatchErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "DispatchError";
    this.code = code;
    this.detail = detail;
  }
}

const fail = (
  code: DispatchErrorCode,
  message: string,
  detail?: Record<string, unknown>,
): never => {
  throw new DispatchError(code, message, detail);
};

export interface DispatcherOptions {
  config: DispatchConfig;
  store: DispatchStore;
  agents: AgentRegistry;
  /** The tracker and lifecycle of one allowlisted repository. */
  repositories: (key: string, entry: RepositoryEntry) => RepositoryPorts;
  /** Defaults to polling the repository's tracker. */
  sources?: (key: string, entry: RepositoryEntry, ports: RepositoryPorts) => TriggerSource;
  processes: ProcessPort;
  clock: () => number;
  /** The dispatcher's own environment: the agent's is built from an allowlist of it. */
  env: Readonly<Record<string, string | undefined>>;
  sinks?: readonly EventSink[];
  random?: { uuid(): string; nonce(): string };
  /** Directory for per-attempt scratch files; default the OS temp directory. */
  scratchParent?: string;
}

export interface ScanItem {
  repository: string;
  ref?: CandidateRef;
  jobId?: string;
  state?: JobState;
  action: "queued" | "known" | "would-queue" | "skipped" | "bootstrap-preview" | "error";
  reason?: Reason | string;
  candidate?: Pick<Candidate, "kind" | "ticket" | "issue" | "specDigest"> & {
    pullRequest?: number;
    reviewedHead?: string;
  };
}

type Resolved =
  | { candidate: Candidate }
  | { skip: Reason; detail?: Record<string, string | number> };

const SUMMARY_TAIL = 1500;

/**
 * A digest of what makes Git run code in a checkout: each Git directory's config, worktree links
 * and hooks. Compared before and after the agent ran; a change stops the job before any further
 * Git command runs there (a hostile `core.fsmonitor` or hook would run as the dispatcher).
 */
export function gitFingerprint(dirs: readonly string[] | undefined): string {
  const h = createHash("sha256");
  for (const dir of dirs ?? []) {
    h.update(`dir\0${dir}\0`);
    for (const name of ["config", "config.worktree", "commondir", "gitdir"]) {
      try {
        h.update(`${name}\0`).update(readFileSync(path.join(dir, name)));
      } catch {
        h.update(`${name}\0-`);
      }
    }
    let hooks: string[] = [];
    try {
      hooks = readdirSync(path.join(dir, "hooks")).sort();
    } catch {
      hooks = [];
    }
    for (const hook of hooks) {
      h.update(`hook\0${hook}\0`);
      try {
        h.update(readFileSync(path.join(dir, "hooks", hook)));
      } catch {
        h.update("-");
      }
    }
  }
  return h.digest("hex");
}

export function createDispatcher(options: DispatcherOptions) {
  const { config, store, clock } = options;
  const random = options.random ?? {
    uuid: () => randomUUID(),
    nonce: () => randomBytes(16).toString("hex"),
  };
  const now = () => isoAt(clock());
  const portsCache = new Map<string, RepositoryPorts>();
  const portsFor = (key: string, entry: RepositoryEntry): RepositoryPorts => {
    let p = portsCache.get(key);
    if (!p) {
      p = options.repositories(key, entry);
      portsCache.set(key, p);
    }
    return p;
  };
  const entryOf = (repository: string) => {
    const found = repositoryEntry(config, repository);
    return (
      found ??
      fail("policy-denied", `${repository} is not in the dispatch allowlist`, { repository })
    );
  };

  async function publish(job: JobRecord, since: number): Promise<void> {
    const fresh = job.events.filter((e) => e.sequence > since);
    for (const sink of options.sinks ?? [])
      for (const e of fresh)
        try {
          await sink.publish(e);
        } catch {
          // A sink never stops dispatching; the event stays readable with `events`.
        }
  }

  /** Every write goes through here so sinks see each new event once. */
  async function write(
    jobId: string,
    mutate: (job: JobRecord) => JobRecord | null,
    opts?: { lease?: number },
  ): Promise<JobRecord> {
    let before = 0;
    const written = await store.update(
      jobId,
      (j) => {
        before = j.seq;
        return mutate(j);
      },
      opts,
    );
    if (written.seq > before) await publish(written, before);
    return written;
  }

  // --- resolution -----------------------------------------------------------------------

  /** Reads everything again on GitHub and returns the verified candidate, or why not. */
  async function resolve(
    entry: RepositoryEntry,
    ports: RepositoryPorts,
    ref: CandidateRef,
  ): Promise<Resolved> {
    if (ref.repositoryId !== entry.repositoryId) return { skip: "repository-mismatch" };
    const id = await ports.tracker.identity();
    if (
      id.repositoryId !== entry.repositoryId ||
      id.repository.toLowerCase() !== entry.repository.toLowerCase()
    )
      return { skip: "repository-mismatch" };
    if (ref.kind === "initial") {
      if (!ref.issue) return { skip: "not-an-initiative" };
      const spec = await ports.tracker.specification(ref.issue);
      if (spec.isPullRequest) return { skip: "not-an-initiative" };
      if (!spec.open) return { skip: "specification-closed", detail: { issue: ref.issue } };
      if (!spec.digestMatches || !spec.ticket || !spec.digest)
        return { skip: "specification-changed", detail: { issue: ref.issue } };
      const parsed = CandidateSchema.safeParse({
        schema: SCHEMAS.candidate,
        kind: "initial",
        repository: entry.repository,
        repositoryId: entry.repositoryId,
        ticket: spec.ticket,
        issue: ref.issue,
        specDigest: spec.digest,
        baseBranch: id.defaultBranch,
      });
      return parsed.success ? { candidate: parsed.data } : { skip: "not-an-initiative" };
    }
    if (!ref.pullRequest) return { skip: "not-an-initiative" };
    const pr = await ports.tracker.pullRequest(ref.pullRequest);
    if (!pr.open || pr.merged)
      return { skip: "pull-request-closed", detail: { pullRequest: pr.number } };
    if (!pr.sameRepository) return { skip: "fork", detail: { pullRequest: pr.number } };
    if (entry.baseBranches.length > 0 && !entry.baseBranches.includes(pr.baseBranch))
      return { skip: "base-not-allowed", detail: { pullRequest: pr.number } };
    if (!pr.initiative) return { skip: "not-an-initiative", detail: { pullRequest: pr.number } };
    const review = await ports.tracker.latestReview(pr.number);
    if (!review || !review.trusted)
      return { skip: "review-missing", detail: { pullRequest: pr.number } };
    if (review.stale || review.reviewedHead !== pr.headSha)
      return { skip: "head-moved", detail: { pullRequest: pr.number } };
    if (review.verdict !== "revision_recommended")
      return { skip: "review-not-actionable", detail: { pullRequest: pr.number } };
    const spec = await ports.tracker.specification(pr.initiative.issue);
    if (!spec.open || !spec.digestMatches || spec.digest !== pr.initiative.digest)
      return { skip: "specification-changed", detail: { issue: pr.initiative.issue } };
    const parsed = CandidateSchema.safeParse({
      schema: SCHEMAS.candidate,
      kind: "revision",
      repository: entry.repository,
      repositoryId: entry.repositoryId,
      ticket: pr.initiative.ticket,
      issue: pr.initiative.issue,
      specDigest: pr.initiative.digest,
      baseBranch: pr.baseBranch,
      revision: {
        pullRequest: pr.number,
        reviewedHead: review.reviewedHead,
        reviewDigest: review.digest,
        reviewCommentId: review.commentId,
      },
    });
    return parsed.success ? { candidate: parsed.data } : { skip: "not-an-initiative" };
  }

  const refOf = (c: Candidate): CandidateRef =>
    c.kind === "initial"
      ? { repositoryId: c.repositoryId, kind: "initial", issue: c.issue }
      : {
          repositoryId: c.repositoryId,
          kind: "revision",
          ...(c.revision ? { pullRequest: c.revision.pullRequest } : {}),
        };

  // --- queueing -------------------------------------------------------------------------

  const MAX_JOBS_PER_STREAM = 10;

  /** Records a verified candidate (once), supersedes older work of its stream, seeks authorization. */
  async function ingest(candidate: Candidate, entry: RepositoryEntry, ports: RepositoryPorts) {
    const all = await store.list();
    const stream = all.filter((j) => j.stream === streamKey(candidate));
    const id = jobIdFor(candidate);
    if (!stream.some((j) => j.operationId === id) && stream.length >= MAX_JOBS_PER_STREAM)
      return { job: null, reason: "max-attempts" as Reason };
    let job: JobRecord;
    let created = false;
    try {
      ({ job, created } = await store.record(candidate, {
        priority: entry.priority,
        deadlineHours: config.limits.deadlineHours,
        maxQueue: config.limits.maxQueued,
      }));
    } catch (error) {
      if (error instanceof StoreConflict && error.reason === "queue-full")
        return { job: null, reason: "queue-full" as Reason };
      throw error;
    }
    if (created) await publish(job, 0);
    const supersedable: readonly JobState[] = [
      "discovered",
      "awaiting_authorization",
      "ready",
      "blocked",
      "failed",
    ];
    for (const other of stream)
      if (other.operationId !== id && supersedable.includes(other.state))
        await write(other.operationId, (j) =>
          supersedable.includes(j.state)
            ? { ...transition(j, "superseded", now(), "superseded", { by: id }), supersededBy: id }
            : null,
        );
    if (job.state === "discovered") {
      let accepted = false;
      if (config.authorization.signed && config.authorization.issueComments)
        accepted = await fromComments(job, ports);
      if (!accepted)
        job = await write(job.operationId, (j) =>
          j.state === "discovered"
            ? transition(j, "awaiting_authorization", now(), "authorization-missing")
            : null,
        );
      else job = (await store.get(job.operationId)) ?? job;
    }
    return { job, reason: null };
  }

  /** Unattended approval: a signed authorization posted on the specification issue. */
  async function fromComments(job: JobRecord, ports: RepositoryPorts): Promise<boolean> {
    const keys = await ports.tracker.trustedKeys();
    if (keys.length === 0) return false;
    const comments = await ports.tracker.comments(job.candidate.issue);
    for (const comment of comments.slice(-200))
      for (const raw of envelopesInComment(comment.body))
        try {
          await acceptSigned(job.operationId, raw, keys, "issue-comment");
          return true;
        } catch (error) {
          if (!(error instanceof AuthorizationRefusal) && !(error instanceof DispatchError))
            throw error;
        }
    return false;
  }

  async function acceptSigned(
    jobId: string,
    raw: unknown,
    keys: Awaited<ReturnType<RepositoryPorts["tracker"]["trustedKeys"]>>,
    via: "file" | "issue-comment",
  ): Promise<JobRecord> {
    const job = (await store.get(jobId)) ?? fail("not-found", `no job ${jobId}`);
    const verified = verifyEnvelope(raw, keys, new Date(clock()));
    const accepted: AcceptedAuthorization = {
      authorization: verified.authorization,
      source: {
        kind: "signed",
        keyId: verified.keyId,
        envelopeDigest: verified.envelopeDigest,
        via,
      },
      launchesUsed: 0,
    };
    bindAuthorization(accepted, job.candidate, {
      now: new Date(clock()),
      revoked: config.authorization.revoked,
    });
    for (const agent of verified.authorization.agents)
      if (!config.agents.allowed.includes(agent))
        throw new AuthorizationRefusal(
          "authorization-mismatch",
          `agent ${agent} is not allowed here`,
        );
    return attach(job, accepted);
  }

  async function attach(job: JobRecord, accepted: AcceptedAuthorization): Promise<JobRecord> {
    const open: readonly JobState[] = [
      "discovered",
      "awaiting_authorization",
      "ready",
      "blocked",
      "failed",
    ];
    if (!open.includes(job.state))
      fail("conflict", `${job.operationId} is ${job.state}: it takes no authorization now`, {
        state: job.state,
      });
    const a = accepted.authorization;
    if ((job.authorizationHistory ?? []).includes(a.authorizationId))
      throw new AuthorizationRefusal(
        "authorization-replayed",
        "this job already carried this authorization",
        { authorizationId: a.authorizationId },
      );
    if (
      !(await store.useNonce(a.nonce, {
        jobId: job.operationId,
        authorizationId: a.authorizationId,
      }))
    )
      throw new AuthorizationRefusal(
        "authorization-replayed",
        "this authorization was already used",
        {
          authorizationId: a.authorizationId,
        },
      );
    return write(job.operationId, (j) => {
      if (!open.includes(j.state)) return null;
      if ((j.authorizationHistory ?? []).includes(a.authorizationId)) return null;
      let next: JobRecord = withEvent(
        {
          ...j,
          authorization: accepted,
          authorizationHistory: [...(j.authorizationHistory ?? []), a.authorizationId].slice(-50),
          updatedAt: now(),
        },
        now(),
        {
          type: "authorized",
          detail: {
            authorizationId: a.authorizationId,
            source: accepted.source.kind,
            delivery: a.delivery,
            maxLaunches: a.maxLaunches,
            expiresAt: a.expiresAt,
          },
        },
      );
      if (j.state === "discovered" || j.state === "awaiting_authorization")
        next = transition(next, "ready", now());
      return next;
    });
  }

  // --- reconciliation -------------------------------------------------------------------

  /**
   * Makes the queue consistent with time: an active job whose lease expired is `uncertain` (or
   * back to `ready` when it was only claimed: nothing had happened yet); a queued job past its
   * deadline is blocked; a ready job whose authorization expired or was revoked waits again.
   */
  async function reconcile(): Promise<{ changed: number }> {
    let changed = 0;
    const t = clock();
    for (const job of await store.list()) {
      if (ACTIVE_STATES.includes(job.state) && job.lease && Date.parse(job.lease.expiresAt) <= t) {
        await write(job.operationId, (j) => {
          if (
            !ACTIVE_STATES.includes(j.state) ||
            !j.lease ||
            Date.parse(j.lease.expiresAt) > clock()
          )
            return null;
          // Nothing had happened yet in `claimed`: back to ready, or cancelled if the owner asked.
          if (j.state === "claimed")
            return j.cancelRequested
              ? transition(j, "cancelled", now(), "cancelled-by-owner")
              : transition(j, "ready", now(), "lease-lost");
          return transition(j, "uncertain", now(), "lease-lost", { was: j.state });
        });
        changed += 1;
        continue;
      }
      const queued: readonly JobState[] = ["discovered", "awaiting_authorization", "ready"];
      if (queued.includes(job.state) && job.deadline && Date.parse(job.deadline) <= t) {
        await write(job.operationId, (j) =>
          queued.includes(j.state) ? transition(j, "blocked", now(), "deadline-passed") : null,
        );
        changed += 1;
        continue;
      }
      if (job.state === "ready" && job.authorization) {
        try {
          bindAuthorization(job.authorization, job.candidate, {
            now: new Date(t),
            revoked: config.authorization.revoked,
          });
        } catch (error) {
          if (!(error instanceof AuthorizationRefusal)) throw error;
          await write(job.operationId, (j) =>
            j.state === "ready"
              ? transition(j, "awaiting_authorization", now(), error.reason)
              : null,
          );
          changed += 1;
        }
      }
    }
    return { changed };
  }

  // --- scanning -------------------------------------------------------------------------

  async function scan(opts: { record: boolean }): Promise<{ items: ScanItem[] }> {
    if (opts.record && !config.enabled)
      fail("policy-denied", "the dispatcher is disabled (enabled: false in its configuration)", {
        reason: "disabled",
      });
    const items: ScanItem[] = [];
    for (const source of config.sources)
      for (const key of source.repositories) {
        const entry = config.repositories[key];
        if (!entry) continue;
        const ports = portsFor(key, entry);
        try {
          const marker = await store.marker(`cursor-${key}`);
          const cursor = typeof marker?.cursor === "string" ? marker.cursor : null;
          const src =
            options.sources?.(key, entry, ports) ??
            githubPollSource(ports.tracker, { maxPages: config.limits.maxPages, clock });
          const { candidates, nextCursor } = await src.scan(cursor);
          const bootstrap = cursor === null && source.bootstrap === "preview";
          const seen = new Set<string>();
          for (const ref of candidates) {
            const refKey = `${ref.kind}:${ref.issue ?? ""}:${ref.pullRequest ?? ""}`;
            if (seen.has(refKey)) continue;
            seen.add(refKey);
            if (ref.kind === "revision" && !entry.revisions) continue;
            const r = await resolve(entry, ports, ref);
            if ("skip" in r) {
              items.push({ repository: entry.repository, ref, action: "skipped", reason: r.skip });
              continue;
            }
            const c = r.candidate;
            const summary = {
              kind: c.kind,
              ticket: c.ticket,
              issue: c.issue,
              // What an owner approves: the digest read, or the reviewed head.
              specDigest: c.specDigest,
              ...(c.revision
                ? { pullRequest: c.revision.pullRequest, reviewedHead: c.revision.reviewedHead }
                : {}),
            };
            const existing = await store.get(jobIdFor(c));
            if (existing) {
              items.push({
                repository: entry.repository,
                jobId: existing.operationId,
                state: existing.state,
                action: "known",
                candidate: summary,
              });
              continue;
            }
            if (!opts.record || bootstrap) {
              items.push({
                repository: entry.repository,
                jobId: jobIdFor(c),
                action: bootstrap && opts.record ? "bootstrap-preview" : "would-queue",
                candidate: summary,
              });
              continue;
            }
            const { job, reason } = await ingest(c, entry, ports);
            items.push(
              job
                ? {
                    repository: entry.repository,
                    jobId: job.operationId,
                    state: job.state,
                    action: "queued",
                    candidate: summary,
                  }
                : {
                    repository: entry.repository,
                    action: "skipped",
                    reason: reason ?? "queue-full",
                    candidate: summary,
                  },
            );
          }
          if (opts.record && nextCursor !== null)
            await store.setMarker(`cursor-${key}`, { cursor: nextCursor, at: now() });
        } catch (error) {
          if (error instanceof DispatchError) throw error;
          items.push({
            repository: entry.repository,
            action: "error",
            reason: error instanceof Error ? error.message.slice(0, 200) : "scan failed",
          });
        }
      }
    return { items };
  }

  /** `dispatch enqueue`: typed identifiers from an external trigger, verified like a scan. */
  async function enqueue(request: unknown) {
    if (!config.enabled)
      fail("policy-denied", "the dispatcher is disabled", { reason: "disabled" });
    const parsed = EnqueueSchema.safeParse(request);
    if (!parsed.success)
      fail("usage", "not a dispatch enqueue request", {
        issues: parsed.error.issues.slice(0, 5).map((i) => i.message),
      });
    const req = parsed.data as EnqueueRequest;
    const { key, entry } = entryOf(req.repository);
    const ports = portsFor(key, entry);
    const ref: CandidateRef = {
      repositoryId: entry.repositoryId,
      kind: req.kind,
      ...(req.issue ? { issue: req.issue } : {}),
      ...(req.pullRequest ? { pullRequest: req.pullRequest } : {}),
    };
    const r = await resolve(entry, ports, ref);
    if ("skip" in r)
      return fail("stale", `not eligible: ${r.skip}`, { reason: r.skip, ...r.detail });
    const { job, reason } = await ingest(r.candidate, entry, ports);
    if (!job) return fail("conflict", `not queued: ${reason}`, { reason });
    return { jobId: job.operationId, state: job.state };
  }

  // --- authorization --------------------------------------------------------------------

  async function authorize(input: {
    jobId?: string;
    repository?: string;
    issue?: number;
    pullRequest?: number;
    /** Local approval binds what the owner saw: the digest (initial) or reviewed head (revision). */
    expectDigest?: string;
    expectHead?: string;
    envelope?: unknown;
    agents?: string[];
    delivery?: DeliveryMode;
    hours?: number;
    maxLaunches?: number;
  }) {
    let job: JobRecord | null = null;
    let entry: RepositoryEntry;
    let ports: RepositoryPorts;
    if (input.jobId) {
      job = (await store.get(input.jobId)) ?? fail("not-found", `no job ${input.jobId}`);
      ({ entry } = entryOf(job.candidate.repository));
      ports = portsFor(entryOf(job.candidate.repository).key, entry);
    } else {
      if (!input.repository)
        return fail("usage", "name a job, or a repository with --issue or --pr");
      const found = entryOf(input.repository);
      entry = found.entry;
      ports = portsFor(found.key, entry);
      const ref: CandidateRef =
        input.pullRequest !== undefined
          ? { repositoryId: entry.repositoryId, kind: "revision", pullRequest: input.pullRequest }
          : { repositoryId: entry.repositoryId, kind: "initial", issue: input.issue as number };
      if (input.pullRequest === undefined && input.issue === undefined)
        fail("usage", "name --issue N or --pr N");
      const r = await resolve(entry, ports, ref);
      if ("skip" in r)
        return fail("stale", `not eligible: ${r.skip}`, { reason: r.skip, ...r.detail });
      const existing = await store.get(jobIdFor(r.candidate));
      if (existing) job = existing;
      else {
        const { job: created, reason } = await ingest(r.candidate, entry, ports);
        job = created ?? fail("conflict", `not queued: ${reason}`, { reason });
      }
    }
    try {
      if (input.envelope !== undefined) {
        if (!config.authorization.signed)
          fail("policy-denied", "signed authorizations are disabled in the dispatch configuration");
        const keys = await ports.tracker.trustedKeys();
        if (keys.length === 0)
          fail(
            "authorization-required",
            "the repository's committed configuration names no trusted key",
          );
        job = await acceptSigned(job.operationId, input.envelope, keys, "file");
      } else {
        if (!config.authorization.local)
          fail("policy-denied", "local authorization is disabled in the dispatch configuration");
        const c = job.candidate;
        if (c.kind === "initial" && input.expectDigest !== c.specDigest)
          fail("conflict", "--expect-digest does not name this job's specification digest", {
            expected: input.expectDigest ?? null,
            actual: c.specDigest,
          });
        if (c.kind === "revision" && input.expectHead !== c.revision?.reviewedHead)
          fail("conflict", "--expect-head does not name this job's reviewed head", {
            expected: input.expectHead ?? null,
            actual: c.revision?.reviewedHead ?? null,
          });
        const agents = input.agents?.length ? input.agents : [agentFor(config, entry)];
        for (const a of agents)
          if (!config.agents.allowed.includes(a))
            fail("policy-denied", `agent ${a} is not allowed here`);
        const authorization = localAuthorization(c, {
          authorizationId: random.uuid(),
          nonce: random.nonce(),
          agents,
          maxLaunches: Math.min(input.maxLaunches ?? config.limits.maxAttempts, 3),
          delivery: input.delivery ?? "draft",
          now: new Date(clock()),
          hours: input.hours ?? 24,
        });
        await store.index(job.operationId);
        job = await attach(job, {
          authorization,
          source: { kind: "local", approvedAt: now() },
          launchesUsed: 0,
        });
      }
    } catch (error) {
      if (error instanceof AuthorizationRefusal)
        fail("unauthorized", error.message, { reason: error.reason, ...error.detail });
      throw error;
    }
    return {
      jobId: job.operationId,
      state: job.state,
      authorizationId: job.authorization?.authorization.authorizationId ?? null,
      expiresAt: job.authorization?.authorization.expiresAt ?? null,
    };
  }

  // --- running --------------------------------------------------------------------------

  async function pickNext(): Promise<JobRecord | null> {
    return (await readyInOrder())[0] ?? null;
  }

  async function readyInOrder(): Promise<JobRecord[]> {
    const jobs = await store.list();
    const active = new Map<number, number>();
    for (const j of jobs)
      if (ACTIVE_STATES.includes(j.state))
        active.set(j.candidate.repositoryId, (active.get(j.candidate.repositoryId) ?? 0) + 1);
    const ready = jobs.filter((j) => j.state === "ready" && !j.cancelRequested);
    // Fairness: the repository with the fewest active jobs first, then priority, then age.
    ready.sort(
      (a, b) =>
        (active.get(a.candidate.repositoryId) ?? 0) - (active.get(b.candidate.repositoryId) ?? 0) ||
        b.priority - a.priority ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.operationId.localeCompare(b.operationId),
    );
    return ready;
  }

  /** Claims the next ready job under the limits, or says why none. */
  async function claimNext(): Promise<
    | { claimed: JobRecord; key: string; entry: RepositoryEntry }
    | { reason: "disabled" | "paused" | "empty" | "limits"; job: JobRecord | null }
  > {
    if (!config.enabled) return { reason: "disabled", job: null };
    if (await store.paused()) return { reason: "paused", job: null };
    await reconcile();
    const ready = await readyInOrder();
    if (ready.length === 0) return { reason: "empty", job: null };
    // One job held back (its repository at its limit, or a lost race) does not stall the rest.
    for (const next of ready) {
      const found = entryOf(next.candidate.repository);
      const claimed = await store.claim(next.operationId, {
        global: config.limits.globalConcurrent,
        repository: config.limits.perRepositoryConcurrent,
        leaseSeconds: config.limits.leaseSeconds,
      });
      if (!claimed) continue;
      await publish(claimed, claimed.seq - 1);
      return { claimed, key: found.key, entry: found.entry };
    }
    return { reason: "limits", job: ready[0] ?? null };
  }

  async function runOnce(opts: { execute: boolean; signal?: AbortSignal }) {
    if (!config.enabled) {
      if (opts.execute)
        fail("policy-denied", "the dispatcher is disabled (enabled: false)", {
          reason: "disabled",
        });
      return { ran: false, reason: "disabled" as const, job: null };
    }
    if (!opts.execute) {
      if (await store.paused()) return { ran: false, reason: "paused" as const, job: null };
      const next = await pickNext();
      return next
        ? { ran: false, reason: "planned" as const, job: summarize(next) }
        : { ran: false, reason: "empty" as const, job: null };
    }
    const c = await claimNext();
    if (!("claimed" in c))
      return { ran: false, reason: c.reason, job: c.job ? summarize(c.job) : null };
    const final = await runJob(c.claimed, c.key, c.entry, opts.signal);
    return { ran: true, reason: "ran" as const, job: summarize(final) };
  }

  async function preflight(
    agentId: string,
    forbiddenRoots: string[],
  ): Promise<
    | {
        ok: true;
        adapter: AgentAdapter;
        client: AgentEntry;
        executable: string;
        version: string | null;
      }
    | { ok: false; reason: Reason; detail: Record<string, string | number | null> }
  > {
    const adapter = options.agents.get(agentId);
    if (!adapter || !config.agents.allowed.includes(agentId))
      return { ok: false, reason: "agent-unavailable", detail: { agent: agentId } };
    const client = config.agents.clients[agentId] ?? AgentEntrySchema.parse({});
    let executable: string;
    try {
      executable = resolveExecutable(adapter, client, {
        pathVariable: options.env.PATH ?? "",
        forbiddenRoots,
      });
    } catch (error) {
      if (error instanceof ExecutableRefusal)
        return { ok: false, reason: "agent-unavailable", detail: { agent: agentId } };
      throw error;
    }
    const env = agentEnvironment(options.env, executable, client);
    const quick = (args: readonly string[]) =>
      options.processes.run({
        executable,
        args,
        cwd: tmpdir(),
        env,
        timeoutMs: 30_000,
        maxOutputBytes: 65_536,
      });
    const v = await quick(adapter.versionArgs);
    const version = v.code === 0 ? adapter.parseVersion(`${v.stdout}\n${v.stderr}`) : null;
    if (!versionAtLeast(version, adapter.minVersion))
      return {
        ok: false,
        reason: "agent-unsupported-version",
        detail: { agent: agentId, version, minVersion: adapter.minVersion },
      };
    if (adapter.capabilities.auth === "unverifiable" || !adapter.authArgs) {
      if (!client.acceptUnverifiedAuth)
        return { ok: false, reason: "agent-auth-unaccepted", detail: { agent: agentId } };
    } else {
      const a = await quick(adapter.authArgs);
      const judged = adapter.judgeAuth(
        { code: a.code, stdout: a.stdout, stderr: a.stderr },
        client.acceptedAuthMethods ?? adapter.defaultAuthMethods,
      );
      if (!judged.ok)
        return {
          ok: false,
          reason: judged.reason ?? "agent-auth-missing",
          detail: { agent: agentId, method: judged.method },
        };
    }
    return { ok: true, adapter, client, executable, version };
  }

  /** Rechecks the work on GitHub and its authorization; null when it may go on. */
  async function precheck(
    job: JobRecord,
    ports: RepositoryPorts,
    entry: RepositoryEntry,
    agent?: string,
    phase: "launch" | "delivery" = "launch",
  ): Promise<{ reason: Reason; detail?: Record<string, string | number> } | null> {
    let r: Resolved;
    try {
      r = await resolve(entry, ports, refOf(job.candidate));
    } catch {
      return { reason: "prepare-failed", detail: { step: "recheck" } };
    }
    if ("skip" in r) return { reason: r.skip, ...(r.detail ? { detail: r.detail } : {}) };
    if (candidateKey(r.candidate) !== job.key)
      return {
        reason: job.candidate.kind === "initial" ? "specification-changed" : "review-changed",
      };
    if (!job.authorization) return { reason: "authorization-missing" };
    try {
      bindAuthorization(job.authorization, job.candidate, {
        now: new Date(clock()),
        revoked: config.authorization.revoked,
        ...(agent ? { agent } : {}),
        launches: phase === "launch",
      });
    } catch (error) {
      if (error instanceof AuthorizationRefusal) return { reason: error.reason };
      throw error;
    }
    return null;
  }

  const SUPERSEDING: readonly Reason[] = ["specification-changed", "head-moved", "review-changed"];

  async function runJob(
    claimed: JobRecord,
    key: string,
    entry: RepositoryEntry,
    outer?: AbortSignal,
  ): Promise<JobRecord> {
    const id = claimed.operationId;
    const token = claimed.lease?.token as number;
    const ports = portsFor(key, entry);
    const abort = new AbortController();
    const onOuter = () => abort.abort();
    outer?.addEventListener("abort", onOuter, { once: true });
    let lost = false;
    let job = claimed;
    const guarded = async (mutate: (j: JobRecord) => JobRecord | null) => {
      try {
        job = await write(id, mutate, { lease: token });
        return job;
      } catch (error) {
        if (error instanceof LeaseLost) {
          lost = true;
          abort.abort();
        }
        throw error;
      }
    };
    const move = (
      to: JobState,
      reason: Reason | null = null,
      detail: Record<string, string | number | boolean | null> | null = null,
    ) => guarded((j) => transition(j, to, now(), reason, detail));
    const stopIfCancelled = async (): Promise<boolean> => {
      const current = await store.get(id);
      if (current?.cancelRequested) {
        await move("cancelled", "cancelled-by-owner");
        return true;
      }
      return false;
    };
    const heartbeatMs = Math.max(1000, Math.floor((config.limits.leaseSeconds * 1000) / 3));
    const heartbeat = setInterval(() => {
      guarded((j) =>
        j.lease
          ? {
              ...j,
              lease: { ...j.lease, expiresAt: isoAt(clock() + config.limits.leaseSeconds * 1000) },
            }
          : null,
      )
        .then((j) => {
          if (j.cancelRequested) abort.abort();
        })
        .catch(() => {});
    }, heartbeatMs);
    heartbeat.unref?.();
    // Cancellation is read often and cheaply (no write); the lease is renewed on its own cadence.
    const cancelPoll = setInterval(() => {
      store
        .get(id)
        .then((j) => {
          if (j?.cancelRequested) abort.abort();
        })
        .catch(() => {});
    }, 1000);
    cancelPoll.unref?.();
    let scratch: string | null = null;
    try {
      // 1. Recheck the work and its authorization, choose and check the agent.
      if (await stopIfCancelled()) return job;
      const auth = job.authorization;
      const preferred = agentFor(config, entry);
      const agentId =
        auth?.authorization.agents.find((a) => a === preferred) ??
        auth?.authorization.agents.find((a) => config.agents.allowed.includes(a));
      if (!agentId) return await move("blocked", "authorization-mismatch", { field: "agent" });
      const stale = await precheck(job, ports, entry, agentId);
      if (stale)
        return await move(
          SUPERSEDING.includes(stale.reason) ? "superseded" : "blocked",
          stale.reason,
          stale.detail ?? null,
        );
      if (job.attempts.length >= config.limits.maxAttempts)
        return await move("blocked", "max-attempts", { attempts: job.attempts.length });
      const pre = await preflight(agentId, [entry.checkout]);
      if (!pre.ok) return await move("blocked", pre.reason, pre.detail);

      // 2. The governed checkout, through the lifecycle.
      await move("preparing");
      const c = job.candidate;
      let prepared: { initiative: string; checkout: string };
      try {
        prepared = await ports.lifecycle.prepare({
          kind: c.kind,
          ticket: c.ticket,
          issue: c.issue,
          specDigest: c.specDigest,
          ...(c.revision
            ? { pullRequest: c.revision.pullRequest, reviewedHead: c.revision.reviewedHead }
            : {}),
        });
      } catch (error) {
        if (error instanceof LifecycleError && error.kind === "refused")
          return await move("blocked", "prepare-refused", { code: error.code });
        // `start` or `revise` may have done part of its work: never repeat it blindly.
        return await move("uncertain", "prepare-failed", {
          code: error instanceof LifecycleError ? error.code : "error",
        });
      }
      await guarded((j) => ({
        ...j,
        initiative: prepared.initiative,
        checkout: prepared.checkout,
        updatedAt: now(),
      }));
      const checkoutProblem = await validateCheckout(prepared, entry, ports);
      if (checkoutProblem)
        return await move("blocked", "checkout-invalid", { problem: checkoutProblem });
      const before = await ports.lifecycle.head(prepared.checkout);
      if (!before.clean) return await move("blocked", "checkout-invalid", { problem: "dirty" });
      if (c.kind === "revision" && before.sha !== c.revision?.reviewedHead)
        return await move("blocked", "head-moved", { problem: "checkout-head" });
      await guarded((j) => ({ ...j, head: before.sha }));

      // 3. Recheck right before the launch, then launch once.
      if (await stopIfCancelled()) return job;
      const again = await precheck(job, ports, entry, agentId);
      if (again)
        return await move(
          SUPERSEDING.includes(again.reason) ? "superseded" : "blocked",
          again.reason,
        );
      if (abort.signal.aborted) return await move("blocked", "agent-cancelled", { at: "launch" });
      // The agent client reads its settings from the checkout: they must be the base's own.
      const settingsBefore =
        (await ports.lifecycle.agentSettingsChanged?.(prepared.initiative)) ?? [];
      if (settingsBefore.length > 0)
        return await move("blocked", "agent-settings-changed", { files: settingsBefore.length });
      const gitBefore = gitFingerprint(before.gitDirs);
      const executable = resolveExecutable(pre.adapter, pre.client, {
        pathVariable: options.env.PATH ?? "",
        forbiddenRoots: [entry.checkout, prepared.checkout],
      });
      const n = job.attempts.length + 1;
      const attemptId = `${id}:a${n}`;
      const attempt: Attempt = {
        n,
        agent: agentId,
        agentVersion: pre.version,
        startedAt: now(),
        endedAt: null,
        phase: "launching",
        process: null,
        exit: null,
        outcome: null,
        outputDigest: null,
        outputTail: null,
      };
      // The launch is recorded (and its authorization spent) before the spawn: a crash between
      // the two leaves a `launching` attempt, which recovery treats as uncertain, never as unrun.
      await guarded((j) => {
        if (!j.authorization) return null;
        const next = transition(
          {
            ...j,
            agent: agentId,
            attempts: [...j.attempts, attempt],
            authorization: { ...j.authorization, launchesUsed: j.authorization.launchesUsed + 1 },
          },
          "running",
          now(),
        );
        return withEvent(next, now(), {
          type: "attempt",
          attemptId,
          detail: { agent: agentId, n },
        });
      });
      scratch = mkdtempSync(path.join(options.scratchParent ?? tmpdir(), "comforge-dispatch-"));
      const launch = pre.adapter.launch({
        prompt: agentPrompt(c, {
          initiative: prepared.initiative,
          structuredOutput: pre.adapter.capabilities.structuredOutput,
        }),
        cwd: prepared.checkout,
        scratch,
        entry: pre.client,
        ...(before.gitWritable ? { gitWritable: before.gitWritable } : {}),
      });
      for (const [name, content] of Object.entries(launch.files ?? {}))
        writeFileSync(path.join(scratch, path.basename(name)), content, { mode: 0o600 });
      const started = clock();
      const result = await options.processes.run({
        executable,
        args: launch.args,
        cwd: prepared.checkout,
        env: agentEnvironment(options.env, executable, pre.client, {
          COMFORGE_DISPATCH_JOB: id,
          COMFORGE_DISPATCH_ATTEMPT: attemptId,
        }),
        ...(launch.stdin !== undefined ? { stdin: launch.stdin } : {}),
        timeoutMs: config.limits.attemptTimeoutSeconds * 1000,
        maxOutputBytes: pre.client.maxOutputBytes,
        // The dispatcher's own credentials never reach the agent; masked anyway if echoed.
        redact: Object.entries(options.env)
          .filter(([k, v]) => SECRET_ENV.test(k) && typeof v === "string" && v.length >= 8)
          .map(([, v]) => v as string),
        signal: abort.signal,
        onSpawn: async (identity) => {
          await guarded((j) => ({
            ...j,
            attempts: j.attempts.map((a) =>
              a.n === n ? { ...a, phase: "running" as const, process: identity } : a,
            ),
          }));
        },
      });
      const dir = scratch;
      const outcome = pre.adapter.readOutcome(result, (name) => {
        try {
          const text = readFileSync(path.join(dir, path.basename(name)), "utf8");
          return text.length <= 1_048_576 ? text : null;
        } catch {
          return null;
        }
      });
      if (lost) return job;
      const tail = `${result.stdout}\n${result.stderr}`.trim().slice(-SUMMARY_TAIL);
      await guarded((j) =>
        withEvent(
          {
            ...j,
            attempts: j.attempts.map((a) =>
              a.n === n
                ? {
                    ...a,
                    phase: "exited" as const,
                    endedAt: now(),
                    exit: {
                      code: result.code,
                      signal: result.signal,
                      timedOut: result.timedOut,
                      cancelled: result.cancelled,
                    },
                    outcome,
                    outputDigest: result.outputDigest,
                    outputTail: tail.length > 0 ? tail : null,
                  }
                : a,
            ),
          },
          now(),
          {
            type: "attempt",
            attemptId,
            durationMs: clock() - started,
            detail: {
              exitCode: result.code,
              timedOut: result.timedOut,
              cancelled: result.cancelled,
              outcome: outcome?.status ?? null,
            },
          },
        ),
      );

      // 4. What the process did (not what it says).
      if (result.spawnError)
        return await move("blocked", "agent-unavailable", { problem: "spawn" });
      if (result.cancelled) {
        const current = await store.get(id);
        // The owner's cancel is final; a shutdown of the dispatcher is not: the job can be retried.
        return current?.cancelRequested
          ? await move("cancelled", "cancelled-by-owner")
          : await move("failed", "agent-cancelled");
      }
      if (result.timedOut) return await move("failed", "agent-timeout");
      if (result.code !== 0) return await move("failed", "agent-exit", { code: result.code });
      if (outcome?.status === "blocked") return await move("blocked", "agent-blocked");

      // 5. Independent verification at the exact head. First: did the agent change what makes
      // Git or its client run code (Git config, hooks, the worktree links, agent settings)?
      if (gitFingerprint(before.gitDirs) !== gitBefore)
        return await move("blocked", "checkout-tampered", { problem: "git-config" });
      const settingsAfter =
        (await ports.lifecycle.agentSettingsChanged?.(prepared.initiative)) ?? [];
      if (settingsAfter.length > 0)
        return await move("blocked", "agent-settings-changed", { files: settingsAfter.length });
      await move("verifying");
      const after = await ports.lifecycle.head(prepared.checkout);
      if (!after.clean) return await move("blocked", "verify-failed", { problem: "dirty" });
      if (after.sha === before.sha) return await move("blocked", "no-change");
      await guarded((j) => ({ ...j, head: after.sha }));
      let verified: { status: "PASS" | "FAIL" | "UNAVAILABLE"; commit: string };
      try {
        verified = await ports.lifecycle.verify(prepared.initiative);
      } catch (error) {
        if (error instanceof LifecycleError && error.kind === "refused")
          return await move("blocked", "verify-failed", { code: error.code });
        return await move("blocked", "verify-unavailable", {
          code: error instanceof LifecycleError ? error.code : "error",
        });
      }
      if (verified.status === "FAIL") return await move("failed", "verify-failed");
      if (verified.status === "UNAVAILABLE") return await move("blocked", "verify-unavailable");
      if (verified.commit !== after.sha)
        return await move("blocked", "verify-failed", { problem: "head" });

      // 6. Delivery, only as far as the authorization and the configuration both allow.
      const mode = job.authorization?.authorization.delivery ?? "none";
      if (mode === "none") {
        await guarded((j) => ({ ...j, delivery: { mode, result: "left-to-owner" } }));
        return await move("completed", "delivery-not-authorized");
      }
      if (!outcome?.completion)
        return await move("blocked", "agent-no-outcome", { missing: "completion" });
      const final = await precheck(job, ports, entry, undefined, "delivery");
      if (final) return await move("blocked", final.reason);
      if (await stopIfCancelled()) return job;
      if (abort.signal.aborted) return await move("blocked", "agent-cancelled", { at: "delivery" });
      await move("delivering");
      const draft = mode === "draft" || config.delivery.draft;
      const deliverInput = {
        initiative: prepared.initiative,
        title: outcome.title ?? c.ticket,
        result: outcome.completion,
        draft,
      };
      try {
        const plan = await ports.lifecycle.deliver({ ...deliverInput, execute: false });
        if (plan.delivery !== "planned")
          return await move("blocked", "delivery-refused", { problem: "plan" });
      } catch (error) {
        if (error instanceof LifecycleError && error.kind === "refused")
          return await move("blocked", "delivery-refused", { code: error.code });
        return await move("blocked", "delivery-refused", { problem: "plan-failed" });
      }
      let delivered: { delivery: string; pullRequest: number | null };
      try {
        delivered = await ports.lifecycle.deliver({ ...deliverInput, execute: true });
      } catch (error) {
        if (error instanceof LifecycleError && error.kind === "refused")
          return await move("blocked", "delivery-refused", { code: error.code });
        // A write may have happened: `comforge recover`, never a resend.
        return await move("uncertain", "delivery-incomplete", {
          code: error instanceof LifecycleError ? error.code : "error",
        });
      }
      if (delivered.delivery !== "complete") return await move("uncertain", "delivery-incomplete");
      const stage = await ports.lifecycle.status(prepared.initiative);
      if (stage.stage !== "published" && stage.stage !== "completed")
        return await move("uncertain", "delivery-unverified", { stage: stage.stage });
      await guarded((j) => ({
        ...j,
        pullRequest: delivered.pullRequest ?? stage.pullRequest ?? j.pullRequest,
        delivery: { mode: draft ? "draft" : "ready", result: "complete" },
      }));
      return await move("completed");
    } catch (error) {
      if (lost || error instanceof LeaseLost) return (await store.get(id)) ?? job;
      // Anything unexpected after the claim is ambiguous by construction.
      try {
        const current = await store.get(id);
        if (current && ACTIVE_STATES.includes(current.state))
          return await move("uncertain", "process-unknown", {
            error: error instanceof Error ? error.name : "error",
          });
      } catch {
        // The lease will expire and reconciliation will make it uncertain.
      }
      throw error;
    } finally {
      clearInterval(heartbeat);
      clearInterval(cancelPoll);
      outer?.removeEventListener("abort", onOuter);
      if (scratch) rmSync(scratch, { recursive: true, force: true });
      // An uncertain job keeps its slot: its agent may still run until recovery says otherwise.
      const final = await store.get(id).catch(() => null);
      if (final?.state !== "uncertain") await store.release(id).catch(() => {});
    }
  }

  /** The checkout the lifecycle made: absolute, real, a directory, outside the primary, recorded. */
  async function validateCheckout(
    prepared: { initiative: string; checkout: string },
    entry: RepositoryEntry,
    ports: RepositoryPorts,
  ): Promise<string | null> {
    const dir = prepared.checkout;
    if (!path.isAbsolute(dir)) return "relative";
    let real: string;
    try {
      const stat = lstatSync(dir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) return "not-a-directory";
      real = realpathSync(dir);
    } catch {
      return "missing";
    }
    let primary = entry.checkout;
    try {
      primary = realpathSync(entry.checkout);
    } catch {
      // Compared as written.
    }
    const rel = path.relative(primary, real);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return "inside-primary";
    if (real === path.parse(real).root) return "root";
    const status = await ports.lifecycle.status(prepared.initiative);
    if (!status.checkout) return "unrecorded";
    let recorded = status.checkout;
    try {
      recorded = realpathSync(status.checkout);
    } catch {
      return "unrecorded";
    }
    return recorded === real ? null : "not-the-recorded-checkout";
  }

  // --- owner commands -------------------------------------------------------------------

  async function cancel(jobId: string) {
    const job = (await store.get(jobId)) ?? fail("not-found", `no job ${jobId}`);
    if (job.state === "uncertain")
      fail("conflict", `${jobId} is uncertain: dispatch recover reconciles its process first`, {
        state: job.state,
      });
    let outcome = "none" as "requested" | "cancelled" | "none";
    // Decided inside one compare-and-swap: a claim or a transition in between cannot slip past.
    const j = await write(jobId, (cur) => {
      if (ACTIVE_STATES.includes(cur.state)) {
        outcome = "requested";
        // A request: the holder ends the process tree and moves the job once it has exited.
        return cur.cancelRequested
          ? null
          : withEvent({ ...cur, cancelRequested: true }, now(), {
              type: "note",
              reasonCode: "cancelled-by-owner",
            });
      }
      if (TERMINAL_STATES.includes(cur.state) || cur.state === "uncertain") {
        outcome = "none";
        return null;
      }
      outcome = "cancelled";
      return transition(cur, "cancelled", now(), "cancelled-by-owner");
    });
    if (outcome === "none")
      fail("conflict", `${jobId} is ${j.state}: nothing to cancel`, { state: j.state });
    return { jobId, state: j.state, cancelRequested: outcome === "requested" };
  }

  async function retry(jobId: string, opts: { execute: boolean }) {
    const job = (await store.get(jobId)) ?? fail("not-found", `no job ${jobId}`);
    if (job.state !== "blocked" && job.state !== "failed")
      fail("conflict", `only a blocked or failed job is retried; ${jobId} is ${job.state}`, {
        state: job.state,
      });
    const found = entryOf(job.candidate.repository);
    const ports = portsFor(found.key, found.entry);
    const problem = await precheck(job, ports, found.entry);
    const checks = {
      attempts: job.attempts.length,
      maxAttempts: config.limits.maxAttempts,
      authorization: problem?.reason ?? "ok",
    };
    if (problem)
      fail("unauthorized", `cannot retry: ${problem.reason}`, {
        reason: problem.reason,
        ...checks,
      });
    if (job.attempts.length >= config.limits.maxAttempts)
      fail("policy-denied", "no attempts left (limits.maxAttempts)", checks);
    if (!opts.execute) return { jobId, executed: false, checks };
    await store.index(jobId);
    const j = await write(jobId, (cur) =>
      cur.state === "blocked" || cur.state === "failed"
        ? transition(cur, "ready", now(), "retried")
        : null,
    );
    return { jobId, executed: true, state: j.state, checks };
  }

  /**
   * Reconciles an uncertain job with what is observable: the agent process (by pid and start
   * time) and the lifecycle's own record. It never reruns anything. A live process must be ended
   * first (`terminate`); a delivery the lifecycle cannot confirm needs `comforge recover` there.
   */
  async function recover(
    jobId: string,
    opts: { execute: boolean; terminate: boolean; confirm?: boolean },
  ) {
    await reconcile();
    const job = (await store.get(jobId)) ?? fail("not-found", `no job ${jobId}`);
    if (job.state !== "uncertain")
      fail("conflict", `only an uncertain job is recovered; ${jobId} is ${job.state}`, {
        state: job.state,
      });
    const last = job.attempts.at(-1);
    const alive = last?.process ? options.processes.alive(last.process) : false;
    const found = entryOf(job.candidate.repository);
    const ports = portsFor(found.key, found.entry);
    let stage: { stage: string; pullRequest: number | null } | null = null;
    if (job.initiative)
      try {
        const s = await ports.lifecycle.status(job.initiative);
        stage = { stage: s.stage, pullRequest: s.pullRequest };
      } catch {
        stage = null;
      }
    const evidence = {
      process: last?.process ? (alive ? "running" : "ended") : last ? "unknown" : "none",
      attemptPhase: last?.phase ?? null,
      lifecycleStage: stage?.stage ?? null,
    };
    // What cannot be observed is not assumed ended: a launch without a recorded process, or a
    // delivery the lifecycle does not show as published, needs the owner's confirmation.
    const delivered = stage && (stage.stage === "published" || stage.stage === "completed");
    const reachedDelivery = job.events.some((e) => e.to === "delivering");
    const unobservable =
      (last !== undefined && last.phase !== "exited" && !last.process) ||
      (reachedDelivery && !delivered);
    let resolution: "terminate-first" | "completed" | "confirm-required" | "blocked";
    if (alive) resolution = "terminate-first";
    else if (delivered) resolution = "completed";
    else if (unobservable && !opts.confirm) resolution = "confirm-required";
    else resolution = "blocked";
    if (!opts.execute) return { jobId, executed: false, evidence, resolution };
    if (resolution === "confirm-required")
      fail(
        "conflict",
        reachedDelivery
          ? "the delivery's outcome is unknown: run comforge recover for the initiative, then recover this job again (or --confirm that it ended)"
          : "the agent's process was never recorded: make sure no agent runs for this job (its environment carries COMFORGE_DISPATCH_JOB), then --confirm",
        evidence,
      );
    if (resolution === "terminate-first") {
      if (!opts.terminate)
        fail("conflict", "the agent process still runs: end it first (--terminate)", evidence);
      // Only the recorded process, still the same one (pid and start time), is ended.
      if (last?.process && options.processes.alive(last.process))
        options.processes.terminate(last.process.pid);
      return {
        jobId,
        executed: true,
        evidence,
        resolution,
        state: job.state,
        next: "recover again once it has ended",
      };
    }
    const j = await write(jobId, (cur) => {
      if (cur.state !== "uncertain") return null;
      return resolution === "completed"
        ? {
            ...transition(cur, "completed", now(), "recovered"),
            pullRequest: stage?.pullRequest ?? cur.pullRequest,
          }
        : transition(cur, "blocked", now(), "recovered", { stage: stage?.stage ?? null });
    });
    return { jobId, executed: true, evidence, resolution, state: j.state };
  }

  // --- reads ----------------------------------------------------------------------------

  function summarize(j: JobRecord) {
    return {
      jobId: j.operationId,
      repository: j.candidate.repository,
      kind: j.candidate.kind,
      ticket: j.candidate.ticket,
      issue: j.candidate.issue,
      pullRequest: j.pullRequest,
      state: j.state,
      reason: j.reason,
      agent: j.agent,
      attempts: j.attempts.length,
      authorized: j.authorization !== null,
      authorization: j.authorization
        ? {
            source: j.authorization.source.kind,
            delivery: j.authorization.authorization.delivery,
            expiresAt: j.authorization.authorization.expiresAt,
          }
        : null,
      reviewedHead: j.candidate.revision?.reviewedHead ?? null,
      updatedAt: j.updatedAt,
    };
  }

  async function status() {
    const jobs = await store.list();
    const counts: Record<string, number> = {};
    for (const j of jobs) counts[j.state] = (counts[j.state] ?? 0) + 1;
    const order = (s: JobState) =>
      ACTIVE_STATES.includes(s)
        ? 0
        : HELD_STATES.includes(s)
          ? 1
          : TERMINAL_STATES.includes(s)
            ? 3
            : 2;
    return {
      schema: SCHEMAS.result,
      enabled: config.enabled,
      paused: await store.paused(),
      active: (await store.list()).filter((j) => ACTIVE_STATES.includes(j.state)).length,
      limits: {
        globalConcurrent: config.limits.globalConcurrent,
        perRepositoryConcurrent: config.limits.perRepositoryConcurrent,
      },
      sources: await Promise.all(
        config.sources.map(async (s) => ({
          kind: s.kind,
          repositories: s.repositories,
          pollIntervalSeconds: s.pollIntervalSeconds,
          lastScan: Object.fromEntries(
            await Promise.all(
              s.repositories.map(async (key) => {
                const m = await store.marker(`cursor-${key}`);
                return [key, typeof m?.at === "string" ? m.at : null] as const;
              }),
            ),
          ),
        })),
      ),
      counts,
      jobs: jobs
        .sort((a, b) => order(a.state) - order(b.state) || b.updatedAt.localeCompare(a.updatedAt))
        .map(summarize),
      at: now(),
    };
  }

  async function inspect(jobId: string) {
    const job = (await store.get(jobId)) ?? fail("not-found", `no job ${jobId}`);
    return { schema: SCHEMAS.result, job, at: now() };
  }

  /** Events of every job after `since` (an event cursor), oldest first. */
  async function events(opts: { since?: string; limit?: number }) {
    const all: DispatchEvent[] = [];
    for (const j of await store.list()) all.push(...j.events);
    // Time, then job, then the job's own sequence (zero-padded so it sorts as a number).
    const key = (e: DispatchEvent) => `${e.at}|${e.jobId}|${String(e.sequence).padStart(10, "0")}`;
    all.sort((a, b) => key(a).localeCompare(key(b)));
    const after = opts.since ? all.filter((e) => key(e) > (opts.since as string)) : all;
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 1000);
    const page = after.slice(0, limit);
    const last = page.at(-1);
    return {
      schema: SCHEMAS.result,
      events: page,
      nextCursor: last ? key(last) : (opts.since ?? null),
      more: after.length > page.length,
    };
  }

  async function doctor(opts: { offline: boolean }) {
    const checks: { id: string; status: "pass" | "warn" | "fail"; detail: string }[] = [];
    checks.push({
      id: "enabled",
      status: config.enabled ? "pass" : "warn",
      detail: config.enabled ? "enabled" : "disabled: scan previews only (enabled: false)",
    });
    checks.push({
      id: "paused",
      status: (await store.paused()) ? "warn" : "pass",
      detail: (await store.paused()) ? "paused: no job starts until resume" : "running",
    });
    for (const agentId of config.agents.allowed) {
      const pre = await preflight(
        agentId,
        Object.values(config.repositories).map((r) => r.checkout),
      );
      checks.push(
        pre.ok
          ? {
              id: `agent:${agentId}`,
              status: "pass",
              detail: `${pre.adapter.title} ${pre.version ?? "?"} at ${pre.executable}, signed in; hooks: ${pre.adapter.capabilities.hooks}`,
            }
          : {
              id: `agent:${agentId}`,
              status: "fail",
              detail: `${pre.reason} ${JSON.stringify(pre.detail)}`,
            },
      );
    }
    for (const [key, entry] of Object.entries(config.repositories)) {
      if (opts.offline) {
        checks.push({ id: `repository:${key}`, status: "warn", detail: "not checked (--offline)" });
        continue;
      }
      try {
        const id = await portsFor(key, entry).tracker.identity();
        const ok =
          id.repositoryId === entry.repositoryId &&
          id.repository.toLowerCase() === entry.repository.toLowerCase();
        checks.push({
          id: `repository:${key}`,
          status: ok ? "pass" : "fail",
          detail: ok
            ? `${id.repository} (${id.repositoryId})`
            : "repository name or id differs from the allowlist",
        });
      } catch (error) {
        checks.push({
          id: `repository:${key}`,
          status: "fail",
          detail: error instanceof Error ? error.message.slice(0, 200) : "unreadable",
        });
      }
    }
    return { schema: SCHEMAS.result, ok: !checks.some((c) => c.status === "fail"), checks };
  }

  // --- watch ----------------------------------------------------------------------------

  /**
   * The foreground loop: scan when due, start jobs while slots are free, sleep with jitter.
   * `drain` stops new work and returns once running jobs end; `abort` also cancels them. No
   * daemon, no listener: a scheduler (launchd, systemd) may keep it running.
   */
  async function watch(opts: {
    drain: AbortSignal;
    abort: AbortSignal;
    maxCycles?: number;
    onCycle?: (cycle: { n: number; scanned: number; started: number; errors: number }) => void;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  }) {
    if (!config.enabled)
      fail("policy-denied", "the dispatcher is disabled", { reason: "disabled" });
    const sleep =
      opts.sleep ??
      ((ms: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, ms);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              resolve();
            },
            { once: true },
          );
        }));
    const interval = Math.min(...config.sources.map((s) => s.pollIntervalSeconds), 3600) * 1000;
    let backoff = 0;
    let retained = clock();
    const running = new Set<Promise<unknown>>();
    let n = 0;
    while (!opts.drain.aborted && !opts.abort.aborted) {
      n += 1;
      let errors = 0;
      let scanned = 0;
      let started = 0;
      try {
        if (!(await store.paused())) {
          const { items } = await scan({ record: true });
          scanned = items.length;
          errors = items.filter((i) => i.action === "error").length;
        }
        await reconcile();
        // Hourly: stub superseded versions so a long watch does not grow the ledger unbounded.
        if (clock() - retained >= 3_600_000) {
          retained = clock();
          await store.retain(config.retention.days);
        }
        while (!opts.drain.aborted && running.size < config.limits.globalConcurrent) {
          const c = await claimNext();
          if (!("claimed" in c)) break;
          started += 1;
          const tracked: Promise<unknown> = runJob(c.claimed, c.key, c.entry, opts.abort)
            .catch(() => {})
            .finally(() => running.delete(tracked));
          running.add(tracked);
        }
      } catch {
        errors += 1;
      }
      backoff = errors > 0 ? Math.min(backoff + 1, 6) : 0;
      opts.onCycle?.({ n, scanned, started, errors });
      if (opts.maxCycles !== undefined && n >= opts.maxCycles) break;
      const base = interval * 2 ** backoff;
      const jitter = Math.floor(Math.random() * Math.max(1000, base * 0.1));
      const stop = new AbortController();
      const wake = () => stop.abort();
      opts.drain.addEventListener("abort", wake, { once: true });
      opts.abort.addEventListener("abort", wake, { once: true });
      await sleep(Math.min(base + jitter, 3_600_000), stop.signal);
      opts.drain.removeEventListener("abort", wake);
      opts.abort.removeEventListener("abort", wake);
    }
    await Promise.allSettled([...running]);
    return { cycles: n };
  }

  return {
    scan,
    enqueue,
    authorize,
    reconcile,
    runOnce,
    watch,
    cancel,
    retry,
    recover,
    status,
    inspect,
    events,
    doctor,
    pause: async () => {
      await store.setPaused(true);
      return { paused: true };
    },
    resume: async () => {
      await store.setPaused(false);
      return { paused: false };
    },
    retain: () => store.retain(config.retention.days),
  };
}

export type Dispatcher = ReturnType<typeof createDispatcher>;
