import { randomBytes } from "node:crypto";
import type { Ledger, LedgerRecord } from "@comforge/ledger";
import { createFileLedger, type FileLedger } from "@comforge/ledger/file";
import type { ProviderFailure } from "./agents/adapter.ts";
import type { AcceptedAuthorization } from "./authorization.ts";
import {
  ACTIVE_STATES,
  type AgentOutcome,
  type Candidate,
  candidateKey,
  canTransition,
  HELD_STATES,
  JOB_ID,
  JOB_STATES,
  type JobState,
  jobIdFor,
  type Reason,
  SCHEMAS,
  streamKey,
  TERMINAL_STATES,
} from "./model.ts";
import type { LaunchProfile } from "./profiles.ts";
import type { Checkpoint, RecoveryState } from "./recovery.ts";
import type { ToolEvidence } from "./toolEvidence.ts";
import type { ObservedUsage } from "./usage.ts";

/**
 * The dispatcher's durable state, on a `@comforge/ledger` ledger (files by default): one record per
 * job plus three control records. Every write is a compare-and-swap on the record's version, so
 * any number of dispatcher processes on one machine agree without a lock server:
 *
 * - **Claim and fencing.** A claim moves a ready job to `claimed` and records a lease whose token
 *   is the version that claim created. Every later write by the holder checks that the job still
 *   carries its token; a holder whose lease was taken (expired and reconciled) gets `LeaseLost`
 *   and stops. At most one attempt of a job is active under these assumptions: one machine, a
 *   local POSIX filesystem with hard links (the ledger's requirement), and clocks that do not
 *   jump forward past a lease (a jump only expires a lease early, which makes the job `uncertain`,
 *   never runs it twice).
 * - **Concurrency.** The `slots` record holds one entry per active job. A claim first adds its
 *   entry under the global and per-repository limits (CAS), then claims the job (CAS); a lost job
 *   race removes the entry again. Entries of jobs that are no longer active are dropped lazily.
 * - **Replay.** Every accepted authorization nonce is a record created once: a second acceptance
 *   of the same nonce is refused.
 *
 * The ledger never deletes an identity: a job id, once used, stays used. Retention compacts
 * finished jobs' superseded versions and drops them from the index, nothing more.
 */

/**
 * The versioned event envelope (`comforge-dispatch-event/v1`): identifiers only. No prompt, no
 * output, no host path, no credential ever enters an event, so events may leave the machine.
 */
export interface DispatchEvent {
  schema: typeof SCHEMAS.event;
  /** `<jobId>:<sequence>`: unique and stable. */
  eventId: string;
  jobId: string;
  /** Per job, from 1, without gaps. */
  sequence: number;
  at: string;
  type: "discovered" | "authorized" | "transition" | "attempt" | "note";
  repositoryId: number;
  repository: string;
  ticket: string;
  kind: "initial" | "revision";
  attemptId?: string;
  from?: JobState;
  to?: JobState;
  reasonCode?: Reason;
  durationMs?: number;
  head?: string;
  pullRequest?: number;
  /** Identifiers only (numbers, SHAs, ids, short codes): never output text or paths. */
  detail?: Record<string, string | number | boolean | null>;
}

export interface Attempt {
  n: number;
  agent: string;
  agentVersion: string | null;
  startedAt: string;
  endedAt: string | null;
  /** `launching` is recorded before the spawn: a crash after it leaves the attempt uncertain. */
  phase: "launching" | "running" | "exited";
  process: { pid: number; startToken: string | null } | null;
  exit: {
    code: number | null;
    signal: string | null;
    timedOut: boolean;
    cancelled: boolean;
  } | null;
  outcome: AgentOutcome | null;
  /** SHA-256 of the captured (redacted, bounded) output, and its last lines for inspection. */
  outputDigest: string | null;
  outputTail: string | null;
  /** The provider refusal the client's failure named, when it did (additive, optional). */
  failure?: ProviderFailure | null;
  /** Whether this launch continued earlier work in the same checkout. */
  continuation?: boolean;
  /**
   * 0.4.0 (issue #175 revision, R2): false when the spawn itself failed (missing executable,
   * permission): nothing ran, so it spent no launch and is no attempt. Absent: it started (or,
   * while `launching`, may have: uncertain, never counted as unrun).
   */
  started?: boolean;
  /** 0.4.0: the digest of the agent policy it ran under (`effectivePolicy`). */
  policy?: string;
  /**
   * 0.8.0 (issue #206 R4): the MCP tool use the dispatcher's proxy observed, per server, with
   * each server's coverage. Absent: the attempt had no MCP servers (or predates 0.8.0).
   */
  tools?: ToolEvidence;
  /** 0.9.0 (issue #216, R2): what it was asked to run with; absent: the configured default. */
  profile?: Pick<LaunchProfile, "modelId" | "effort" | "budget">;
  /** 0.9.0: the model the launch requested (its profile's or the configuration's); null: none. */
  model?: string | null;
  /** 0.9.0: the token usage the client reported: counts and model names, never text. */
  usage?: ObservedUsage;
}

/** 0.9.0 (issue #216, R2): a held job a person continues in a terminal of their own. */
export interface ManualState {
  state: "active" | "returned";
  handoffId: string;
  takenAt: string;
  /** The checkout's head when it was taken. */
  head: string;
  /** Why the job was held then: restored when it is returned unchanged. */
  previousReason: Reason | null;
  returnedAt: string | null;
  returnedHead: string | null;
  /** What the person's agent claims, for the delivery's completion; never proof of anything. */
  outcome: AgentOutcome | null;
}

/** Attempts that actually started (a failed spawn is not one): what the attempt limit counts. */
export const startedAttempts = (j: { attempts: readonly Attempt[] }): number =>
  j.attempts.filter((a) => a.started !== false).length;

/** A verified owner-signed command, reserved on its job until it is applied or refused. */
export interface PendingCommand {
  commandId: string;
  action: "cancel" | "revoke" | "retry";
  authorizationId: string;
  keyId: string;
  nonce: string;
  /** The SHA-256 of the exact envelope: a nonce reused with another payload is refused. */
  envelopeDigest: string;
  expiresAt: string;
  reservedAt: string;
}

export const CLEANUP_STATES = [
  "awaiting-merge",
  "eligible",
  "awaiting-authorization",
  "cleaning",
  "cleaned",
  "skipped",
  "blocked",
  "failed",
] as const;
export type CleanupStateName = (typeof CLEANUP_STATES)[number];

export interface CleanupState {
  state: CleanupStateName;
  /** A stable code: closed-unmerged, head-changed, revision-active, cleanup-manual, ... */
  reason: string | null;
  pullRequest: number;
  /** The head the provider reported merged; the published head it was bound to. */
  mergedHead: string | null;
  publishedHead: string | null;
  mergeObservedAt: string | null;
  /** The lifecycle's step ids, from its plan (or the run). */
  steps: string[];
  attempts: number;
  /** When `cleaning` was claimed: a claim older than a lease may be taken again. */
  claimedAt: string | null;
  /**
   * 0.4.0 (issue #175 revision, R4): the lifecycle recorded the merge as observed (its own
   * timeline), whatever the cleanup mode. Absent or false: not yet (asked again on a recheck).
   */
  lifecycleObserved?: boolean;
  updatedAt: string;
}

/**
 * 0.4.0 (issue #175 revision, R3): a request an agent made, and its answer. The texts are
 * untrusted, sanitized and bounded; the journal carries only ids and digests.
 */
export interface InterventionRecord {
  requestId: string;
  kind: "question" | "permission";
  text: string;
  options: string[];
  capability: string | null;
  attempt: number;
  specDigest: string;
  head: string;
  createdAt: string;
  expiresAt: string;
  state: "pending" | "answered" | "expired" | "cancelled" | "superseded";
  answer: {
    answerId: string;
    text: string;
    digest: string;
    by: {
      source: "local" | "signed";
      keyId: string | null;
      via: "local" | "file" | "issue-comment";
    };
    at: string;
    /** The launch that was given it; absent until one was. */
    consumedBy?: number;
  } | null;
}

/** 0.4.0: what one grant did for a job (identifiers and closed codes only). */
export interface GrantReceipt {
  authorizationId: string;
  /** The signing key; null for a local grant. */
  keyId: string | null;
  /** 0.7.0: `follow-up` for a round authorized from a follow-up budget. */
  via: "local" | "file" | "issue-comment" | "follow-up";
  outcome: "applied" | "refused" | "deferred";
  reason: string | null;
  at: string;
}

export interface JobRecord extends LedgerRecord {
  schema: typeof SCHEMAS.job;
  operationId: string;
  version: number;
  candidate: Candidate;
  key: string;
  stream: string;
  state: JobState;
  reason: Reason | null;
  reasonDetail: Record<string, string | number | boolean | null> | null;
  priority: number;
  createdAt: string;
  updatedAt: string;
  /** A ready job not started by then is blocked (`deadline-passed`). */
  deadline: string | null;
  authorization: AcceptedAuthorization | null;
  agent: string | null;
  lease: { holder: string; token: number; expiresAt: string } | null;
  /** Set by an owner's `cancel` while the job is active; the holder stops at its next check. */
  cancelRequested: boolean;
  attempts: Attempt[];
  initiative: string | null;
  checkout: string | null;
  head: string | null;
  pullRequest: number | null;
  delivery: { mode: string; result: "complete" | "incomplete" | "left-to-owner" } | null;
  supersededBy: string | null;
  /** Every authorization this job has carried: none is ever accepted twice (its launches reset). */
  authorizationHistory?: string[];
  /**
   * Recovery (all optional and additive: a record written before them has none).
   * `checkpoint`: the last step durably reached. `recovery`: the failure's class and the next
   * automatic step, if any. `notBefore`: a ready job is not claimed before then. `baseHead`: the
   * checkout's head when the job first started. `verifiedHead`: the head verification passed at.
   * `ci`: a delivered pull request's checks, as last read.
   */
  checkpoint?: Checkpoint | null;
  recovery?: RecoveryState | null;
  notBefore?: string | null;
  baseHead?: string | null;
  verifiedHead?: string | null;
  /** What made Git run code in the checkout when the first agent started (a digest). */
  gitFingerprint?: string | null;
  /** The Git directories that digest covers: read again before any Git command on a resume. */
  gitDirs?: string[] | null;
  /**
   * 0.3.0 (optional, additive): authorizations withdrawn by an owner-signed `revoke`, and the
   * commands already applied to this job (each is applied once, however often it is read).
   */
  revokedAuthorizations?: string[];
  controlHistory?: string[];
  /**
   * 0.3.0: the command journal. A verified command is reserved here before its nonce is spent,
   * and leaves only in the same write that applies (or refuses) it, so a crash at any point
   * leaves it either reserved (resumed on the next poll, even if its comment is gone) or done.
   */
  controlPending?: PendingCommand[];
  /** 0.3.0: what each command did, newest last (bounded). */
  controlLog?: {
    commandId: string;
    action: string;
    /** `too-late`: a requested cancel the job outran (its delivery had already happened). */
    outcome: "applied" | "requested" | "refused" | "no-op" | "too-late";
    reason: string | null;
    at: string;
  }[];
  /**
   * 0.4.0 (issue #175 revision, R5): a durable receipt for every grant this job was given or read
   * whose signature verified (or that was given locally): applied, refused (with its closed
   * reason) or deferred. Newest last, bounded. A grant signed by an untrusted key gets none.
   */
  grantLog?: GrantReceipt[];
  /** 0.4.0 revision: grants refused for a conflict (kept apart from the bounded receipts). */
  refusedGrants?: string[];
  /** 0.4.0 (revision, R3): the newest intervention request (pending or settled), and the last 10. */
  intervention?: InterventionRecord | null;
  interventions?: InterventionRecord[];
  /**
   * 0.4.0 (issue #175 revision, R2): the launch preflight's last failure and how many there were.
   * None spent a launch; an owner fixes the named cause and retries with the same grant.
   */
  /**
   * 0.5.0 (issue #178 revision): the step a retry resumes at, when the agent's work is done and
   * only its verification is left (verification credentials were missing after the launch).
   */
  resumeAt?: "verify" | null;
  /** 0.9.0 (issue #216, R2): the manual takeover, if there was one (the newest). */
  manual?: ManualState | null;
  preflight?: {
    failures: number;
    last: {
      check: string;
      reason: string;
      source: string;
      retryable: boolean;
      remediation: string;
      at: string;
    } | null;
  } | null;
  /** 0.3.0: the verified inputs staged for the last launch: the set's digest and how many. */
  inputs?: { digest: string; staged: number; missing: number } | null;
  /**
   * 0.4.0 (issue #175): the cleanup after the owner merged the delivered pull request. Its own
   * record: the job stays `completed` whatever happens here, and a failed cleanup never rewrites
   * a successful delivery.
   */
  cleanup?: CleanupState | null;
  ci?: {
    state: "none" | "pending" | "passing" | "failing" | "stale";
    head: string;
    since: string;
    checkedAt: string;
    total: number;
    failing: number;
    /**
     * 0.7.0: the classified verdict when the tracker reports each check (`infrastructure` and
     * `unknown` are not failures to correct), whether every required check reported, the names
     * of the actionable and infrastructure failures, and the evidence digest.
     */
    verdict?: import("./followUp.ts").CheckVerdict;
    complete?: boolean;
    requiredKnown?: boolean;
    actionable?: string[];
    infrastructure?: string[];
    digest?: string;
  } | null;
  /** 0.7.0: on the job whose grant carries a follow-up budget: what it has used. */
  followUp?: import("./followUp.ts").FollowUpState;
  /** 0.7.0: on a follow-up round's job: the job whose budget authorized it. */
  followUpOf?: import("./followUp.ts").FollowUpOf;
  seq: number;
  events: DispatchEvent[];
}

interface ControlRecord extends LedgerRecord {
  schema: typeof SCHEMAS.control;
  operationId: "control";
  version: number;
  paused: boolean;
  pausedAt: string | null;
  jobs: string[];
}

interface SlotsRecord extends LedgerRecord {
  schema: typeof SCHEMAS.slots;
  operationId: "slots";
  version: number;
  holdings: { jobId: string; repositoryId: number; holder: string; at: string }[];
}

interface MarkerRecord extends LedgerRecord {
  schema: "comforge-dispatch-marker/v1";
  operationId: string;
  version: number;
  value: Record<string, string | number | boolean | null>;
}

/** Every record the dispatch store keeps (for an injected ledger). */
export type StoredRecord = JobRecord | ControlRecord | SlotsRecord | MarkerRecord;

/** Thrown to a holder whose lease is gone: it must stop, and touches nothing more. */
export class LeaseLost extends Error {
  readonly jobId: string;
  constructor(jobId: string) {
    super(`the lease on ${jobId} is no longer held`);
    this.name = "LeaseLost";
    this.jobId = jobId;
  }
}

export class StoreConflict extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "StoreConflict";
    this.reason = reason;
  }
}

const MAX_EVENTS = 100;
const CAS_RETRIES = 32;

export interface StoreOptions {
  /** A ledger directory (private, local POSIX filesystem) or an injected ledger (tests). */
  directory?: string;
  ledger?: Ledger<StoredRecord>;
  clock: () => number;
  /** This dispatcher process's identity in leases. */
  holder?: string;
}

export interface DispatchStore {
  readonly holder: string;
  get(jobId: string): Promise<JobRecord | null>;
  list(): Promise<JobRecord[]>;
  /** Creates the job for a candidate, or returns the existing one (same identity: no duplicate). */
  record(
    candidate: Candidate,
    options: { priority: number; deadlineHours: number; maxQueue: number },
  ): Promise<{ job: JobRecord; created: boolean }>;
  /**
   * Read-modify-CAS. With `lease`, refuses (`LeaseLost`) unless the job still carries that token.
   * `mutate` returns the next job, or `null` to write nothing.
   */
  update(
    jobId: string,
    mutate: (job: JobRecord) => JobRecord | null,
    options?: { lease?: number },
  ): Promise<JobRecord>;
  /** ready → claimed under the limits; null when the limits or a race say no. */
  claim(
    jobId: string,
    limits: { global: number; repository: number; leaseSeconds: number },
  ): Promise<JobRecord | null>;
  /** Makes sure the index names a job (repairs a crash between create and index). */
  index(jobId: string): Promise<void>;
  /**
   * Drops the job's concurrency entry (after it left the active states). `stale`: also an entry
   * another dispatcher process left for it (a job resolved out of `uncertain` after a restart),
   * and only while the job is neither active nor uncertain.
   */
  release(jobId: string, options?: { stale?: boolean }): Promise<void>;
  /** Records a nonce as used; false when it already was. */
  useNonce(nonce: string, detail: Record<string, string>): Promise<boolean>;
  /**
   * 0.3.0: marks a used nonce as settled: what it authorized (a grant attached, a command
   * applied or refused) is done for good, however much later its job's bounded history forgets.
   */
  settleNonce(nonce: string): Promise<void>;
  /** 0.3.0: whether a nonce is settled (see `settleNonce`). */
  nonceSettled(nonce: string): Promise<boolean>;
  paused(): Promise<boolean>;
  setPaused(paused: boolean): Promise<void>;
  marker(name: string): Promise<Record<string, string | number | boolean | null> | null>;
  setMarker(name: string, value: Record<string, string | number | boolean | null>): Promise<void>;
  activeHoldings(): Promise<SlotsRecord["holdings"]>;
  /** Stubs superseded versions of finished jobs and of the control records; drops finished jobs older than `retainDays` from the index. */
  retain(retainDays: number): Promise<{ compacted: number; dropped: number }>;
}

export function newHolder(pid: number): string {
  return `${pid}-${randomBytes(6).toString("hex")}`;
}

export const isoAt = (ms: number): string => new Date(ms).toISOString();

/** Appends an event to a job (bounded), returning the updated job. */
export function withEvent(
  job: JobRecord,
  at: string,
  event: Pick<DispatchEvent, "type"> &
    Partial<
      Pick<
        DispatchEvent,
        | "attemptId"
        | "from"
        | "to"
        | "reasonCode"
        | "durationMs"
        | "head"
        | "pullRequest"
        | "detail"
      >
    >,
): JobRecord {
  const sequence = job.seq + 1;
  const e: DispatchEvent = {
    schema: SCHEMAS.event,
    eventId: `${job.operationId}:${sequence}`,
    jobId: job.operationId,
    sequence,
    at,
    repositoryId: job.candidate.repositoryId,
    repository: job.candidate.repository,
    ticket: job.candidate.ticket,
    kind: job.candidate.kind,
    ...event,
  };
  return { ...job, seq: sequence, events: [...job.events, e].slice(-MAX_EVENTS) };
}

/**
 * A state transition, checked against the state machine. A refused transition is a programming
 * error or a lost race, never silently written.
 */
export function transition(
  job: JobRecord,
  to: JobState,
  at: string,
  reason: Reason | null = null,
  detail: Record<string, string | number | boolean | null> | null = null,
): JobRecord {
  if (!canTransition(job.state, to))
    throw new StoreConflict(
      "invalid-transition",
      `${job.operationId}: ${job.state} → ${to} is not allowed`,
    );
  // A person works in this job's checkout: nothing may queue a launch into it, whatever asks.
  if (to === "ready" && job.manual?.state === "active")
    throw new StoreConflict("manual-takeover", `${job.operationId} is continued by hand`);
  const next: JobRecord = {
    ...job,
    state: to,
    reason,
    reasonDetail: detail,
    updatedAt: at,
    lease: ACTIVE_STATES.includes(to) ? job.lease : null,
    // A cancel request survives into every state a job waits in: whatever moves the job next
    // (a recovery, a retry) must honour it, never drop it.
    cancelRequested:
      ACTIVE_STATES.includes(to) || to === "uncertain" || to === "blocked" || to === "failed"
        ? job.cancelRequested
        : false,
  };
  const lastAt = job.events.at(-1)?.at;
  return withEvent(next, at, {
    type: "transition",
    from: job.state,
    to,
    ...(reason ? { reasonCode: reason } : {}),
    ...(lastAt ? { durationMs: Math.max(0, Date.parse(at) - Date.parse(lastAt)) } : {}),
    ...(job.head ? { head: job.head } : {}),
    ...(job.pullRequest ? { pullRequest: job.pullRequest } : {}),
    ...(detail ? { detail } : {}),
  });
}

/**
 * Issue #181 (3): a held job (blocked, failed, uncertain) whose blocking reason changed without a
 * move (a retry refused because its authorization can launch no more): the new reason is the
 * job's, and a transition to the same state says so, so a consumer that reads state and reason
 * from transitions shows what the job needs now. Null when nothing changes.
 */
export function restate(
  job: JobRecord,
  reason: Reason,
  at: string,
  detail: Record<string, string | number | boolean | null> | null = null,
): JobRecord | null {
  if (!HELD_STATES.includes(job.state) || job.reason === reason) return null;
  const lastAt = job.events.at(-1)?.at;
  return withEvent({ ...job, reason, reasonDetail: detail, updatedAt: at }, at, {
    type: "transition",
    from: job.state,
    to: job.state,
    reasonCode: reason,
    ...(lastAt ? { durationMs: Math.max(0, Date.parse(at) - Date.parse(lastAt)) } : {}),
    ...(job.head ? { head: job.head } : {}),
    ...(job.pullRequest ? { pullRequest: job.pullRequest } : {}),
    detail: { ...(detail ?? {}), previous: job.reason },
  });
}

function validate(record: StoredRecord): void {
  if (record.operationId === "control") {
    if (record.schema !== SCHEMAS.control) throw new Error("not a control record");
  } else if (record.operationId === "slots") {
    if (record.schema !== SCHEMAS.slots) throw new Error("not a slots record");
  } else if (JOB_ID.test(record.operationId)) {
    if (record.schema !== SCHEMAS.job) throw new Error("not a job record");
  } else if (record.schema !== "comforge-dispatch-marker/v1") throw new Error("unknown record");
}

export function createDispatchStore(options: StoreOptions): DispatchStore {
  let file: FileLedger<StoredRecord> | null = null;
  const ledger: Ledger<StoredRecord> =
    options.ledger ??
    (() => {
      if (!options.directory) throw new TypeError("a store needs a directory or a ledger");
      file = createFileLedger<StoredRecord>({
        directory: options.directory,
        namespace: "dispatch",
        validate,
        clock: options.clock,
      });
      return file;
    })();
  const holder = options.holder ?? newHolder(process.pid);
  const now = () => isoAt(options.clock());

  async function cas<R extends StoredRecord>(
    id: string,
    initial: () => R,
    mutate: (current: R) => R | null,
  ): Promise<R> {
    for (let i = 0; i < CAS_RETRIES; i++) {
      const current = (await ledger.get(id)) as R | null;
      if (!current) {
        const first = mutate(initial());
        if (!first) return initial();
        if (await ledger.create({ ...first, version: 1 })) return { ...first, version: 1 };
        continue;
      }
      const next = mutate(current);
      if (!next) return current;
      const written = { ...next, version: current.version + 1 };
      if (await ledger.replace(id, current.version, written)) return written;
    }
    throw new StoreConflict("contention", `${id}: too many concurrent writers`);
  }

  const control = (): ControlRecord => ({
    schema: SCHEMAS.control,
    operationId: "control",
    version: 0,
    paused: false,
    pausedAt: null,
    jobs: [],
  });
  const slots = (): SlotsRecord => ({
    schema: SCHEMAS.slots,
    operationId: "slots",
    version: 0,
    holdings: [],
  });

  const get = async (jobId: string): Promise<JobRecord | null> => {
    if (!JOB_ID.test(jobId)) return null;
    const job = (await ledger.get(jobId)) as JobRecord | null;
    // A state this version does not know (a newer dispatcher's) is refused, never guessed at.
    if (job && !(JOB_STATES as readonly string[]).includes(job.state))
      throw new StoreConflict("unknown-state", `${jobId} is in a state this version does not know`);
    return job;
  };

  /** Makes sure the index names a job (idempotent). */
  const indexJob = async (id: string): Promise<void> => {
    await cas("control", control, (cur) =>
      cur.jobs.includes(id) ? null : { ...cur, jobs: [...cur.jobs, id] },
    );
  };

  const list = async (): Promise<JobRecord[]> => {
    const c = (await ledger.get("control")) as ControlRecord | null;
    const jobs: JobRecord[] = [];
    for (const id of c?.jobs ?? []) {
      const j = await get(id);
      if (j) jobs.push(j);
    }
    return jobs;
  };

  const update: DispatchStore["update"] = async (jobId, mutate, opts = {}) => {
    for (let i = 0; i < CAS_RETRIES; i++) {
      const current = await get(jobId);
      if (!current) throw new StoreConflict("not-found", `no job ${jobId}`);
      if (opts.lease !== undefined && current.lease?.token !== opts.lease)
        throw new LeaseLost(jobId);
      const next = mutate(current);
      if (!next) return current;
      const written: JobRecord = { ...next, version: current.version + 1 };
      if (await ledger.replace(jobId, current.version, written)) return written;
    }
    throw new StoreConflict("contention", `${jobId}: too many concurrent writers`);
  };

  const activeHoldings = async () => {
    const s = (await ledger.get("slots")) as SlotsRecord | null;
    return s?.holdings ?? [];
  };

  /**
   * A holding is live while its job is active under the same holder, or uncertain: an uncertain
   * job's agent may still run, so its slot is kept until recovery resolves the job.
   */
  const live = async (h: SlotsRecord["holdings"][number]) => {
    const job = await get(h.jobId);
    if (!job) return false;
    if (job.state === "uncertain") return true;
    return ACTIVE_STATES.includes(job.state) && job.lease?.holder === h.holder;
  };

  const release = async (jobId: string, opts: { stale?: boolean } = {}): Promise<void> => {
    let any = false;
    if (opts.stale) {
      const job = await get(jobId);
      any = !!job && !ACTIVE_STATES.includes(job.state) && job.state !== "uncertain";
    }
    const mine = (h: SlotsRecord["holdings"][number]) =>
      h.jobId === jobId && (any || h.holder === holder);
    await cas("slots", slots, (cur) =>
      cur.holdings.some(mine) ? { ...cur, holdings: cur.holdings.filter((h) => !mine(h)) } : null,
    );
  };

  return {
    holder,
    get,
    release,
    list,
    update,
    activeHoldings,
    index: indexJob,

    async record(candidate, o) {
      const id = jobIdFor(candidate);
      const existing = await get(id);
      if (existing) {
        // A crash between an earlier create and its indexing left it unindexed: repair that.
        await indexJob(id);
        return { job: existing, created: false };
      }
      const at = now();
      const c = (await ledger.get("control")) as ControlRecord | null;
      let open = 0;
      for (const jid of c?.jobs ?? []) {
        const j = await get(jid);
        if (j && !TERMINAL_STATES.includes(j.state) && j.state !== "failed") open += 1;
      }
      if (open >= o.maxQueue)
        throw new StoreConflict(
          "queue-full",
          `the queue holds ${open} open jobs (limits.maxQueue)`,
        );
      const job: JobRecord = withEvent(
        {
          schema: SCHEMAS.job,
          operationId: id,
          version: 1,
          candidate,
          key: candidateKey(candidate),
          stream: streamKey(candidate),
          state: "discovered",
          reason: null,
          reasonDetail: null,
          priority: o.priority,
          createdAt: at,
          updatedAt: at,
          deadline: isoAt(options.clock() + o.deadlineHours * 3_600_000),
          authorization: null,
          agent: null,
          lease: null,
          cancelRequested: false,
          attempts: [],
          initiative: null,
          checkout: null,
          head: null,
          pullRequest: candidate.revision?.pullRequest ?? null,
          delivery: null,
          supersededBy: null,
          seq: 0,
          events: [],
        },
        at,
        {
          type: "discovered",
          detail: {
            kind: candidate.kind,
            issue: candidate.issue,
            pullRequest: candidate.revision?.pullRequest ?? null,
          },
        },
      );
      // Indexed before it exists (the index skips missing ids), so no crash leaves it unindexed.
      await indexJob(id);
      const created = await ledger.create(job);
      const stored = await get(id);
      if (!stored) throw new StoreConflict("not-found", `${id} vanished`);
      return { job: stored, created };
    },

    async claim(jobId, limits) {
      const job = await get(jobId);
      if (!job || job.state !== "ready") return null;
      const repositoryId = job.candidate.repositoryId;
      // 1. Reserve a slot under both limits, dropping entries of jobs no longer active.
      const reserved = { ok: false };
      const liveHoldings: SlotsRecord["holdings"] = [];
      for (const h of await activeHoldings()) if (await live(h)) liveHoldings.push(h);
      const liveIds = new Set(liveHoldings.map((h) => `${h.jobId}\n${h.holder}`));
      await cas("slots", slots, (cur) => {
        reserved.ok = false;
        // An entry is dropped only when its job is not active and it is older than a lease: a
        // younger one may be another dispatcher's claim in flight.
        const fresh = (h: SlotsRecord["holdings"][number]) =>
          options.clock() - Date.parse(h.at) < limits.leaseSeconds * 1000;
        const kept = cur.holdings.filter((h) => liveIds.has(`${h.jobId}\n${h.holder}`) || fresh(h));
        if (kept.some((h) => h.jobId === jobId)) return null;
        if (kept.length >= limits.global) return null;
        if (kept.filter((h) => h.repositoryId === repositoryId).length >= limits.repository)
          return null;
        reserved.ok = true;
        return { ...cur, holdings: [...kept, { jobId, repositoryId, holder, at: now() }] };
      });
      if (!reserved.ok) return null;
      // 2. Claim the job; its new version is the lease token.
      const at = now();
      try {
        return await update(jobId, (cur) => {
          if (cur.state !== "ready") return null;
          const next = transition(cur, "claimed", at);
          return {
            ...next,
            lease: {
              holder,
              token: cur.version + 1,
              expiresAt: isoAt(options.clock() + limits.leaseSeconds * 1000),
            },
          };
        }).then(async (claimed) => {
          if (claimed.state === "claimed" && claimed.lease?.holder === holder) return claimed;
          await release(jobId);
          return null;
        });
      } catch (error) {
        await release(jobId);
        throw error;
      }
    },

    async settleNonce(nonce) {
      if (!/^[0-9a-f]{32}$/.test(nonce)) return;
      await cas<MarkerRecord>(
        `nonce-${nonce}`,
        () => ({
          schema: "comforge-dispatch-marker/v1",
          operationId: `nonce-${nonce}`,
          version: 0,
          value: { at: now() },
        }),
        (cur) =>
          cur.value.settled === true ? null : { ...cur, value: { ...cur.value, settled: true } },
      );
    },

    async nonceSettled(nonce) {
      if (!/^[0-9a-f]{32}$/.test(nonce)) return false;
      const r = (await ledger.get(`nonce-${nonce}`)) as MarkerRecord | null;
      return r?.value.settled === true;
    },

    async useNonce(nonce, detail) {
      if (!/^[0-9a-f]{32}$/.test(nonce)) return false;
      const fresh = await ledger.create({
        schema: "comforge-dispatch-marker/v1",
        operationId: `nonce-${nonce}`,
        version: 1,
        value: { ...detail, at: now() },
      });
      if (fresh) return true;
      // The same authorization for the same job again (a crash or lost race after spending it):
      // not a replay. Any other use of the nonce is.
      const used = (await ledger.get(`nonce-${nonce}`)) as MarkerRecord | null;
      return (
        !!used &&
        used.value.settled !== true &&
        Object.entries(detail).every(([k, v]) => used.value[k] === v) &&
        Object.keys(detail).length > 0
      );
    },

    async paused() {
      const c = (await ledger.get("control")) as ControlRecord | null;
      return c?.paused ?? false;
    },

    async setPaused(paused) {
      await cas("control", control, (cur) =>
        cur.paused === paused ? null : { ...cur, paused, pausedAt: paused ? now() : null },
      );
    },

    async marker(name) {
      const r = (await ledger.get(`marker-${name}`)) as MarkerRecord | null;
      return r?.value ?? null;
    },

    async setMarker(name, value) {
      await cas<MarkerRecord>(
        `marker-${name}`,
        () => ({
          schema: "comforge-dispatch-marker/v1",
          operationId: `marker-${name}`,
          version: 0,
          value: {},
        }),
        (cur) => (JSON.stringify(cur.value) === JSON.stringify(value) ? null : { ...cur, value }),
      );
    },

    async retain(retainDays) {
      const cutoff = options.clock() - retainDays * 86_400_000;
      const finished: string[] = [];
      const expired: string[] = [];
      for (const job of await list()) {
        // Only terminal states: a failed job may still be retried, so it stays indexed.
        if (!TERMINAL_STATES.includes(job.state)) continue;
        finished.push(job.operationId);
        if (Date.parse(job.updatedAt) < cutoff) expired.push(job.operationId);
      }
      let compacted = 0;
      if (file) {
        const f = file as FileLedger<StoredRecord>;
        // A finished job's current version holds its whole history; earlier versions are stubbed.
        for (const id of finished) compacted += await f.compactHistory(id);
        // The control and slot records gain a version per claim and change: stub the old ones.
        compacted += await f.compactHistory("control");
        compacted += await f.compactHistory("slots");
      }
      if (expired.length > 0)
        await cas("control", control, (cur) => ({
          ...cur,
          jobs: cur.jobs.filter((id) => !expired.includes(id)),
        }));
      return { compacted, dropped: expired.length };
    },
  };
}
