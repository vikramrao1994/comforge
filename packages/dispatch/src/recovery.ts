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

export const FAILURE_CLASSES = [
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
  "ambiguous",
] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

const CLASS_OF: Readonly<Record<Reason, FailureClass>> = {
  "authorization-missing": "permanent",
  "authorization-expired": "permanent",
  "authorization-revoked": "permanent",
  "authorization-mismatch": "permanent",
  "authorization-exhausted": "permanent",
  "authorization-replayed": "security-sensitive",
  "specification-changed": "permanent",
  "specification-closed": "permanent",
  "head-moved": "permanent",
  "review-changed": "permanent",
  "pull-request-closed": "permanent",
  fork: "security-sensitive",
  "repository-mismatch": "security-sensitive",
  superseded: "permanent",
  paused: "permanent",
  disabled: "permanent",
  "agent-unavailable": "permanent",
  "agent-unsupported-version": "permanent",
  "agent-auth-missing": "provider-unavailable",
  "agent-auth-unaccepted": "permanent",
  "agent-timeout": "transient",
  "agent-cancelled": "transient",
  "agent-exit": "transient",
  "agent-blocked": "permanent",
  "agent-no-outcome": "repairable",
  "no-change": "repairable",
  "checkout-invalid": "security-sensitive",
  "prepare-refused": "permanent",
  "prepare-failed": "ambiguous",
  "verify-failed": "repairable",
  "verify-unavailable": "transient",
  "delivery-not-authorized": "permanent",
  "delivery-refused": "permanent",
  // The work is verified; only the agent's completion result is wrong: another launch fixes it.
  "completion-invalid": "repairable",
  "delivery-incomplete": "ambiguous",
  "delivery-unverified": "ambiguous",
  "lease-lost": "ambiguous",
  "process-unknown": "ambiguous",
  "deadline-passed": "permanent",
  "cancelled-by-owner": "permanent",
  recovered: "permanent",
  "reconciled-by-owner": "permanent",
  retried: "permanent",
  "max-attempts": "permanent",
  "not-an-initiative": "permanent",
  "base-not-allowed": "permanent",
  "review-missing": "permanent",
  "review-not-actionable": "permanent",
  "queue-full": "transient",
  "bootstrap-preview": "permanent",
  known: "permanent",
  "checkout-tampered": "security-sensitive",
  "agent-settings-changed": "security-sensitive",
  "agent-usage-limit": "provider-unavailable",
  "agent-auth-lost": "provider-unavailable",
  "agent-provider-outage": "provider-unavailable",
  "agent-cooldown": "provider-unavailable",
  "auto-retry": "permanent",
  "recovery-exhausted": "permanent",
  "recovery-deadline": "permanent",
  "remote-diverged": "ambiguous",
  "remote-unreadable": "ambiguous",
  "writes-unresolved": "ambiguous",
  "isolation-unsupported": "security-sensitive",
  "ci-passing": "permanent",
  "ci-failing": "permanent",
  "ci-infrastructure": "permanent",
  "ci-unknown": "permanent",
  "follow-up-queued": "permanent",
  "follow-up-skipped": "permanent",
  "follow-up-stopped": "permanent",
  "follow-up-resumed": "permanent",
  "follow-up-expired": "permanent",
  "follow-up-exhausted": "permanent",
  "authorization-invalid": "permanent",
  "manual-takeover": "permanent",
  "manual-returned": "permanent",
  "profile-changed": "permanent",
  "command-invalid": "permanent",
  "input-missing": "permanent",
  // Other bytes than the authorized ones, or bytes no agent may be handed: a person looks.
  "input-changed": "security-sensitive",
  "input-revoked": "permanent",
  "input-unsafe": "security-sensitive",
  // The read failed before anything was started: the environment, not an unknown outcome.
  "input-unavailable": "transient",
  // Who published the specification did not match the owner's pinned policy: never retried by
  // the dispatcher, whatever the budget, because retrying cannot change the answer and because
  // an untrusted publisher is exactly the case a person should see.
  "publisher-untrusted": "security-sensitive",
  "authorization-conflict": "permanent",
  "checkout-unsafe": "security-sensitive",
  // Found before any launch: an owner fixes the configuration and retries (no launch was spent).
  "policy-unenforceable": "permanent",
  "evidence-unprotected": "permanent",
  "policy-widened": "security-sensitive",
  "preflight-failed": "permanent",
  // A person answers: never retried by itself.
  "awaiting-answer": "permanent",
  answered: "permanent",
  // 0.5.0 (issue #178): a person fixes the source, the client or the grant; never retried alone.
  "secrets-missing": "permanent",
  "secrets-refused": "security-sensitive",
  "secrets-unapproved": "permanent",
  // 0.7.0 (issue #198): a person approves the changed policy with a new grant.
  "policy-changed": "permanent",
  "policy-unbound": "permanent",
};

/**
 * The class of a job's reason. Two reasons depend on their detail: a verification that failed
 * because the lifecycle refused it (`code`) or verified another head (`problem: head`) is not
 * something another agent run repairs.
 */
export function failureClassOf(
  reason: Reason | null,
  detail: Readonly<Record<string, unknown>> | null = null,
): FailureClass {
  if (!reason) return "permanent";
  if (
    reason === "verify-failed" &&
    detail &&
    (detail.code !== undefined || detail.problem === "head")
  )
    return "permanent";
  // A read that failed before anything was started, or a delivery plan that could not be made:
  // nothing was written, so it is the environment, not an unknown outcome.
  if (reason === "prepare-failed" && detail?.step === "recheck") return "transient";
  if (reason === "delivery-refused" && detail?.problem === "plan-failed") return "transient";
  return CLASS_OF[reason] ?? "permanent";
}

/** Where a job durably was when it last wrote: what a restart resumes from. */
export const CHECKPOINTS = [
  "claimed",
  "prepared",
  "launch-recorded",
  "process-recorded",
  "agent-exited",
  "verified",
  "delivery-started",
  "delivered",
] as const;
export type Checkpoint = (typeof CHECKPOINTS)[number];

/**
 * What the next automatic step is:
 * - `launch`: start an agent again in the same checkout, with a continuation prompt (the work
 *   so far stays: nothing is reset, discarded or committed by the dispatcher);
 * - `verify`: the agent finished and committed; only verification and delivery remain;
 * - `deliver`: verification passed at this head; resume the lifecycle's own idempotent delivery;
 * - `none`: nothing automatic; an owner command (`retry`, `recover`) decides.
 */
export const RECOVERY_ACTIONS = ["launch", "verify", "deliver", "none"] as const;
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
export function backoffMs(
  n: number,
  limits: Pick<RecoveryLimits, "baseSeconds" | "capSeconds" | "jitter">,
  fraction: number,
): number {
  const exp = Math.min(Math.max(n, 1) - 1, 30);
  const raw = Math.min(limits.baseSeconds * 2 ** exp, limits.capSeconds) * 1000;
  const f = Math.min(Math.max(fraction, 0), 0.999_999);
  const spread = raw * limits.jitter * (2 * f - 1);
  return Math.max(1000, Math.round(Math.min(raw + spread, limits.capSeconds * 1000)));
}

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
export function planRecovery(
  input: RecoveryInput,
  limits: RecoveryLimits,
  fraction: number,
): RecoveryState | null {
  if (!input.reason) return null;
  const cls = failureClassOf(input.reason, input.detail);
  const since = input.previous?.since ?? new Date(input.now).toISOString();
  const automatic = input.previous?.automatic ?? 0;
  const base: RecoveryState = {
    class: cls,
    reason: input.reason,
    action: "none",
    automatic,
    since,
    nextRetryAt: null,
    stopped: null,
    candidateHead: input.head,
    remote: input.previous?.remote ?? null,
    verification: input.previous?.verification ?? null,
    agent: input.previous?.agent ?? null,
  };
  if (!limits.enabled) return base;
  if (cls === "permanent" || cls === "security-sensitive" || cls === "ambiguous") return base;
  if (input.state !== "blocked" && input.state !== "failed") return base;
  if (automatic >= limits.maxAutomatic) return { ...base, stopped: "recovery-exhausted" };
  if (input.now - Date.parse(since) >= limits.giveUpAfterHours * 3_600_000)
    return { ...base, stopped: "recovery-deadline" };
  // What remains decides the step: a verification that could not run needs no new launch.
  let action: RecoveryAction = "launch";
  if (input.reason === "verify-unavailable") action = "verify";
  if (input.reason === "agent-no-outcome" && !input.delivers) action = "verify";
  if (input.reason === "delivery-refused") action = "deliver";
  if (input.reason === "prepare-failed" && input.resumeAction && input.resumeAction !== "none")
    action = input.resumeAction;
  if (action === "launch") {
    if (input.attempts >= input.maxAttempts) return { ...base, stopped: "max-attempts" };
    if (input.launchesLeft <= 0) return { ...base, stopped: "authorization-exhausted" };
  }
  const wait =
    cls === "provider-unavailable" && !input.alternateAgent
      ? Math.max(limits.providerCooldownSeconds * 1000, backoffMs(automatic + 1, limits, fraction))
      : backoffMs(automatic + 1, limits, fraction);
  return { ...base, action, nextRetryAt: new Date(input.now + wait).toISOString() };
}
