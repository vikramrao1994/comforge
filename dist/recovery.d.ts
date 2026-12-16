import type { JobState, Reason } from "./model.ts";
/**
 * Bounded recovery: what kind of failure a reason is, what the dispatcher may do about it by
 * itself, and when. Pure: no I/O, no clock, no randomness of its own.
 *
 * The dispatcher acts by itself only on a failure it can observe completely and whose repair is
 * inside what the owner already authorized: another launch counted against the authorization
 * and the attempt limit, or a step the lifecycle makes idempotent (verification, a delivery it
 * resumes from its recorded stages). It never acts on a permanent or security-sensitive failure,
 * and on an ambiguous one only after reading the actual state back.
 */
export declare const FAILURE_CLASSES: readonly [
/** The environment failed and may work again unchanged: a timeout, an exit, a lost lease. */
"transient", 
/** The agent stopped short of a deliverable commit: nothing committed, a dirty tree, failing checks. */
"repairable", 
/** The agent's provider refused or was unreachable: a usage limit, a lost sign-in, an outage. */
"provider-unavailable", 
/** Repeating it cannot help: the work or its authorization changed, a policy refused. */
"permanent", 
/** Something that decides what code runs changed, or an identity did not match: a person looks. */
"security-sensitive", 
/** A write or a process whose outcome is unknown: reconciled against actual state, never retried blind. */
"ambiguous"];
export type FailureClass = (typeof FAILURE_CLASSES)[number];
/**
 * The class of a job's reason. Two reasons depend on their detail: a verification that failed
 * because the lifecycle refused it (`code`) or verified another head (`problem: head`) is not
 * something another agent run repairs.
 */
export declare function failureClassOf(reason: Reason | null, detail?: Readonly<Record<string, unknown>> | null): FailureClass;
/** Where a job durably was when it last wrote: what a restart resumes from. */
export declare const CHECKPOINTS: readonly ["claimed", "prepared", "launch-recorded", "process-recorded", "agent-exited", "verified", "delivery-started", "delivered"];
export type Checkpoint = (typeof CHECKPOINTS)[number];
/**
 * What the next automatic step is:
 * - `launch`: start an agent again in the same checkout, with a continuation prompt (the work
 *   so far stays: nothing is reset, discarded or committed by the dispatcher);
 * - `verify`: the agent finished and committed; only verification and delivery remain;
 * - `deliver`: verification passed at this head; resume the lifecycle's own idempotent delivery;
 * - `none`: nothing automatic; an owner command (`retry`, `recover`) decides.
 */
export declare const RECOVERY_ACTIONS: readonly ["launch", "verify", "deliver", "none"];
export type RecoveryAction = (typeof RECOVERY_ACTIONS)[number];
/** The recovery state a job carries (additive, optional: an older record has none). */
export interface RecoveryState {
    class: FailureClass;
    reason: Reason;
    action: RecoveryAction;
    /** Automatic recoveries started so far for this job (all kinds). */
    automatic: number;
    /** When the first failure of this run of recoveries happened: the deadline counts from it. */
    since: string;
    nextRetryAt: string | null;
    /** Why nothing automatic follows, when `action` is `none` after a recoverable class. */
    stopped: Reason | null;
    /** The head a verification or delivery is resumed at: never another one. */
    candidateHead: string | null;
    /** The remote as last read back (identifiers only). */
    remote: {
        relation: RemoteRelation;
        head: string | null;
        pullRequest: number | null;
        pullRequestHead: string | null;
    } | null;
    /** The last verification result at `candidateHead`, for a continuation. */
    verification: "PASS" | "FAIL" | "UNAVAILABLE" | null;
    /** The agent whose provider failed, when the class is `provider-unavailable`. */
    agent: string | null;
}
export type RemoteRelation = "absent" | "at-head" | "behind" | "diverged";
export interface RecoveryLimits {
    enabled: boolean;
    maxAutomatic: number;
    baseSeconds: number;
    capSeconds: number;
    jitter: number;
    giveUpAfterHours: number;
    providerCooldownSeconds: number;
}
/**
 * Capped exponential backoff with jitter: `base * 2^(n-1)`, at most `cap`, spread by up to
 * `±jitter` of itself. `fraction` is a number in [0, 1) the caller draws. Never below a second.
 */
export declare function backoffMs(n: number, limits: Pick<RecoveryLimits, "baseSeconds" | "capSeconds" | "jitter">, fraction: number): number;
export interface RecoveryInput {
    state: JobState;
    reason: Reason | null;
    detail: Readonly<Record<string, unknown>> | null;
    /** Agent launches so far, the attempt limit and the launches the authorization still covers. */
    attempts: number;
    maxAttempts: number;
    launchesLeft: number;
    /** A valid outcome with a completion result is on record for the head (needed to deliver). */
    hasCompletion: boolean;
    /** The authorization allows a delivery at all. */
    delivers: boolean;
    previous: RecoveryState | null;
    head: string | null;
    now: number;
    /** The step that was running when a read failed: resumed as it was, not restarted. */
    resumeAction?: RecoveryAction;
    /** Another authorized agent can take the job now (a provider failure need not wait). */
    alternateAgent?: boolean;
}
/**
 * The plan after a failure. `none` with `stopped` set means the class was recoverable but a
 * budget ended it: the job stays where it is for the owner.
 */
export declare function planRecovery(input: RecoveryInput, limits: RecoveryLimits, fraction: number): RecoveryState | null;
