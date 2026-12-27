/**
 * Who is acting, as what, and in which recorded state (issue #227). A drawing contract only: every
 * field is read from a record the window already holds (the queue's job, the job record's attempts,
 * an audit run, a policy file, a search result), and nothing here asks the engine, starts anything
 * or decides a permission. Pure, tested as tables (ui/test/actors.test.ts).
 *
 * Three things are kept apart, so that none can be mistaken for another:
 * - the kind: what is acting. A coding agent's process, this computer's fixed checks (not AI), the
 *   dispatcher, the window's own guidance, or the person.
 * - the role: the responsibility it is shown in. Six, and "neutral" where the record names none.
 *   A role is a way of drawing, never a worker: no role starts, owns or runs anything.
 * - the state: what was recorded, with its freshness beside it. A state the window does not know
 *   is "unknown", drawn neutral.
 */
import type { AttemptRecord } from "./execution.ts";
import type { Label, Tone } from "./model.ts";
import {
  awaitingReview,
  type JobStatus,
  jobStatus,
  type LaunchProof,
  latestAttempt,
  launchProof,
  START_UNCONFIRMED,
} from "./presentation.ts";
import type { JobSummary } from "./types.ts";

export type ActorKind = "agent" | "local-engine" | "dispatcher" | "guide" | "human" | "unknown";
export type ActorRole =
  | "builder"
  | "inspector"
  | "guardian"
  | "librarian"
  | "verifier"
  | "coordinator"
  | "neutral";
export type ActorState =
  | "idle"
  | "planned"
  | "queued"
  | "preparing"
  | "unconfirmed"
  | "active"
  | "waiting-input"
  | "waiting-approval"
  | "verifying"
  | "delivering"
  | "blocked"
  | "failed"
  | "cancelled"
  | "completed"
  | "stale"
  | "unknown";
/** The face: the website's four, and one for a recorded completion. */
export type ActorExpression = "idle" | "working" | "attentive" | "alarmed" | "settled";
export type ActorFreshness = "fresh" | "stale" | "unknown";
/** What the actor holds: the recorded thing the state is about. */
export type ObjectKind =
  | "specification"
  | "plan"
  | "context"
  | "changes"
  | "rule"
  | "checks"
  | "question"
  | "evidence"
  | "finding"
  | "source"
  | "pull-request"
  | "report"
  | "repository"
  | "graph";

export interface ContextObject {
  kind: ObjectKind;
  /** What it is, in a few words. */
  label: string;
  /** Its identity: a ticket, a commit, a count, a place in a file. */
  detail?: string;
  /** What makes it the same thing while its words change (a running audit's checks). */
  key?: string;
}

export interface ActorPresentation {
  /** Repository, job, attempt or run: never a place in a list. */
  stableId: string;
  kind: ActorKind;
  role: ActorRole;
  /** The runner as recorded or configured, by its own id (agents.ts `identity`). */
  actualClient?: string | null;
  /**
   * For a job: what the record proves about its latest launch (presentation.ts). It is kept apart
   * from who it is: a runner's name is written with the launch, before anything is spawned.
   */
  launch?: LaunchProof;
  /** Whether `actualClient` was recorded for the attempt, or is only what is configured to run. */
  clientSource: "recorded" | "configured" | "none";
  /** For a runner that is only configured: whether nothing was started, or an agent ran unnamed. */
  clientNote?: string | null;
  model?: string | null;
  repositoryKey?: string | null;
  head?: string | null;
  jobId?: string | null;
  attemptId?: number | null;
  state: ActorState;
  expression: ActorExpression;
  /** The state in words, with its tone. */
  label: Label;
  /** What is observed, as a short sentence: never a thought, never a guess. */
  activityLabel: string;
  /** Who it is, in words: "Claude Code · attempt 2", "Checks on this computer · not AI". */
  who: string;
  object?: ContextObject;
  /** Where this is read from, said on demand. */
  source: string;
  evidenceRef?: string | null;
  sourceTime?: string | null;
  freshness: ActorFreshness;
  reason?: string | null;
}

export const ROLES: Record<ActorRole, { name: string; does: string; icon: string }> = {
  builder: { name: "Builder", does: "Implements the specification", icon: "i-lucide-wrench" },
  inspector: { name: "Inspector", does: "Audits the repository", icon: "i-lucide-heart-pulse" },
  guardian: {
    name: "Guardian",
    does: "Rules, permissions and approvals",
    icon: "i-lucide-shield-check",
  },
  librarian: {
    name: "Librarian",
    does: "Finds what the repository recorded",
    icon: "i-lucide-book-open",
  },
  verifier: { name: "Verifier", does: "Validation and checks", icon: "i-lucide-check-check" },
  coordinator: {
    name: "Coordinator",
    does: "Queue, handoffs and delivery",
    icon: "i-lucide-workflow",
  },
  neutral: { name: "Not recorded", does: "No responsibility is recorded", icon: "i-lucide-circle" },
};

export const KINDS: Record<ActorKind, { name: string; note: string }> = {
  agent: {
    name: "Coding agent",
    note: "A coding agent's process, started by the dispatcher or by you.",
  },
  "local-engine": {
    name: "Checks on this computer",
    note: "Fixed checks that run on this computer. Not AI: no model is asked.",
  },
  dispatcher: { name: "Dispatcher", note: "The dispatcher's own record of the queue. Not AI." },
  guide: { name: "Studio", note: "This window's own guidance. Not AI, and it starts nothing." },
  human: { name: "You", note: "A decision or a step that is yours." },
  unknown: { name: "Not recorded", note: "The record does not say what acted." },
};

export const STATES: Record<ActorState, Label> = {
  idle: { text: "Ready", tone: "neutral", state: "idle" },
  planned: { text: "Planned · not started", tone: "neutral" },
  queued: { text: "Queued", tone: "neutral" },
  preparing: { text: "Preparing", tone: "info", state: "pending" },
  // Recorded as running, with no proof that an agent started: nobody is shown at work.
  unconfirmed: START_UNCONFIRMED,
  active: { text: "Running", tone: "info", state: "running" },
  "waiting-input": { text: "Needs an answer", tone: "warn", state: "needs-input" },
  "waiting-approval": { text: "Approval required", tone: "warn", state: "needs-input" },
  verifying: { text: "Verifying", tone: "info", state: "running" },
  delivering: { text: "Delivering", tone: "info", state: "running" },
  blocked: { text: "Blocked", tone: "error", state: "blocked" },
  failed: { text: "Failed", tone: "error", state: "failed" },
  cancelled: { text: "Cancelled", tone: "neutral", state: "cancelled" },
  completed: { text: "Completed", tone: "ok", state: "complete" },
  stale: { text: "Out of date", tone: "warn", state: "stale" },
  unknown: { text: "Unknown", tone: "warn", state: "unknown" },
};

export const OBJECTS: Record<ObjectKind, string> = {
  specification: "i-lucide-file-text",
  plan: "i-lucide-scroll-text",
  context: "i-lucide-file-archive",
  changes: "i-lucide-file-diff",
  rule: "i-lucide-scale",
  checks: "i-lucide-list-checks",
  question: "i-lucide-message-circle-question",
  evidence: "i-lucide-scan-search",
  finding: "i-lucide-scan-search",
  source: "i-lucide-book-open",
  "pull-request": "i-lucide-git-pull-request",
  report: "i-lucide-circle-check",
  repository: "i-lucide-folder-git-2",
  graph: "i-lucide-network",
};

const MOVING_JOB_STATES = new Set([
  "ready",
  "claimed",
  "preparing",
  "running",
  "verifying",
  "delivering",
]);

/**
 * A job's status as a screen may show it. From a read that failed, a job that was going on is not
 * said to be going on: its tag is "Out of date" and its sentence says what was last read, and when.
 * What had stopped, finished or waited for the person is still that. Used by every place that draws
 * a job's tag or sentence, so the page head, the list, the lane and the scene say one thing.
 */
export function shownStatus(
  job: Pick<JobSummary, "state" | "intervention" | "manual">,
  status: JobStatus,
  read: { stale?: boolean; at?: string | null } = {},
): JobStatus {
  // A job the person took over is theirs now: "Blocked" is how it got there, not what it is.
  if ((job as Pick<JobSummary, "manual">).manual?.state === "active")
    return { ...status, label: { text: "Continued by you", tone: "info" } };
  if (!read.stale || !MOVING_JOB_STATES.has(job.state) || job.intervention?.state === "pending")
    return status;
  const was = `${status.headline.charAt(0).toLowerCase()}${status.headline.slice(1)}`.replace(
    /\.$/,
    "",
  );
  return {
    ...status,
    label: STATES.stale,
    headline: `Last read${read.at ? ` at ${read.at}` : ""}: ${was}. It may have moved on since.`,
  };
}

/** The face of a state. Stale, unknown, cancelled, planned and queued rest: nothing is implied. */
export function expressionFor(state: ActorState): ActorExpression {
  switch (state) {
    case "waiting-input":
    case "waiting-approval":
      return "attentive";
    case "blocked":
    case "failed":
      return "alarmed";
    case "preparing":
    case "active":
    case "verifying":
    case "delivering":
      return "working";
    case "completed":
      return "settled";
    case "idle":
    case "planned":
    case "queued":
    case "unconfirmed":
    case "cancelled":
    case "stale":
    case "unknown":
      return "idle";
  }
}

/** Whether the state is an activity that was observed: only then is anything lit. */
export const isObserved = (a: Pick<ActorPresentation, "state" | "freshness">): boolean =>
  a.freshness === "fresh" && ["preparing", "active", "verifying", "delivering"].includes(a.state);

const KNOWN: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
};
export const clientName = (id: string | null | undefined): string | null => {
  const clean = (id ?? "").replace(/[^\w.@:/-]/g, "").slice(0, 40);
  return clean ? (KNOWN[clean] ?? clean) : null;
};

export interface Draft {
  kind: ActorKind;
  role: ActorRole;
  state: ActorState;
  activityLabel: string;
  object?: ContextObject;
  label?: Label;
  reason?: string | null;
}

export function finish(
  stableId: string,
  d: Draft,
  more: Partial<ActorPresentation> & { who: string; source: string; freshness?: ActorFreshness },
): ActorPresentation {
  const freshness = more.freshness ?? "fresh";
  // What a failed read left is not shown as going on: the state says so, the face rests.
  const moving = [
    "queued",
    "preparing",
    "unconfirmed",
    "active",
    "verifying",
    "delivering",
  ].includes(d.state);
  const state: ActorState = freshness === "stale" && moving ? "stale" : d.state;
  const label = state === d.state ? (d.label ?? STATES[state]) : STATES[state];
  return {
    clientSource: "none",
    ...more,
    stableId,
    kind: d.kind,
    role: d.role,
    state,
    // A completion with a reservation (an incomplete audit) does not settle the face.
    expression: state === "completed" && label.tone !== "ok" ? "idle" : expressionFor(state),
    label,
    activityLabel:
      state === "stale"
        ? `Last read: ${d.activityLabel.charAt(0).toLowerCase()}${d.activityLabel.slice(1)}`
        : d.activityLabel,
    object: d.object,
    freshness,
    reason: d.reason ?? more.reason ?? null,
  };
}

const refOf = (job: JobSummary) => `#${job.issue ?? "?"}${job.ticket ? ` ${job.ticket}` : ""}`;
export const pull = (job: JobSummary, detail?: string): ContextObject | undefined =>
  job.pullRequest
    ? { kind: "pull-request", label: `Pull request #${job.pullRequest}`, detail }
    : undefined;
const spec = (job: JobSummary, detail?: string): ContextObject => ({
  kind: "specification",
  label: `Specification ${refOf(job)}`,
  detail,
});

export interface JobContext {
  /** The repository's configured runner: shown as configured, never as at work. */
  configured?: string | null;
  /** The window's last read failed. */
  stale?: boolean;
  repositoryKey?: string | null;
  /** The job's status, where the caller already has it: it is not worked out twice. */
  status?: JobStatus;
}

/**
 * The actor of one job as its record shows it now. Before a launch the dispatcher or the person is
 * shown, with the runner only named as configured; a coding agent is shown only for an attempt that
 * was recorded. The words of the state are `jobStatus`'s own, so a row's tag and its actor never
 * say two things. A record that cannot be read costs its own actor, never the screen (#214).
 */
export function jobActor(
  job: JobSummary,
  attempts: readonly AttemptRecord[] = [],
  context: JobContext = {},
): ActorPresentation {
  try {
    return readJobActor(job, attempts, context);
  } catch {
    return unknownActor(
      `job:${String((job as { jobId?: unknown } | null)?.jobId ?? "?")}:0`,
      "This job's record could not be read",
    );
  }
}

const outcomeOf = (a: AttemptRecord | undefined): string | null =>
  typeof a?.outcome === "string" ? a.outcome : (a?.outcome?.status ?? null);

function readJobActor(
  job: JobSummary,
  attempts: readonly AttemptRecord[],
  context: JobContext,
): ActorPresentation {
  const status = context.status ?? jobStatus(job, attempts);
  const newest = latestAttempt(attempts);
  // The attempt the queue counts. A record that ends before it is about an earlier one: older.
  const last = newest && (newest.n ?? attempts.length) >= job.attempts ? newest : undefined;
  // The queue and the record name two runners for one attempt: neither is taken for the one.
  const disagree = !!last?.agent && !!job.agent && last.agent !== job.agent;
  const recorded = disagree ? null : (last?.agent ?? job.agent ?? null);
  const attempt = last?.n ?? (job.attempts > 0 ? job.attempts : null);
  const launch = launchProof(job, attempts);
  // Whether anything was launched at all: a failed spawn is not, and gives its launch back.
  const launched = launch !== "none" && launch !== "not-started";
  const followUp = job.followUpOf ?? null;
  const nth = (attempt ?? 0) > 1 ? `, attempt ${attempt}` : "";
  const work: ContextObject = followUp
    ? {
        kind: "context",
        label: `Follow-up round ${followUp.round}`,
        detail: `After ${followUp.trigger === "ci" ? "failed checks" : "a review"} · ${refOf(job)}`,
      }
    : {
        ...spec(job, attempt ? `Attempt ${attempt}` : undefined),
        key: `specification:${job.jobId}:${attempt ?? 0}`,
      };
  // A later attempt is given the work again: the same words, another handing over.
  // What stopped this job before a launch: nothing counted, a spawn that failed, or a launch
  // check's refusal. A grant that counts no launch is not that: a new grant starts from none.
  const refusedAtCheck = /^preflight/.test(job.reason ?? "");
  // Nor is a job the person worked on and gave back: its work is theirs, and stopped later.
  const stoppedBeforeLaunch =
    refusedAtCheck || (!job.manual && (job.attempts === 0 || last?.started === false));
  // The agent's own end, by the reason; any other reason is the dispatcher's, after an attempt or
  // before the next one, and the agent is not shown as the one that is blocked.
  const agentsOwn =
    launch === "started" &&
    /^(agent-(?!unavailable|cooldown|settings)|completion-invalid)/.test(job.reason ?? "");
  const doing = followUp
    ? `Working on follow-up round ${followUp.round}`
    : job.kind === "revision"
      ? "Revising the change"
      : "Implementing the specification";
  const after = attempt ? `After attempt ${attempt}` : undefined;
  let d: Draft;
  if (job.manual?.state === "active")
    d = {
      kind: "human",
      role: "builder",
      state: "active",
      activityLabel: "You continue this job in your own terminal",
      object: {
        kind: "context",
        label: "The job's checkout",
        detail: job.manual.head ? `Taken at ${String(job.manual.head).slice(0, 12)}` : undefined,
      },
    };
  else if (job.intervention?.state === "pending")
    d =
      job.intervention.kind === "permission"
        ? {
            kind: "human",
            role: "guardian",
            state: "waiting-approval",
            activityLabel: "A permission is asked of you",
            object: {
              kind: "rule",
              label: "Permission request",
              detail: "Nothing runs until you decide",
            },
          }
        : {
            kind: "human",
            role: "builder",
            state: "waiting-input",
            activityLabel: "A question from the agent waits for you",
            object: {
              kind: "question",
              label: "Question",
              detail: attempt ? `Asked in attempt ${attempt}` : undefined,
            },
          };
  else
    switch (job.state) {
      case "discovered":
      case "awaiting_authorization":
        d = {
          kind: "human",
          role: "guardian",
          state: "waiting-approval",
          activityLabel: launched
            ? "Waits for your approval"
            : "Waits for your approval · nothing has been launched",
          object: { kind: "plan", label: `Approval request ${refOf(job)}` },
        };
        break;
      case "ready":
        d = {
          kind: "dispatcher",
          role: "coordinator",
          state: "queued",
          activityLabel: "Authorized and queued · not launched",
          object: spec(job, "Authorized scope"),
        };
        break;
      case "claimed":
      case "preparing":
        d = {
          kind: "dispatcher",
          role: "coordinator",
          state: "preparing",
          activityLabel: "Preparing the checkout and the context",
          object: { kind: "context", label: "Context for the agent", detail: refOf(job) },
        };
        break;
      case "running":
        d =
          launch === "started" && last?.phase === "exited"
            ? {
                kind: "dispatcher",
                role: "coordinator",
                state: "preparing",
                activityLabel: "The agent's process ended · its result is being read",
                object: work,
              }
            : launch === "started"
              ? {
                  kind: "agent",
                  role: "builder",
                  state: "active",
                  activityLabel: `${doing}${nth}`,
                  object: work,
                }
              : {
                  // Only the dispatcher's own step is recorded: a launch, not an agent that started.
                  kind: "dispatcher",
                  role: "coordinator",
                  state: "unconfirmed",
                  activityLabel:
                    launch === "not-started"
                      ? "The agent could not be started"
                      : launch === "none"
                        ? "Recorded as running, with no launch"
                        : `Launch${attempt ? ` ${attempt}` : ""} recorded · the start is not confirmed`,
                  object: work,
                };
        break;
      case "verifying":
        d = {
          kind: "local-engine",
          role: "verifier",
          state: "verifying",
          activityLabel: "Validating the changes",
          object: { kind: "checks", label: "The repository's validation", detail: after },
        };
        break;
      case "delivering":
        d = {
          kind: "dispatcher",
          role: "coordinator",
          state: "delivering",
          activityLabel: "Delivering the pull request",
          object: pull(job) ?? { kind: "report", label: "Delivery", detail: refOf(job) },
        };
        break;
      case "completed":
        // What became of the pull request is the record's to say: waiting, merged or cleaned up.
        d = {
          kind: "dispatcher",
          role: "coordinator",
          state: "completed",
          activityLabel: status.headline,
          object: pull(
            job,
            awaitingReview(job) ? "Waits for your review · merging is yours" : undefined,
          ) ?? { kind: "report", label: "Completion report", detail: refOf(job) },
        };
        break;
      case "blocked":
        d = stoppedBeforeLaunch
          ? {
              kind: "local-engine",
              role: "guardian",
              state: "blocked",
              // An earlier attempt may have run: only this launch is said not to have.
              activityLabel: !refusedAtCheck
                ? last?.started === false
                  ? "The agent could not be started"
                  : "Stopped before any agent was launched"
                : (attempt ?? 0) > 0
                  ? "The next launch was refused by a check"
                  : "Stopped before any agent was launched",
              object: {
                kind: "rule",
                label: refusedAtCheck ? "Launch check" : "Not launched",
                detail: (refusedAtCheck ? job.preflight?.check : null) ?? job.reason ?? undefined,
              },
              reason: (refusedAtCheck ? job.preflight?.reason : null) ?? job.reason,
            }
          : {
              // Whose stop it is, the state does not say; an agent is shown only where one ran.
              kind: agentsOwn ? "agent" : "dispatcher",
              role: agentsOwn ? "builder" : "coordinator",
              state: "blocked",
              activityLabel: "Stopped and needs a look",
              object: work,
              reason: job.reason,
            };
        break;
      case "failed": {
        const ended = outcomeOf(last);
        const attemptFailed =
          !!last &&
          (ended === "failed" ||
            last.exit?.timedOut === true ||
            (typeof last.exit?.code === "number" && last.exit.code !== 0));
        // Which part failed is said only where the record says it: validation by its reason, the
        // attempt by its own outcome. Otherwise the job failed, and the agent is not blamed.
        d = /^(verify|verification|validation)-?(failed)?$/.test(job.reason ?? "")
          ? {
              kind: "local-engine",
              role: "verifier",
              state: "failed",
              activityLabel: "Validation failed",
              object: { kind: "checks", label: "The repository's validation", detail: after },
              reason: job.reason,
            }
          : !launched
            ? {
                kind: "dispatcher",
                role: "coordinator",
                state: "failed",
                activityLabel: "Failed before any agent ran",
                object: spec(job),
                reason: job.reason,
              }
            : attemptFailed
              ? {
                  kind: "agent",
                  role: "builder",
                  state: "failed",
                  activityLabel: `Attempt ${attempt ?? "?"} ended in failure`,
                  object: work,
                  reason: job.reason,
                }
              : {
                  kind: "dispatcher",
                  role: "coordinator",
                  state: "failed",
                  activityLabel: attempt
                    ? `The job failed after attempt ${attempt}`
                    : "The job failed",
                  object: work,
                  reason: job.reason,
                };
        break;
      }
      case "cancelled":
      case "superseded":
        d = {
          kind: "dispatcher",
          role: "neutral",
          state: "cancelled",
          activityLabel: job.state === "superseded" ? "Replaced by a newer job" : "Cancelled",
        };
        break;
      case "uncertain":
        d = {
          kind: "dispatcher",
          role: "coordinator",
          state: "unknown",
          activityLabel: "The outcome was not recorded · nothing is sent again",
          object: pull(job),
          reason: job.reason,
        };
        break;
      default:
        d = {
          kind: "unknown",
          role: "neutral",
          state: "unknown",
          activityLabel: "A state this version does not know",
        };
    }
  // A cancellation that was asked for is said, whatever is still recorded as going on.
  if (
    job.cancelRequested &&
    ["queued", "preparing", "unconfirmed", "active", "verifying", "delivering"].includes(d.state)
  )
    d.activityLabel = status.headline;
  d.label = status.label;
  const isAgent = d.kind === "agent";
  const client = recorded ?? context.configured ?? null;
  const clientSource: ActorPresentation["clientSource"] = recorded
    ? "recorded"
    : client
      ? "configured"
      : "none";
  // Named only as recorded: a runner that is merely configured is never said to be the one at work.
  const name = clientName(recorded);
  const who = isAgent
    ? `${name ?? "An agent, its runner not recorded"}${attempt ? ` · attempt ${attempt}` : ""}`
    : d.kind === "human"
      ? "You"
      : d.kind === "unknown"
        ? KINDS.unknown.name
        : `${KINDS[d.kind].name} · not AI`;
  return finish(`job:${job.jobId}:${attempt ?? 0}`, d, {
    who,
    source: disagree
      ? "The queue and the job's record, which name different runners: neither is shown"
      : last
        ? "The job's record and its latest attempt"
        : "The queue's summary of the job",
    launch,
    actualClient: client,
    clientSource,
    // Said once: an agent whose runner is unknown already says "Agent not recorded".
    clientNote:
      clientSource !== "configured"
        ? null
        : !launched
          ? "not started"
          : isAgent
            ? null
            : disagree
              ? "the records disagree on the runner"
              : "the runner was not recorded",
    model: job.profile?.modelId ?? null,
    repositoryKey: context.repositoryKey ?? null,
    jobId: job.jobId,
    attemptId: attempt,
    sourceTime: last?.endedAt ?? last?.startedAt ?? job.updatedAt ?? null,
    freshness: context.stale ? "stale" : "fresh",
    evidenceRef: job.pullRequest ? `pull:${job.pullRequest}` : null,
  });
}

/** Nothing is going on here: the dispatcher's queue, at rest. */
export const restingActor = (
  stableId: string,
  activity = "Nothing running or waiting",
): ActorPresentation =>
  finish(
    stableId,
    { kind: "dispatcher", role: "coordinator", state: "idle", activityLabel: activity },
    { who: `${KINDS.dispatcher.name} · not AI`, source: "The queue's summary" },
  );

/** A neutral actor for a record that names no one. */
export const unknownActor = (
  stableId: string,
  activity = "Nothing is recorded",
): ActorPresentation =>
  finish(
    stableId,
    { kind: "unknown", role: "neutral", state: "unknown", activityLabel: activity },
    { who: KINDS.unknown.name, source: "Nothing recorded", freshness: "unknown" },
  );

// ── Motion: which recorded change is shown, and for how long ────────────────────────────────────

export type Beat = "none" | "state" | "arrival";
export interface Motion {
  beat: Beat;
  /** The token it runs on (main.css); none: it is there at once. */
  token: "--motion-fast" | "--motion-base" | "--motion-slow" | null;
  ms: 0 | 160 | 240 | 520;
}
export const STILL: Motion = { beat: "none", token: null, ms: 0 };
export const CHANGE: Motion = { beat: "state", token: "--motion-base", ms: 240 };
export const ARRIVAL: Motion = { beat: "arrival", token: "--motion-slow", ms: 520 };

/** States that are simply there: a stop, a doubt and what was never started do not perform. */
const RESTS: ReadonlySet<ActorState> = new Set([
  "idle",
  "planned",
  "queued",
  "unconfirmed",
  "cancelled",
  "stale",
  "unknown",
]);

export interface Seen {
  stableId: string;
  state: ActorState;
  freshness: ActorFreshness;
  /** The identity of what it holds: another one is an arrival. */
  objectKey?: string | null;
}
/** What makes a held thing the same one: its own key, else its kind and words. */
export const objectKey = (o: ContextObject | undefined): string | null =>
  o ? (o.key ?? `${o.kind}:${o.label}`) : null;
export const seenOf = (a: ActorPresentation): Seen => ({
  stableId: a.stableId,
  state: a.state,
  freshness: a.freshness,
  objectKey: objectKey(a.object),
});

/** What an actor is about, whichever attempt: `job:<id>` of `job:<id>:<attempt>`. */
export const subjectOf = (stableId: string): string =>
  stableId.startsWith("job:") ? stableId.replace(/:\d+$/, "") : stableId;

/**
 * The one movement a change of record gets. None on first sight (a load, a remount, a reconnect
 * bring what is already true), none for the same record read again, none into a state that rests,
 * none while the window is hidden. A stop changes the face once and brings nothing in.
 */
export function motionFor(
  before: Seen | null,
  now: Seen,
  context: { visible?: boolean; settling?: boolean } = {},
): Motion {
  if (!before || context.visible === false || context.settling) return STILL;
  if (now.freshness !== "fresh" || RESTS.has(now.state)) return STILL;
  // Another job, run or rule in the same place is the person's move, not a change of record. A
  // later attempt of the same job is one.
  if (subjectOf(before.stableId) !== subjectOf(now.stableId)) return STILL;
  if (
    before.stableId === now.stableId &&
    before.state === now.state &&
    before.objectKey === now.objectKey
  )
    return STILL;
  // Out of a stale read: what is true now was true before the window saw it.
  if (before.freshness !== "fresh") return STILL;
  if (now.state === "blocked" || now.state === "failed") return CHANGE;
  if (now.objectKey && before.objectKey !== now.objectKey) return ARRIVAL;
  return CHANGE;
}

export interface Summary<G extends string> {
  group: G;
  count: number;
  /** Who is in the group, most first: drawn small, said in words. */
  roles: { role: ActorRole; kind: ActorKind; count: number }[];
}

/**
 * Real counts by group, in the order given: each entry is counted once, in the group its own
 * record puts it in (the queue's phase: the same count the lists show).
 */
export function summarize<G extends string>(
  entries: readonly { group: G; actor: ActorPresentation }[],
  groups: readonly G[],
): Summary<G>[] {
  return groups.map((group) => {
    const mine = entries.filter((e) => e.group === group);
    const by = new Map<string, Summary<G>["roles"][number]>();
    for (const { actor } of mine) {
      const key = `${actor.role}:${actor.kind}`;
      const at = by.get(key) ?? { role: actor.role, kind: actor.kind, count: 0 };
      at.count += 1;
      by.set(key, at);
    }
    return {
      group,
      count: mine.length,
      roles: [...by.values()].sort((x, y) => y.count - x.count || x.role.localeCompare(y.role)),
    };
  });
}

export const toneOf = (a: ActorPresentation): Tone => a.label.tone;
