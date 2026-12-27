/**
 * One execution (a job) as stages, for the execution map and its inspector (issue #201). The map
 * is a read-only projection of what the dispatcher recorded: the queue's summary of the job, the
 * job's own events and, when read, its record (`inspect`). Pure, tested as a truth table
 * (ui/test/execution.test.ts). It never invents progress, a percentage or a success: a stage is
 * done only when the record shows it, the stage a job stopped at is named from the transition that
 * stopped it, and what this window cannot know is said to be unknown.
 *
 * The workflow (the configured template every job follows) is `WORKFLOW` below; an execution is
 * one job's actual path through it. Retries and follow-up rounds are real branches: an agent
 * attempt per launch, read from the record, never drawn from a guess.
 */
import { isActive, type Label } from "./model.ts";
import {
  awaitingReview,
  type DeliveryRecord,
  deliveryEvidence,
  jobStatus,
  latestAttempt,
  launchProof,
  START_UNCONFIRMED,
} from "./presentation.ts";
import type { DispatchEvent, JobSummary } from "./types.ts";

export type StageId =
  | "specification"
  | "authorization"
  | "agent"
  | "verification"
  | "delivery"
  | "checks"
  | "review"
  | "cleanup";

/** The configured lifecycle every job follows: what decides each stage and what authority it needs. */
export interface WorkflowStage {
  id: StageId;
  name: string;
  /** The stage in a few words, for the lane. */
  brief: string;
  /** The stage's name in a lane box: one or two short words. */
  short: string;
  /** The stage's glyph (the bundled icon set). */
  icon: string;
  /** What happens in this stage, in one sentence. */
  does: string;
  /** Who or what decides it: never this window. */
  decidedBy: string;
  /** The job states in which a job is at this stage. */
  states: readonly string[];
}

export const WORKFLOW: readonly WorkflowStage[] = [
  {
    id: "specification",
    short: "Spec",
    icon: "i-lucide-file-text",
    brief: "GitHub issue digest",
    name: "Specification",
    does: "A published specification issue is discovered on GitHub.",
    decidedBy: "the dispatcher's poll of the repository, against the specification's digest",
    states: ["discovered"],
  },
  {
    id: "authorization",
    short: "Approval",
    icon: "i-lucide-shield-check",
    brief: "Your exact grant",
    name: "Owner authorization",
    does: "The owner reviews the exact scope and authorizes it; a job without an applied authorization never starts.",
    decidedBy: "you, in a system dialog; a signed grant where the repository requires one",
    states: ["awaiting_authorization", "ready"],
  },
  {
    id: "agent",
    short: "Agent",
    icon: "i-lucide-bot",
    brief: "Governed checkout",
    name: "Agent",
    does: "The dispatcher prepares a checkout and launches the agent within the authorized launches.",
    decidedBy: "the dispatcher, within the authorization's launch budget",
    states: ["claimed", "preparing", "running"],
  },
  {
    id: "verification",
    short: "Validate",
    icon: "i-lucide-check-check",
    brief: "Exact-head checks",
    name: "Verification",
    does: "The repository's own validation runs on the agent's committed work.",
    decidedBy: "the repository's validation commands, at the exact head",
    states: ["verifying"],
  },
  {
    id: "delivery",
    short: "Delivery",
    icon: "i-lucide-git-pull-request",
    brief: "Verified pull request",
    name: "Delivery",
    does: "The verified head is pushed and a pull request is opened or updated.",
    decidedBy: "the dispatcher, only at the verified head",
    states: ["delivering"],
  },
  {
    id: "checks",
    short: "CI checks",
    icon: "i-lucide-list-checks",
    brief: "Observed on GitHub",
    name: "Pull request checks",
    does: "GitHub runs the repository's required checks on the delivered head.",
    decidedBy: "GitHub; read back by the dispatcher",
    states: [],
  },
  {
    id: "review",
    short: "Review",
    icon: "i-lucide-user-check",
    brief: "You merge",
    name: "Human review",
    does: "You review and merge the pull request on GitHub. Nothing in this application merges.",
    decidedBy: "you, on GitHub",
    states: ["completed"],
  },
  {
    id: "cleanup",
    short: "Cleanup",
    icon: "i-lucide-archive",
    brief: "After the merge",
    name: "Cleanup",
    does: "After a merge is observed, the job's checkout and branch are removed.",
    decidedBy: "the dispatcher, after the merge is observed",
    states: [],
  },
];

/** A stage's state in one execution. */
export type StageState =
  | "done"
  | "current"
  | "waiting-you"
  | "pending"
  | "failed"
  | "blocked"
  | "uncertain"
  | "stale"
  | "unknown"
  | "stopped"
  | "not-reached";

export interface StageSource {
  /** Where this stage's state comes from: a recorded event, the queue's summary, the job record. */
  kind: "event" | "queue" | "record" | "none";
  text: string;
  at: string | null;
}

/** An agent attempt, read from the job record: one per launch. */
export interface Branch {
  id: string;
  name: string;
  state: StageState;
  label: Label;
  detail: string;
  at: string | null;
  agent: string | null;
  /** The runner's id as recorded (for its identity), without the version. */
  runner: string | null;
}

export interface ExecutionStage {
  id: StageId;
  name: string;
  state: StageState;
  label: Label;
  /** What the record says about this stage, in one sentence. */
  summary: string;
  /** The exact reason code, when the job stopped here. */
  code: string | null;
  /** What may be done next, when the job is at this stage; actions stay on the job's banner. */
  next: string | null;
  source: StageSource;
  branches: Branch[];
  /** For the agent stage without attempt records: what the queue says instead. */
  historyNote?: string;
}

export interface Execution {
  stages: ExecutionStage[];
  /** Where the job is (or stopped); null when it finished. */
  at: StageId | null;
  /** "map" draws the attempts as branches; a single straight run reads as a stepper. */
  layout: "stepper" | "map";
}

/** What an attempt from `inspect` carries (read loosely: the record may be older or newer). */
export interface AttemptRecord {
  n?: number;
  agent?: string;
  agentVersion?: string | null;
  startedAt?: string;
  endedAt?: string | null;
  phase?: string;
  outcome?: { status?: string } | string | null;
  exit?: { code?: number | null; timedOut?: boolean; cancelled?: boolean } | null;
  /** dispatch 0.4.0+: false when the spawn failed (nothing ran). */
  started?: boolean;
  failure?: unknown;
}
export interface ExecutionRecord extends DeliveryRecord {
  attempts?: AttemptRecord[];
}

const LABELS: Record<StageState, Label> = {
  done: { text: "Recorded", tone: "ok" },
  current: { text: "In progress", tone: "info" },
  "waiting-you": { text: "Needs you", tone: "warn", state: "needs-input" },
  pending: { text: "Waiting", tone: "neutral" },
  failed: { text: "Failed", tone: "error" },
  blocked: { text: "Blocked", tone: "error" },
  uncertain: { text: "Outcome unknown", tone: "warn" },
  stale: { text: "Out of date", tone: "warn", state: "stale" },
  unknown: { text: "Unknown", tone: "warn" },
  stopped: { text: "Stopped here", tone: "neutral" },
  "not-reached": { text: "Not reached", tone: "neutral" },
};

/** What "done" is at each stage, in its own word: a pass is not a record, and a record is not a pass. */
const DONE: Record<StageId, string> = {
  specification: "Found",
  authorization: "Approved",
  agent: "Finished",
  // The dispatcher's own word: it also verifies for a draft with checks that the owner took on.
  verification: "Verified",
  delivery: "Delivered",
  checks: "Passed",
  review: "Merged",
  cleanup: "Cleaned up",
};

/** The stage a job state belongs to. */
export function stageOfState(state: string | undefined): StageId | null {
  if (!state) return null;
  return WORKFLOW.find((s) => s.states.includes(state))?.id ?? null;
}

const cleanupOf = (job: JobSummary): string | null =>
  typeof job.cleanup === "string" ? job.cleanup : (job.cleanup?.state ?? null);

/**
 * One recorded attempt, read against the dispatcher's own schema (`Attempt` in
 * @comforge/dispatch): `started: false` is a spawn that never ran (no launch spent);
 * `phase` is launching, running or exited; `exit` says how the process ended; `outcome` is the
 * agent's own final answer (`completed` or `blocked`). A recorded end is not a success: only an
 * outcome of `completed` says the agent finished its work, and even that is the attempt's, not
 * the job's (verification, delivery, checks and review follow). Anything else is unknown.
 */
function attemptBranch(a: AttemptRecord, i: number, last: boolean, jobState: string): Branch {
  const n = a.n ?? i + 1;
  const outcome = typeof a.outcome === "string" ? a.outcome : (a.outcome?.status ?? null);
  const active = ["running", "claimed", "preparing"].includes(jobState);
  let state: StageState;
  let detail: string;
  let text: string | null = null;
  if (a.started === false) {
    state = "blocked";
    text = "Not launched";
    detail = "The agent could not be started; no process ran and no launch was spent.";
  } else if (a.phase === "launching") {
    state = "uncertain";
    detail = "Recorded as launching: whether the agent started is not known.";
  } else if (!a.endedAt && !a.phase) {
    // `startedAt` alone is written with the launch, before the process is spawned (#227, R2).
    state = "unknown";
    detail = "The record does not say whether the agent started.";
  } else if (a.phase === "running") {
    if (last && active) {
      state = "current";
      text = "Running";
      detail = "Running now, as the dispatcher records it.";
    } else {
      state = "unknown";
      detail =
        "Recorded as running, and the job is no longer active: how it ended is not recorded.";
    }
  } else if (a.exit?.cancelled) {
    state = "stopped";
    text = "Cancelled";
    detail = "Cancelled.";
  } else if (a.exit?.timedOut) {
    state = "failed";
    text = "Timed out";
    detail = "Timed out.";
  } else if (outcome === "completed") {
    state = "done";
    text = "Finished its work";
    detail =
      "The agent reported its work complete. Verification, delivery and review are the job's next stages.";
  } else if (outcome === "blocked") {
    state = "blocked";
    text = "Agent blocked";
    detail = "The agent reported that it could not continue.";
  } else if (outcome) {
    state = "unknown";
    detail = `Ended with an outcome this version does not know (${String(outcome).slice(0, 40)}).`;
  } else if (a.failure) {
    state = "failed";
    text = "Failed";
    detail = "The agent's provider refused or failed the request.";
  } else if (a.exit && a.exit.code !== 0 && a.exit.code !== null && a.exit.code !== undefined) {
    state = "failed";
    text = "Failed";
    detail = `Ended with exit code ${a.exit.code} and no outcome.`;
  } else if (a.endedAt || a.phase === "exited") {
    state = "unknown";
    text = "Ended, no outcome";
    detail = "The process ended without an outcome: whether its work is complete is not recorded.";
  } else {
    state = "unknown";
    detail = "The record does not say how it ended.";
  }
  return {
    id: `attempt-${n}`,
    name: `Attempt ${n}`,
    state,
    label: text ? { ...LABELS[state], text } : LABELS[state],
    detail,
    at: a.endedAt ?? a.startedAt ?? null,
    agent: a.agent ? `${a.agent}${a.agentVersion ? ` ${a.agentVersion}` : ""}` : null,
    runner: a.agent ?? null,
  };
}

/** The latest event of this job that belongs to a stage. */
function eventFor(events: readonly DispatchEvent[], stage: StageId): DispatchEvent | null {
  for (const e of events) {
    // events are newest first
    if (stage === "specification" && e.type === "discovered") return e;
    if (stage === "authorization" && e.type === "authorized") return e;
    if (stage === "agent" && e.type === "attempt") return e;
    if (e.type === "transition" && stageOfState(e.to) === stage) return e;
  }
  return null;
}

/**
 * The execution of one job. `listening`: whether a dispatcher is listening now (a stage in
 * progress while none is cannot advance, and says so). `stale`: the window's last read failed.
 */
export function execution(
  job: JobSummary,
  events: readonly DispatchEvent[],
  record: ExecutionRecord | null,
  context: { listening: boolean; stale: boolean } = { listening: true, stale: false },
): Execution {
  const mine = events.filter((e) => e.jobId === job.jobId).sort((a, b) => b.sequence - a.sequence);
  const attempts = record?.attempts ?? [];
  const status = jobStatus(job, attempts);
  const proof = launchProof(job, attempts);
  const stopped = ["blocked", "failed", "uncertain"].includes(job.state);
  const ended = ["cancelled", "superseded"].includes(job.state);
  // Where a stopped job stopped: the stage of the state it left, from the transition that stopped it.
  const stopEvent =
    stopped || ended ? mine.find((e) => e.type === "transition" && e.to === job.state) : undefined;
  const stopStage: StageId | null = stopEvent ? stageOfState(stopEvent.from) : null;
  const delivery = deliveryEvidence(job, record);
  const cleanup = cleanupOf(job);
  const merged = cleanup !== null && !["awaiting-merge", "skipped"].includes(cleanup);
  // Checks count only when they are about the head the record delivered.
  const deliveredHead = record?.verifiedHead ?? record?.head ?? null;
  const headMatches = !job.ci || !deliveredHead || job.ci.head === deliveredHead;

  const reached: Record<StageId, boolean> = {
    specification: true,
    authorization:
      job.authorized ||
      ["ready", "claimed", "preparing", "running", "verifying", "delivering", "completed"].includes(
        job.state,
      ),
    // The agent stage is behind the job only once its state moved past it (verification or
    // later), or it stopped at a later stage: attempts alone say an agent ran, not that it finished.
    agent: false,
    verification:
      ["delivering", "completed"].includes(job.state) ||
      // Stopped while delivering: delivery is entered only after verification passed.
      ((stopped || ended) && stopStage === "delivery"),
    delivery: delivery.state === "published" || delivery.state === "left-to-owner",
    // Passing on the delivered head only: a stale read, or checks about another head, never are.
    checks: job.ci
      ? job.ci.verdict === "passing" && job.ci.complete && job.ci.state !== "stale" && headMatches
      : false,
    review: merged,
    cleanup: cleanup === "cleaned",
  };

  reached.agent =
    ["verifying", "delivering", "completed"].includes(job.state) ||
    ((stopped || ended) && (stopStage === "verification" || stopStage === "delivery"));

  // For a stop whose transition was not read: the stage its reason names, else the first stage
  // the record does not show.
  const reason = job.reason ?? "";
  const byReason: StageId | null = /^(preflight|launch|agent|attempt|checkout|prepare)/.test(reason)
    ? "agent"
    : /^(verify|verification|validation)/.test(reason)
      ? "verification"
      : /^delivery/.test(reason)
        ? "delivery"
        : /^authorization/.test(reason)
          ? "authorization"
          : null;
  const firstOpen =
    byReason ?? WORKFLOW.find((s) => !reached[s.id] && (s.id !== "checks" || job.ci))?.id ?? null;
  const inferred = (stopped || ended) && !stopStage;
  // The stage the job is at now, while it moves.
  let at: StageId | null = null;
  if (job.state === "discovered" || job.state === "awaiting_authorization") at = "authorization";
  else if (job.state === "ready" || isActive(job))
    at = stageOfState(job.state === "ready" ? "claimed" : job.state);
  else if (stopped) at = stopStage ?? firstOpen;
  else if (job.state === "completed") {
    if (merged && cleanup !== "cleaned") at = "cleanup";
    else if (job.ci && !reached.checks && delivery.state === "published") at = "checks";
    else if (awaitingReview(job)) at = "review";
  }

  const stages: ExecutionStage[] = WORKFLOW.filter(
    (w) => w.id !== "checks" || job.ci || job.state === "completed",
  ).map((w) => {
    const event = eventFor(mine, w.id);
    let state: StageState = reached[w.id] ? "done" : "not-reached";
    let summary = "";
    let code: string | null = null;
    let next: string | null = null;
    let source: StageSource = event
      ? {
          kind: "event",
          text: `${event.type === "transition" ? `${event.from ?? "?"} → ${event.to ?? "?"}` : event.type} (event ${event.sequence})`,
          at: event.at,
        }
      : { kind: "none", text: "No event read for this stage", at: null };

    switch (w.id) {
      case "specification":
        summary = job.issue
          ? `Issue #${job.issue}${job.ticket ? ` (${job.ticket})` : ""} in ${job.repository}.`
          : `In ${job.repository}.`;
        if (!event) source = { kind: "queue", text: "The queue's record of the job", at: null };
        break;
      case "authorization":
        if (reached.authorization)
          summary = job.authorization
            ? `Applied (${job.authorization.source}); expires ${job.authorization.expiresAt}.`
            : "Applied.";
        else if (job.reason === "authorization-expired") {
          state = "blocked";
          summary = "The authorization expired before the work could use it.";
        } else if (
          ["discovered", "awaiting_authorization"].includes(job.state) ||
          (ended && (stopStage ?? "authorization") === "authorization")
        ) {
          state = "waiting-you";
          summary = "Waiting for your approval. Nothing starts without it.";
        } else {
          // The job went on, and the queue no longer shows the authorization it went on under.
          state = "unknown";
          summary = "The record no longer shows the authorization this job went on under.";
        }
        if (!event && job.authorization)
          source = { kind: "queue", text: "The queue's authorization summary", at: null };
        break;
      case "agent":
        summary =
          job.attempts === 0 && attempts.length === 0
            ? "No agent was launched."
            : job.attempts > 0
              ? `${job.attempts} attempt${job.attempts === 1 ? "" : "s"}${job.agent ? ` · ${job.agent}` : ""}.`
              : "Not started.";
        if (job.state === "running" && proof !== "started")
          summary = `${status.headline} ${summary}`;
        if (job.launches)
          summary += ` ${job.launches.used} of ${job.launches.authorized} launches used.`;
        if (!event && attempts.length)
          source = {
            kind: "record",
            text: "The job record's attempts",
            at: attempts.at(-1)?.startedAt ?? null,
          };
        break;
      case "verification":
        summary = reached.verification
          ? "The dispatcher verified this head with the repository's validation."
          : "Runs after the agent commits its work.";
        break;
      case "delivery":
        summary = delivery.text;
        if (delivery.state === "recorded-unconfirmed" || delivery.state === "unknown")
          state = "uncertain";
        if (delivery.state === "refused-before-write") state = "blocked";
        if (delivery.state !== "not-yet" && !event)
          source = { kind: "record", text: "The job record's delivery", at: null };
        break;
      case "checks": {
        const ci = job.ci;
        if (!ci) {
          summary = "No checks are recorded for the delivered head.";
          state =
            job.state === "completed" && delivery.state === "published" ? "unknown" : "not-reached";
          break;
        }
        source = {
          kind: "queue",
          text: `Checks read back at head ${ci.head.slice(0, 12)}`,
          at: ci.checkedAt,
        };
        if (!headMatches) {
          state = "stale";
          summary = `These checks are about head ${ci.head.slice(0, 12)}, not the delivered head ${String(deliveredHead).slice(0, 12)}.`;
        } else if (ci.state === "stale") {
          state = "stale";
          summary = "The pull request moved to another head: these checks are not about it.";
        } else if (ci.verdict === "passing") {
          state = ci.complete ? "done" : "unknown";
          summary = ci.complete
            ? "Every required check passed."
            : "Passing so far, but the required checks are not known: not called ready.";
        } else if (ci.verdict === "failing") {
          state = "failed";
          summary = `Failed: ${ci.actionable.join(", ") || "a check"}.`;
        } else if (ci.verdict === "infrastructure") {
          state = "failed";
          summary = `Not the code: ${ci.infrastructure.join(", ") || "a check"} was cancelled, timed out or errored.`;
        } else if (ci.verdict === "pending") {
          state = "pending";
          summary = "Still running on GitHub.";
        } else {
          state = "unknown";
          summary = "Cannot be judged from what was read.";
        }
        break;
      }
      case "review":
        if (merged) summary = "The merge was observed.";
        else if (awaitingReview(job)) {
          state = "waiting-you";
          summary = `Pull request #${job.pullRequest} is open for your review. Merging is yours, on GitHub.`;
        } else
          summary =
            job.state === "completed" && !job.pullRequest
              ? "No pull request to review."
              : "After delivery.";
        break;
      case "cleanup":
        summary =
          cleanup === "cleaned"
            ? "The checkout and branch were removed."
            : cleanup
              ? `Cleanup: ${cleanup}.`
              : "After the merge is observed.";
        if (cleanup === "failed") state = "failed";
        break;
    }

    if (w.id === at) {
      if (stopped) {
        state =
          job.state === "uncertain" ? "uncertain" : job.state === "blocked" ? "blocked" : "failed";
        summary = status.reason?.summary ?? status.headline;
        if (inferred)
          source = {
            kind: "none",
            text: byReason
              ? "inferred from the reason code"
              : "inferred: the first stage not recorded",
            at: null,
          };
        code = job.reason;
        next = status.next ?? (status.action ? status.action.label.replace(/…$/, "") : null);
      } else if (job.state === "ready") {
        // Authorized, not started: waiting, never "in progress", even with earlier attempts.
        state = "pending";
        summary = "Authorized; waiting for the dispatcher to start it.";
        if (!context.listening) summary += " No dispatcher is listening now.";
        next = status.next;
      } else if (state === "not-reached" || state === "pending") {
        state = "current";
        if (isActive(job)) summary = status.headline;
        if (isActive(job) && !context.listening)
          summary += " No dispatcher is listening now: this stage is not advancing.";
        next = status.next;
      } else if (state === "waiting-you") next = status.next ?? status.action?.label ?? null;
    }
    // Cancelled or superseded: the stage it ended at says so; nothing after it is drawn as pending.
    // The stage it ended at is marked even when the record shows the stage reached (cancelled
    // while the agent ran: attempts exist, the agent did not finish).
    if (ended && (w.id === (stopStage ?? firstOpen) || (!reached[w.id] && state !== "done"))) {
      if (w.id === (stopStage ?? firstOpen)) {
        state = "stopped";
        summary =
          job.state === "cancelled"
            ? "Cancelled here."
            : "Replaced here by a newer revision of the issue.";
      } else state = "not-reached";
    }
    // Its question waits for an answer, or the person took the job: that is theirs, not going on, not stopped.
    if (
      w.id === at &&
      ((state === "current" && job.intervention?.state === "pending") ||
        (w.id === "agent" && state === "blocked" && job.manual?.state === "active"))
    )
      state = "waiting-you";
    if (context.stale && state === "current") state = "stale";

    // The stage in words: a pass says passed, and an agent that never ran is not said to be blocked.
    const wordOf = (id: StageId, s: StageState): Label => {
      if (s === "done")
        return id === "delivery" && delivery.state === "left-to-owner"
          ? { ...LABELS.done, text: "Left to you" }
          : { ...LABELS.done, text: DONE[id] };
      if (id !== "agent") return LABELS[s];
      if (s === "current" && job.state === "running" && proof !== "started")
        return { ...START_UNCONFIRMED, text: "Unconfirmed" };
      if (s === "waiting-you" && job.manual?.state === "active")
        return { ...LABELS["waiting-you"], text: "With you" };
      const last = latestAttempt(attempts);
      if (
        s === "blocked" &&
        (last ? last.started === false : job.attempts === 0 || /^preflight/.test(job.reason ?? ""))
      )
        return { ...LABELS.blocked, text: "Not launched" };
      return LABELS[s];
    };
    const branches =
      w.id === "agent"
        ? attempts.map((a, i) => attemptBranch(a, i, i === attempts.length - 1, job.state))
        : [];
    return {
      id: w.id,
      name: w.name,
      state,
      label: wordOf(w.id, state),
      summary,
      code,
      next,
      source,
      branches,
      ...(w.id === "agent" && branches.length === 0
        ? {
            historyNote:
              job.attempts === 0
                ? "No agent launched."
                : `${job.attempts} attempt${job.attempts === 1 ? "" : "s"} counted. No record of it was read.`,
          }
        : {}),
    };
  });

  // The one stage that comes after where the job is: said, so that what is next is not looked for.
  const here = stages.findIndex((s) => s.id === at);
  const after = here < 0 || stopped || ended ? undefined : stages[here + 1];
  if (after?.state === "not-reached") after.label = { ...LABELS["not-reached"], text: "Next" };

  const branching =
    attempts.length > 1 ||
    job.kind === "revision" ||
    Boolean(job.followUpOf) ||
    (job.followUp?.jobs.length ?? 0) > 0;
  return { stages, at, layout: branching ? "map" : "stepper" };
}

// ── The workflow of one repository: the template, its configured facts, who is where ─────────

/** One configured fact: a glyph, a short label and the value the configuration holds. */
export interface Fact {
  icon: string;
  label: string;
  value: string;
}

export interface WorkflowStageView extends WorkflowStage {
  /** What this repository's configuration says about the stage (names only, never a value). */
  facts: string[];
  /** The same facts as glyph, label and value, for the inspector's fact group. */
  chips: Fact[];
  /** The executions at this stage now, newest change first. */
  jobs: JobSummary[];
  /** Of those, how many stopped here (blocked, failed or outcome unknown). */
  stopped: number;
}

/** Where a job is in the workflow now (the stage of its state, or where it waits after delivery). */
export function stageOfJob(job: JobSummary, events: readonly DispatchEvent[] = []): StageId | null {
  if (["blocked", "failed", "uncertain"].includes(job.state)) {
    const stop = events.find(
      (e) => e.jobId === job.jobId && e.type === "transition" && e.to === job.state,
    );
    return stageOfState(stop?.from) ?? "agent";
  }
  if (job.state === "ready") return "agent";
  if (job.state === "completed") {
    const cleanup = cleanupOf(job);
    if (cleanup && !["awaiting-merge", "skipped", "cleaned"].includes(cleanup)) return "cleanup";
    if (job.ci && job.ci.verdict !== "passing") return "checks";
    return awaitingReview(job) ? "review" : null;
  }
  return stageOfState(job.state);
}

/** A configured repository's workflow: the template with its facts, and the executions in it. */
export function workflowView(
  key: string,
  config: {
    repositories: Record<
      string,
      {
        repository: string;
        agent?: string;
        agentPolicy?: { mode?: string; research?: { webSearch?: boolean; webFetch?: boolean } };
        tdd?: string;
        followUp?: { ci?: string; reviews?: string; requiredChecks?: string[]; rounds?: number };
      }
    >;
    agents?: { default?: string; allowed?: string[] };
  },
  jobs: readonly JobSummary[],
  events: readonly DispatchEvent[] = [],
): WorkflowStageView[] {
  const entry = config.repositories[key];
  if (!entry) return [];
  const mine = [...jobs]
    .filter((j) => j.repository === entry.repository)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const agent = entry.agent ?? config.agents?.default ?? null;
  const research = [
    entry.agentPolicy?.research?.webSearch ? "web search" : null,
    entry.agentPolicy?.research?.webFetch ? "web fetch" : null,
  ].filter(Boolean);
  const facts: Record<StageId, string[]> = {
    specification: [`Issues of ${entry.repository} with a published specification`],
    authorization: ["Each job: your review, then a system dialog"],
    agent: [
      agent
        ? `Agent: ${agent}${config.agents?.allowed?.length ? ` (allowed: ${config.agents.allowed.join(", ")})` : ""}`
        : "Agent: not configured",
      entry.agentPolicy?.mode
        ? `Agent policy: ${entry.agentPolicy.mode}`
        : "Agent policy: the default",
      ...(entry.tdd ? [`Test-first: ${entry.tdd}`] : []),
      ...(research.length ? [`Research tools: ${research.join(", ")}`] : []),
    ],
    verification: ["The repository's own validation, from its trusted configuration"],
    delivery: ["A pull request at the verified head; never a merge"],
    checks: [
      `After delivery, CI: ${entry.followUp?.ci ?? "off"}`,
      ...(entry.followUp?.requiredChecks?.length
        ? [`Required checks: ${entry.followUp.requiredChecks.join(", ")}`]
        : []),
    ],
    review: [
      `Review follow-up: ${entry.followUp?.reviews ?? "manual"}${entry.followUp?.rounds ? `, up to ${entry.followUp.rounds} rounds within a budget you grant` : ""}`,
    ],
    cleanup: ["After the merge is observed"],
  };
  // A value the configuration does not set is the engine's default, and is said to be one.
  const chips: Record<StageId, Fact[]> = {
    specification: [{ icon: "i-lucide-file-text", label: "Source", value: "GitHub issues" }],
    authorization: [
      { icon: "i-lucide-shield-check", label: "Approval", value: "required for each job" },
    ],
    agent: [
      { icon: "i-lucide-bot", label: "Agent", value: agent ?? "not configured" },
      ...(config.agents?.allowed?.length
        ? [{ icon: "i-lucide-check", label: "Allowed", value: config.agents.allowed.join(", ") }]
        : []),
      {
        icon: "i-lucide-shield-check",
        label: "Policy",
        value: entry.agentPolicy?.mode ?? "default",
      },
      { icon: "i-lucide-flask-conical", label: "TDD", value: entry.tdd ?? "off (default)" },
      {
        icon: "i-lucide-globe",
        label: "Research",
        value: research.length ? research.join(", ") : "off (default)",
      },
    ],
    verification: [
      { icon: "i-lucide-check-check", label: "Validation", value: "repository's own" },
    ],
    delivery: [
      {
        icon: "i-lucide-git-pull-request",
        label: "Delivery",
        value: "pull request, never a merge",
      },
    ],
    checks: [
      {
        icon: "i-lucide-list-checks",
        label: "CI follow-up",
        value: entry.followUp?.ci ?? "off (default)",
      },
      ...(entry.followUp?.requiredChecks?.length
        ? [
            {
              icon: "i-lucide-check",
              label: "Required",
              value: entry.followUp.requiredChecks.join(", "),
            },
          ]
        : []),
    ],
    review: [
      {
        icon: "i-lucide-user-check",
        label: "Reviews",
        value: entry.followUp?.reviews ?? "manual (default)",
      },
      ...(entry.followUp?.rounds
        ? [{ icon: "i-lucide-rotate-ccw", label: "Rounds", value: String(entry.followUp.rounds) }]
        : []),
    ],
    cleanup: [{ icon: "i-lucide-archive", label: "After", value: "merge observed" }],
  };
  return WORKFLOW.map((w) => {
    const here = mine.filter((j) => stageOfJob(j, events) === w.id);
    return {
      ...w,
      facts: facts[w.id],
      chips: chips[w.id],
      jobs: here,
      stopped: here.filter((j) => ["blocked", "failed", "uncertain"].includes(j.state)).length,
    };
  });
}
