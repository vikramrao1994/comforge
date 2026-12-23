import type { Ledger, LedgerRecord } from "@comforge/ledger";
import type { ProviderFailure } from "./agents/adapter.ts";
import type { AcceptedAuthorization } from "./authorization.ts";
import { type AgentOutcome, type Candidate, type JobState, type Reason, SCHEMAS } from "./model.ts";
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
    process: {
        pid: number;
        startToken: string | null;
    } | null;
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
export declare const startedAttempts: (j: {
    attempts: readonly Attempt[];
}) => number;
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
export declare const CLEANUP_STATES: readonly ["awaiting-merge", "eligible", "awaiting-authorization", "cleaning", "cleaned", "skipped", "blocked", "failed"];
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
    lease: {
        holder: string;
        token: number;
        expiresAt: string;
    } | null;
    /** Set by an owner's `cancel` while the job is active; the holder stops at its next check. */
    cancelRequested: boolean;
    attempts: Attempt[];
    initiative: string | null;
    checkout: string | null;
    head: string | null;
    pullRequest: number | null;
    delivery: {
        mode: string;
        result: "complete" | "incomplete" | "left-to-owner";
    } | null;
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
    inputs?: {
        digest: string;
        staged: number;
        missing: number;
    } | null;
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
    holdings: {
        jobId: string;
        repositoryId: number;
        holder: string;
        at: string;
    }[];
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
export declare class LeaseLost extends Error {
    readonly jobId: string;
    constructor(jobId: string);
}
export declare class StoreConflict extends Error {
    readonly reason: string;
    constructor(reason: string, message: string);
}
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
    record(candidate: Candidate, options: {
        priority: number;
        deadlineHours: number;
        maxQueue: number;
    }): Promise<{
        job: JobRecord;
        created: boolean;
    }>;
    /**
     * Read-modify-CAS. With `lease`, refuses (`LeaseLost`) unless the job still carries that token.
     * `mutate` returns the next job, or `null` to write nothing.
     */
    update(jobId: string, mutate: (job: JobRecord) => JobRecord | null, options?: {
        lease?: number;
    }): Promise<JobRecord>;
    /** ready → claimed under the limits; null when the limits or a race say no. */
    claim(jobId: string, limits: {
        global: number;
        repository: number;
        leaseSeconds: number;
    }): Promise<JobRecord | null>;
    /** Makes sure the index names a job (repairs a crash between create and index). */
    index(jobId: string): Promise<void>;
    /**
     * Drops the job's concurrency entry (after it left the active states). `stale`: also an entry
     * another dispatcher process left for it (a job resolved out of `uncertain` after a restart),
     * and only while the job is neither active nor uncertain.
     */
    release(jobId: string, options?: {
        stale?: boolean;
    }): Promise<void>;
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
    retain(retainDays: number): Promise<{
        compacted: number;
        dropped: number;
    }>;
}
export declare function newHolder(pid: number): string;
export declare const isoAt: (ms: number) => string;
/** Appends an event to a job (bounded), returning the updated job. */
export declare function withEvent(job: JobRecord, at: string, event: Pick<DispatchEvent, "type"> & Partial<Pick<DispatchEvent, "attemptId" | "from" | "to" | "reasonCode" | "durationMs" | "head" | "pullRequest" | "detail">>): JobRecord;
/**
 * A state transition, checked against the state machine. A refused transition is a programming
 * error or a lost race, never silently written.
 */
export declare function transition(job: JobRecord, to: JobState, at: string, reason?: Reason | null, detail?: Record<string, string | number | boolean | null> | null): JobRecord;
/**
 * Issue #181 (3): a held job (blocked, failed, uncertain) whose blocking reason changed without a
 * move (a retry refused because its authorization can launch no more): the new reason is the
 * job's, and a transition to the same state says so, so a consumer that reads state and reason
 * from transitions shows what the job needs now. Null when nothing changes.
 */
export declare function restate(job: JobRecord, reason: Reason, at: string, detail?: Record<string, string | number | boolean | null> | null): JobRecord | null;
export declare function createDispatchStore(options: StoreOptions): DispatchStore;
export {};
