/**
 * The presentation projection: what each screen says, derived only from what the dispatcher
 * recorded and from what the person is doing in the window right now. Pure functions over typed
 * inputs, tested as truth tables (ui/test/presentation.test.ts); components render them and own no
 * wording of their own. Nothing here invents a transition, a percentage, a success or an absence:
 * what this window cannot know is said to be unknown.
 *
 * Two kinds of state never mix. Authoritative state is the engine's record (a job's `state`, its
 * `reason`, its intervention). Local state is the window's own (a request in flight, a review
 * opened at a binding). Local state can say "waiting for the dispatcher"; only a record can say
 * "done".
 */
import { isActive, jobLabel, type Label } from "./model.ts";
import { explain, type Reason } from "./reasons.ts";
import type { Intervention, JobSummary, RuntimeState, StatusResult } from "./types.ts";

// ── A job's canonical status ─────────────────────────────────────────────────────────────

/** Where a job stands for the person: one of six, each with its own place on the screen. */
export type Phase = "needs-you" | "active" | "waiting" | "done" | "stopped" | "unknown";

/** The one primary action a job offers now, if any. Everything else is secondary. */
export type PrimaryAction =
  | { kind: "review-approval"; label: string }
  | { kind: "answer"; label: string }
  | { kind: "retry"; label: string }
  | { kind: "reconcile"; label: string }
  | { kind: "open-pull-request"; label: string; number: number };

export interface JobStatus {
  /** The short label a list shows (the badge). */
  label: Label;
  phase: Phase;
  /** What is happening, in one sentence. */
  headline: string;
  /** Why, in words, with the exact code kept apart for the details. */
  reason: Reason | null;
  code: string | null;
  /** What the person can do next, if anything. */
  next: string | null;
  action: PrimaryAction | null;
}

const FINISHED_CLEANUP = new Set(["cleaned", "skipped"]);
const cleanupOf = (job: JobSummary): string | null =>
  typeof job.cleanup === "string" ? job.cleanup : (job.cleanup?.state ?? null);

/** A pull request is open and waiting for the owner (merging is theirs, never this app's). */
export const awaitingReview = (job: JobSummary) =>
  job.state === "completed" &&
  job.pullRequest !== null &&
  !FINISHED_CLEANUP.has(cleanupOf(job) ?? "") &&
  cleanupOf(job) !== "merged";

/** Finished: the dispatcher has nothing left to do and nothing waits on the person. */
export function isFinished(job: JobSummary): boolean {
  if (job.state === "cancelled" || job.state === "superseded") return true;
  if (job.state !== "completed") return false;
  return !awaitingReview(job);
}

/** Told of a record that could not be read (health.ts notes it); this module itself does nothing with it. */
let unreadable: (error: unknown) => void = () => {};
export const onUnreadable = (tell: (error: unknown) => void) => {
  unreadable = tell;
};

/**
 * What the record proves about a job's latest launch (issue #227, R2). The dispatcher writes the
 * state `running`, the runner's name, the attempt with its `startedAt` and the spent launch in one
 * step before it spawns the process: none of them says that an agent started. Two things do, and are
 * written after the spawn: the checkpoint `process-recorded`, and an attempt whose phase is
 * `running`, or `exited` without a failed spawn. None of them says that the agent took the work in.
 */
export type LaunchProof = "none" | "recorded" | "started" | "not-started";
interface LaunchAttempt {
  n?: number;
  phase?: string;
  started?: boolean;
  exit?: { code?: number | null } | null;
  outcome?: unknown;
}
/** Reached once the attempt is closed, or without one: a job can be verified with no launch at all. */
const AFTER_ATTEMPT = new Set(["agent-exited", "verified", "delivery-started", "delivered"]);
/** A job that is recorded as running, with no proof that an agent started. */
export const START_UNCONFIRMED: Label = { text: "Start not confirmed", tone: "neutral" };
/** The latest attempt by its number, whatever order the record gives them in. */
export const latestAttempt = <A extends LaunchAttempt>(attempts: readonly A[]): A | undefined =>
  attempts.reduce<A | undefined>((a, b) => (a && (a.n ?? 0) > (b.n ?? 0) ? a : b), undefined);
export function launchProof(
  job: Pick<JobSummary, "attempts" | "checkpoint"> & Partial<Pick<JobSummary, "launches">>,
  attempts: readonly LaunchAttempt[] = [],
): LaunchProof {
  const last = latestAttempt(attempts);
  // A record that ends before the attempt the queue counts is about an earlier one: it proves nothing.
  if (last && (last.n ?? attempts.length) >= (job.attempts ?? 0)) {
    if (last.started === false) return "not-started";
    if (last.phase === "running" || last.phase === "exited") return "started";
    if (!last.phase && (last.outcome || typeof last.exit?.code === "number")) return "started";
  }
  if (!last && !(job.attempts > 0)) return "none";
  // The checkpoint is about the attempt the summary counts: a newer one of the record has its own.
  if (last && (last.n ?? attempts.length) > job.attempts) return "recorded";
  if (job.checkpoint === "process-recorded") return "started";
  // The latest attempt is closed, and a failed spawn is not counted: where none is missing, it ran.
  if (AFTER_ATTEMPT.has(job.checkpoint ?? "") && (job.launches?.started ?? -1) >= job.attempts)
    return "started";
  return "recorded";
}

/**
 * What a job's record says. Issue #214: one record this version cannot read costs its own row,
 * never the window: it is said to be unknown, which is what it is.
 */
export function jobStatus(job: JobSummary, attempts: readonly LaunchAttempt[] = []): JobStatus {
  try {
    return readStatus(job, attempts);
  } catch (error) {
    unreadable(error);
    return {
      label: { text: "Record not readable", tone: "warn" },
      phase: "unknown",
      headline:
        "This version of Studio could not read this job's record. The job itself is not affected.",
      reason: null,
      code: null,
      next: "Read it with `comforge dispatch inspect`, or update Studio.",
      action: null,
    };
  }
}

function readStatus(job: JobSummary, attempts: readonly LaunchAttempt[]): JobStatus {
  const label = jobLabel(job);
  const why = explain(job.reason);
  const status = (
    phase: Phase,
    headline: string,
    action: PrimaryAction | null = null,
    next: string | null = why?.next ?? null,
  ): JobStatus => ({ label, phase, headline, reason: why, code: job.reason, next, action });

  /** Issue #216: the checkout is the person's until they return it; no control of ours is next. */
  const byHand = () => status("needs-you", "You are continuing this job in your own terminal.");

  if (job.cancelRequested && (isActive(job) || job.state === "uncertain"))
    return status(
      "waiting",
      "Cancellation requested. The job is cancelled only when the dispatcher confirms it.",
      null,
      null,
    );
  if (job.intervention?.state === "pending")
    return status(
      "needs-you",
      job.intervention.kind === "permission"
        ? "The agent asks for a permission and is waiting."
        : "The agent asked a question and is waiting for your answer.",
      { kind: "answer", label: "Answer" },
      "Answer it, or stop the job.",
    );
  switch (job.state) {
    case "discovered":
      return status("needs-you", "Found on GitHub and not authorized yet.", {
        kind: "review-approval",
        label: "Review approval",
      });
    case "awaiting_authorization":
      return job.reason === "authorization-expired"
        ? status("needs-you", "The authorization expired before the work could use it.", {
            kind: "review-approval",
            label: "Review approval",
          })
        : status(
            "needs-you",
            "Waiting for your approval.",
            { kind: "review-approval", label: "Review approval" },
            "Review its scope and authorize it, or leave it.",
          );
    case "ready":
      return status(
        "waiting",
        "Authorized. Waiting for the dispatcher to start it.",
        null,
        "Nothing to do: it starts when the runtime picks it up.",
      );
    case "claimed":
    case "preparing":
      return status("active", "Preparing the checkout.", null, null);
    case "running": {
      const proof = launchProof(job, attempts);
      if (proof === "started")
        return status(
          "active",
          latestAttempt(attempts)?.phase === "exited"
            ? "The agent's process ended. Its result is being read."
            : "The agent is working.",
          null,
          null,
        );
      return {
        ...status(
          "active",
          proof === "not-started"
            ? "The agent could not be started. No process ran."
            : proof === "none"
              ? "The queue says running, and no launch is recorded."
              : "The dispatcher recorded a launch. No agent process is recorded yet.",
          null,
          null,
        ),
        label: START_UNCONFIRMED,
      };
    }
    case "verifying":
      return status(
        "active",
        "Running the repository's validation on the agent's work.",
        null,
        null,
      );
    case "delivering":
      return status("active", "Delivering the verified work.", null, null);
    case "completed": {
      const cleanup = cleanupOf(job);
      if (cleanup === "cleaned") return status("done", "Completed and cleaned up.", null, null);
      if (checksNeedYou(job))
        return status(
          "needs-you",
          job.ci?.verdict === "failing"
            ? `Pull request #${job.pullRequest} failed its checks: ${job.ci.actionable.join(", ") || "a check"}.`
            : `Pull request #${job.pullRequest}: its checks did not pass (${job.ci?.verdict}).`,
          {
            kind: "open-pull-request",
            label: "Open PR",
            number: job.pullRequest as number,
          },
          job.followUp && !job.followUp.stopped
            ? "A correction runs only within your follow-up budget, when this repository allows it."
            : "Look at the checks on GitHub. A correction needs a trusted review or your follow-up budget.",
        );
      if (awaitingReview(job))
        return status(
          "needs-you",
          `Pull request #${job.pullRequest} is open for your review.`,
          {
            kind: "open-pull-request",
            label: "Open PR",
            number: job.pullRequest as number,
          },
          "Review and merge it on GitHub; nothing here merges.",
        );
      return status("done", "Completed.", null, null);
    }
    case "blocked": {
      if (job.manual?.state === "active") return byHand();
      // Issue #206 R3: the precise cause, not "blocked": a launch refused before it started names
      // what was missing, and says that no launch was used; a changed policy needs a new approval.
      const remedy =
        typeof job.preflight?.remediation === "string" ? job.preflight.remediation : "";
      if (job.reason === "policy-changed" || job.reason === "policy-unbound")
        return status(
          "stopped",
          "Needs a new approval: the repository's policy is not the one approved.",
          { kind: "review-approval", label: "Review approval" },
          "Review what is in force now and approve again; the old approval is never widened.",
        );
      if (job.reason === "preflight-failed" && remedy)
        return status(
          "stopped",
          `Not started: ${remedy.replace(/^./, (c) => c.toUpperCase())}`,
          { kind: "retry", label: "Retry" },
          "No launch was used. Fix it (Repository › Readiness names every blocker), then retry: the approval stays as it was.",
        );
      return status("stopped", "Stopped before it could continue.", {
        kind: "retry",
        label: "Retry",
      });
    }
    case "failed":
      if (job.manual?.state === "active") return byHand();
      return status("stopped", "Failed.", { kind: "retry", label: "Retry" });
    case "uncertain":
      return status(
        "stopped",
        "The outcome of the last step is unknown.",
        { kind: "reconcile", label: "Reconcile" },
        why?.next ?? "Reconcile the job to read back what actually happened. Nothing is rerun.",
      );
    case "cancelled":
      return status("done", "Cancelled.", null, null);
    case "superseded":
      return status("done", "Replaced by a newer revision of the issue.", null, null);
    default:
      return status("unknown", `In a state this version does not know: ${job.state}.`, null, null);
  }
}

// ── The inbox ────────────────────────────────────────────────────────────────────────────

/**
 * Inbox categories, most urgent first: a decision only the owner can make, an agent waiting on an
 * answer, a stopped job, a pull request waiting for review. The first three are also what the
 * native side may notify about (src-tauri: approval, question, blocked).
 */
export type InboxCategory = "approval" | "question" | "blocked" | "checks" | "review";
const RANK: Record<InboxCategory, number> = {
  approval: 0,
  question: 1,
  blocked: 2,
  checks: 3,
  review: 4,
};

/**
 * dispatch 0.7.0+: a delivered pull request whose checks did not pass, with no follow-up round
 * of its own running for that head. A round that runs, or is queued, shows as its own job.
 */
export function checksNeedYou(job: JobSummary, jobs: readonly JobSummary[] = []): boolean {
  const v = job.ci?.verdict;
  if (job.state !== "completed" || !v || !["failing", "infrastructure", "unknown"].includes(v))
    return false;
  return !roundRunning(job, jobs, job.ci?.head ?? null);
}

/**
 * A follow-up round of `job`'s budget that is not finished (queued, running, or waiting on the
 * owner), for `head` when given. While one runs, the pull request is being corrected: it is not
 * yet the owner's to review.
 */
export function roundRunning(
  job: JobSummary,
  jobs: readonly JobSummary[],
  head: string | null = null,
): boolean {
  const root = job.followUpOf?.root ?? job.jobId;
  return jobs.some(
    (j) =>
      j.jobId !== job.jobId &&
      j.followUpOf?.root === root &&
      (head === null || j.reviewedHead === head) &&
      !["cancelled", "superseded", "completed"].includes(j.state),
  );
}

export interface InboxItem {
  job: JobSummary;
  category: InboxCategory;
  status: JobStatus;
  /** When the person's chance to act ends, if the record says (a question's or a grant's expiry). */
  expiresAt: string | null;
}

export function inboxCategory(
  job: JobSummary,
  jobs: readonly JobSummary[] = [],
): InboxCategory | null {
  // A pending question supersedes every other reason on the same job: one row per job.
  if (job.intervention?.state === "pending") return "question";
  if (job.state === "awaiting_authorization" || job.state === "discovered") return "approval";
  if (job.state === "blocked" || job.state === "failed" || job.state === "uncertain")
    return "blocked";
  if (checksNeedYou(job, jobs)) return "checks";
  if (awaitingReview(job) && !roundRunning(job, jobs)) return "review";
  return null;
}

/**
 * One actionable row per job, most urgent category first; inside a category, the soonest expiry
 * first (a question that runs out), then the newest change, then the job id, so the order is
 * stable from one refresh to the next.
 */
/**
 * Issue #208: a job's phase as the overview counts it: in the inbox, it needs the person
 * (whatever else its status says); otherwise its status's phase. One job, one phase.
 */
export function phaseOf(job: JobSummary, jobs: readonly JobSummary[] = []): Phase {
  return inboxCategory(job, jobs) ? "needs-you" : jobStatus(job).phase;
}

export function inbox(jobs: readonly JobSummary[]): InboxItem[] {
  const out: InboxItem[] = [];
  for (const job of jobs) {
    const category = inboxCategory(job, jobs);
    if (!category) continue;
    const expiresAt =
      category === "question"
        ? (job.intervention?.expiresAt ?? null)
        : (job.authorization?.expiresAt ?? null);
    out.push({ job, category, status: jobStatus(job), expiresAt });
  }
  return out.sort(
    (a, b) =>
      RANK[a.category] - RANK[b.category] ||
      (a.expiresAt ?? "\uffff").localeCompare(b.expiresAt ?? "\uffff") ||
      b.job.updatedAt.localeCompare(a.job.updatedAt) ||
      a.job.jobId.localeCompare(b.job.jobId),
  );
}

// ── The status strip ─────────────────────────────────────────────────────────────────────

export interface Strip {
  runtime: Label;
  /** "heartbeat 3 s ago", or what is known instead. */
  heartbeat: string;
  heartbeatStale: boolean;
  needsYou: number;
  /** Active includes jobs authorized and queued, so it is called active, not running. */
  active: number;
  /** Approvals and questions: what only the owner can decide. */
  decisions: number;
}

export function ageText(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "no heartbeat";
  if (seconds < 60) return `heartbeat ${Math.max(0, Math.round(seconds))} s ago`;
  if (seconds < 3600) return `heartbeat ${Math.round(seconds / 60)} min ago`;
  return `heartbeat ${Math.round(seconds / 3600)} h ago`;
}

export function strip(
  runtime: RuntimeState | null,
  status: StatusResult | null,
  runtimeLabel: Label,
): Strip {
  const jobs = status?.jobs ?? [];
  const items = inbox(jobs);
  const heartbeat = runtime?.heartbeat ?? status?.heartbeat ?? null;
  return {
    runtime: runtimeLabel,
    heartbeat: ageText(heartbeat?.ageSeconds),
    heartbeatStale: heartbeat?.stale === true,
    needsYou: items.length,
    active: jobs.filter((j) => isActive(j) || j.state === "ready").length,
    decisions: items.filter((i) => i.category === "approval" || i.category === "question").length,
  };
}

// ── Freshness of what is shown ───────────────────────────────────────────────────────────

export type Freshness = "loading" | "fresh" | "stale";

/** Whether the queue was ever read, and whether the last read succeeded. */
export function freshness(read: { status: StatusResult | null; stale: boolean }): Freshness {
  if (!read.status) return "loading";
  return read.stale ? "stale" : "fresh";
}

/**
 * What an empty inbox may say. "Nothing needs you" is said only when the last read succeeded:
 * a queue that could not be read never looks empty.
 */
export function emptyInbox(f: Freshness, configured: boolean): { title: string; body: string } {
  if (!configured)
    return {
      title: "Nothing to show yet",
      body: "Finish the setup, and work that needs you appears here.",
    };
  if (f === "loading") return { title: "Reading the queue…", body: "" };
  if (f === "stale")
    return {
      title: "Not known right now",
      body: "Nothing needed you at the last successful read, but the queue could not be read since. This is not shown as empty.",
    };
  return { title: "Nothing needs you", body: "Approvals, questions and stopped jobs appear here." };
}

// ── Jobs list ────────────────────────────────────────────────────────────────────────────

export type JobScope = "open" | "finished" | "all";
export interface JobFilter {
  scope: JobScope;
  query: string;
  /** Issue #208: from an overview card: one repository, one phase. */
  repository?: string | null;
  phase?: Phase | null;
  /** How many rows the list shows (a page at a time). */
  limit?: number;
}

export function filterJobs(jobs: readonly JobSummary[], filter: JobFilter): JobSummary[] {
  const q = filter.query.trim().toLowerCase();
  return [...jobs]
    .filter((j) =>
      filter.scope === "all" ? true : filter.scope === "finished" ? isFinished(j) : !isFinished(j),
    )
    .filter((j) => !filter.repository || j.repository === filter.repository)
    .filter((j) => !filter.phase || phaseOf(j, jobs) === filter.phase)
    .filter(
      (j) =>
        !q ||
        `${j.repository} ${j.ticket ?? ""} #${j.issue ?? ""} ${j.reason ?? ""} ${j.state}`
          .toLowerCase()
          .includes(q),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.jobId.localeCompare(b.jobId));
}

export const scopeCounts = (jobs: readonly JobSummary[]) => ({
  open: jobs.filter((j) => !isFinished(j)).length,
  finished: jobs.filter(isFinished).length,
  all: jobs.length,
});

// ── Lifecycle rail ───────────────────────────────────────────────────────────────────────

// ── Delivery evidence ────────────────────────────────────────────────────────────────────

/** What the dispatcher's own record says about delivery (`inspect`'s job record, read loosely). */
export interface DeliveryRecord {
  head?: string | null;
  verifiedHead?: string | null;
  pullRequest?: number | null;
  delivery?: { mode?: string; result?: string } | null;
}

export type DeliveryState =
  | "not-yet"
  | "published"
  | "recorded-unconfirmed"
  | "unknown"
  | "refused-before-write"
  | "left-to-owner";

export interface DeliveryEvidence {
  state: DeliveryState;
  text: string;
  pullRequest: number | null;
  /** The head the record names for this delivery (verified head first), full, never shortened here. */
  head: string | null;
}

const UNCONFIRMED = new Set(["delivery-incomplete", "delivery-unverified"]);

/**
 * Delivery as the record evidences it. A pull request the record names while delivery is not
 * confirmed is shown as exactly that, never as completed and never as something to send again.
 * When the record names none but delivery may have written, a pull request is unknown, not absent:
 * this window reads only the dispatcher's record and does not look anything up on GitHub.
 */
export function deliveryEvidence(job: JobSummary, record: DeliveryRecord | null): DeliveryEvidence {
  const pullRequest = record?.pullRequest ?? job.pullRequest ?? null;
  const head = record?.verifiedHead ?? record?.head ?? null;
  const result = record?.delivery?.result ?? null;
  const unconfirmed = UNCONFIRMED.has(job.reason ?? "") || result === "incomplete";
  if (result === "left-to-owner")
    return {
      state: "left-to-owner",
      text: "Delivery was left to you: the verified work stays in the job's checkout, and no pull request is opened.",
      pullRequest,
      head,
    };
  if (pullRequest !== null && unconfirmed)
    return {
      state: "recorded-unconfirmed",
      text: `Pull request #${pullRequest} is recorded at the reported head · delivery not confirmed.`,
      pullRequest,
      head,
    };
  if (pullRequest !== null && (result === "complete" || job.state === "completed"))
    return {
      state: "published",
      text: `Pull request #${pullRequest} was published.`,
      pullRequest,
      head,
    };
  if (unconfirmed || (job.state === "uncertain" && job.reason?.startsWith("delivery")))
    return {
      state: "unknown",
      text: "Whether a pull request was opened is unknown. The dispatcher records none, and this window does not look it up on GitHub. Reconcile to read back what happened; nothing is sent again.",
      pullRequest: null,
      head,
    };
  if (job.reason === "delivery-refused")
    return {
      state: "refused-before-write",
      text: "Verification passed, then delivery was refused before it wrote anything. A retry delivers again without a new launch.",
      pullRequest,
      head,
    };
  return { state: "not-yet", text: "No pull request is recorded for this job.", pullRequest, head };
}

// ── Launch budget ────────────────────────────────────────────────────────────────────────

/** "1 of 3 launches used", shown before anything that may spend one. */
export function launchBudget(job: JobSummary): { text: string; exhausted: boolean } | null {
  const l = job.launches;
  if (!l) return null;
  const exhausted = l.remaining <= 0;
  return {
    text: `${l.used} of ${l.authorized} launch${l.authorized === 1 ? "" : "es"} used${exhausted ? " · none left" : ""}`,
    exhausted,
  };
}

// ── A question ───────────────────────────────────────────────────────────────────────────

/**
 * Local: `open` (being answered), `submitting` (the answer is in flight), `sent` (the dispatcher
 * accepted it and its record has not changed yet). Authoritative: `answered`, `expired`,
 * `superseded` (a newer question replaced the one being answered, or it was withdrawn).
 */
export type QuestionState =
  | "none"
  | "open"
  | "submitting"
  | "sent"
  | "answered"
  | "expired"
  | "superseded";

export function questionState(
  intervention: Intervention | null,
  local: { answering: string | null; submitting: boolean; sent: boolean; now: number },
): QuestionState {
  // The dispatcher accepted the answer (the control's own result) and the request is gone: answered.
  if (!intervention) return local.sent ? "answered" : local.answering ? "superseded" : "none";
  if (local.answering && intervention.requestId !== local.answering) return "superseded";
  if (intervention.state === "pending") {
    if (local.submitting) return "submitting";
    if (local.sent) return "sent";
    if (intervention.expiresAt && Date.parse(intervention.expiresAt) <= local.now) return "expired";
    return "open";
  }
  if (intervention.state === "answered" || intervention.answered) return "answered";
  if (intervention.state === "expired") return "expired";
  return local.answering ? "superseded" : "none";
}

// ── An approval under review ─────────────────────────────────────────────────────────────

/**
 * `review`: the binding shown is the job's current one. `pending`: the person is confirming it in
 * the native dialog, or the answer has not come back. `stale`: the job's binding or state changed
 * while the review was open, so what is shown is no longer what would be authorized. `applied`:
 * the record says the job is authorized. `closed`: the job is gone or no longer authorizable.
 */
export type ReviewState = "loading" | "review" | "pending" | "stale" | "applied" | "closed";

export function reviewState(input: {
  job: JobSummary | null;
  /** The digest or head the screen shows (read when it opened). */
  shown: string | null;
  /** The digest or head the latest read reports. */
  current: string | null;
  pending: boolean;
}): ReviewState {
  const { job } = input;
  if (!job) return "closed";
  if (job.authorized && job.state !== "awaiting_authorization") return "applied";
  if (job.state !== "awaiting_authorization" && job.state !== "discovered") return "closed";
  if (input.pending) return "pending";
  if (!input.shown) return "loading";
  if (input.current && input.current !== input.shown) return "stale";
  return "review";
}

// ── The runtime ──────────────────────────────────────────────────────────────────────────

export type RuntimeAction = "start" | "pause" | "resume" | "drain" | "cancel" | "setup";

/** What can be done to the runtime from its state; each is one native call. */
export function runtimeActions(state: string): RuntimeAction[] {
  switch (state) {
    case "listening":
      return ["pause", "drain", "cancel"];
    case "paused":
      return ["resume", "drain", "cancel"];
    case "starting":
      return ["drain", "cancel"];
    case "draining":
      return ["cancel"];
    case "stopped":
    case "crashed":
      return ["start"];
    case "not-configured":
      return ["setup"];
    default:
      return [];
  }
}

// ── A repository's readiness ─────────────────────────────────────────────────────────────

export interface Readiness {
  label: Label;
  /** One sentence: what the repository's own trusted setup says now. */
  detail: string;
  /** The one next step, and which tab of the repository takes it. */
  action: {
    label: string;
    tab: "overview" | "readiness" | "environment" | "capabilities" | "governance" | "automation";
    primary: boolean;
  };
}

/**
 * What a repository's offline doctor says, as one label, one sentence and one next step. The
 * trusted baseline (committed and on the base branch) and a local draft are never confused: only
 * "ready-governed" is called ready. Not yet read is "checking", never "ready"; a read that failed
 * says the folder is unavailable.
 */
export function readiness(
  onboarding: { state?: string; trustedBaseline?: { status?: string } } | null,
  problem: string | null = null,
): Readiness {
  if (problem)
    return {
      label: { text: "Folder unavailable", tone: "error" },
      detail: problem,
      action: { label: "Open", tab: "overview", primary: false },
    };
  switch (onboarding?.state) {
    case "ready-governed":
      return {
        label: { text: "Ready", tone: "ok" },
        detail: "Its trusted setup is on the base branch and verified.",
        action: { label: "Open", tab: "overview", primary: false },
      };
    case "ready-read-only":
      return {
        label: { text: "Set up · a blocker remains", tone: "warn" },
        detail: "Its setup is on the base branch, and something still blocks governed work.",
        action: { label: "Review blockers", tab: "governance", primary: true },
      };
    case "awaiting-owner-authorization":
      return {
        label: { text: "Awaiting your authorization", tone: "warn" },
        detail: "Its setup waits for the owner's authorization.",
        action: { label: "Review", tab: "governance", primary: true },
      };
    case "awaiting-trusted-baseline":
      return {
        label: { text: "Committed · not on the base branch", tone: "warn" },
        detail: "The setup is committed locally; it is trusted once it is on the base branch.",
        action: { label: "Review changes", tab: "governance", primary: true },
      };
    case "local-plan":
      return {
        label: { text: "Local draft · not committed", tone: "warn" },
        detail:
          "A setup was planned on this computer and is not committed: nothing is trusted yet.",
        action: { label: "Review changes", tab: "governance", primary: true },
      };
    case "uninitialized":
      return {
        label: { text: "Setup needed", tone: "warn" },
        detail: "Comforge is not set up in this repository.",
        action: { label: "Set up Comforge", tab: "governance", primary: true },
      };
    case undefined:
      return {
        label: { text: "Checking…", tone: "neutral" },
        detail: "Not read yet.",
        action: { label: "Open", tab: "overview", primary: false },
      };
    default:
      return {
        label: { text: String(onboarding?.state), tone: "neutral" },
        detail: `A state this version does not know: ${onboarding?.state}.`,
        action: { label: "Open", tab: "overview", primary: false },
      };
  }
}
