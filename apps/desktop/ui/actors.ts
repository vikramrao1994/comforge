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
import type { AttemptRecord, StageId } from "./execution.ts";
import type { Label, Tone } from "./model.ts";
import { awaitingReview, jobStatus } from "./presentation.ts";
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
  /** Whether `actualClient` was recorded at work, or is only what is configured to run. */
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

/** Who acts at each stage of the lifecycle: the same for every job, said in the stage's inspector. */
export const STAGE_ACTORS: Record<StageId, { kind: ActorKind; role: ActorRole }> = {
  specification: { kind: "dispatcher", role: "coordinator" },
  authorization: { kind: "human", role: "guardian" },
  agent: { kind: "agent", role: "builder" },
  verification: { kind: "local-engine", role: "verifier" },
  delivery: { kind: "dispatcher", role: "coordinator" },
  checks: { kind: "dispatcher", role: "verifier" },
  review: { kind: "human", role: "guardian" },
  cleanup: { kind: "dispatcher", role: "coordinator" },
};
export const stageActorText = (id: StageId): string => {
  // GitHub's checks are GitHub's: the dispatcher only reads them back.
  if (id === "checks") return "Verifier · GitHub's checks, read back by the dispatcher · not AI";
  const { kind, role } = STAGE_ACTORS[id];
  return kind === "human"
    ? "You"
    : `${ROLES[role].name} · ${KINDS[kind].name.toLowerCase()}${kind === "agent" ? "" : ", not AI"}`;
};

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
const clientName = (id: string | null | undefined): string | null => {
  const clean = (id ?? "").replace(/[^\w.@:/-]/g, "").slice(0, 40);
  return clean ? (KNOWN[clean] ?? clean) : null;
};

interface Draft {
  kind: ActorKind;
  role: ActorRole;
  state: ActorState;
  activityLabel: string;
  object?: ContextObject;
  label?: Label;
  reason?: string | null;
}

function finish(
  stableId: string,
  d: Draft,
  more: Partial<ActorPresentation> & { who: string; source: string; freshness?: ActorFreshness },
): ActorPresentation {
  const freshness = more.freshness ?? "fresh";
  // What a failed read left is not shown as going on: the state says so, the face rests.
  const moving = ["queued", "preparing", "active", "verifying", "delivering"].includes(d.state);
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
const pull = (job: JobSummary, detail?: string): ContextObject | undefined =>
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
  const status = jobStatus(job);
  const last = attempts.at(-1);
  const recorded = last?.agent ?? job.agent ?? null;
  const attempt = last?.n ?? (job.attempts > 0 ? job.attempts : null);
  // Whether an agent was started: the attempt's own record, else the launches the grant counted,
  // else the attempts the queue counted.
  const launched = last
    ? last.started !== false
    : job.launches
      ? job.launches.used > 0
      : job.attempts > 0;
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
  // What stopped this job before a launch: nothing counted, a spawn that failed, a launch check's
  // refusal, or a grant that counted no launch.
  const stoppedBeforeLaunch =
    job.attempts === 0 ||
    (last
      ? last.started === false
      : /^preflight/.test(job.reason ?? "") || (job.launches ? job.launches.used === 0 : false));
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
        d = {
          kind: "agent",
          role: "builder",
          state: "active",
          activityLabel: `${doing}${nth}`,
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
              activityLabel: "Stopped before any agent was launched",
              object: {
                kind: "rule",
                label: "Launch check",
                detail: job.preflight?.check ?? job.reason ?? undefined,
              },
              reason: job.preflight?.reason ?? job.reason,
            }
          : {
              kind: "agent",
              role: "builder",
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
        d = /^(verif|validation)/.test(job.reason ?? "")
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
    ["queued", "preparing", "active", "verifying", "delivering"].includes(d.state)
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
    ? `${name ?? "Agent not recorded"}${attempt ? ` · attempt ${attempt}` : ""}`
    : d.kind === "human"
      ? "You"
      : d.kind === "unknown"
        ? KINDS.unknown.name
        : `${KINDS[d.kind].name} · not AI`;
  return finish(`job:${job.jobId}:${attempt ?? 0}`, d, {
    who,
    source: last ? "The job's record and its latest attempt" : "The queue's summary of the job",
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

/** The run of an audit, as far as an actor needs it. */
export interface AuditFacts {
  runId: string;
  mode: "quick" | "deep";
  state: string;
  commit: string;
  /** Whether the ref still names the audited commit. */
  current: boolean;
  cancelRequested?: boolean;
  updatedAt?: string;
  checks: readonly { id: string; state: string }[];
  /** Findings in its report, when read. */
  findings?: number | null;
  /** The client its report names as used, when a report was read. Never assumed. */
  client?: string | null;
}

/**
 * Who audits. A quick audit is this computer's fixed checks: never an agent, whatever is installed.
 * A deep audit shows an agent only once the investigation was recorded as started or ended with a
 * result; until then it is planned. The agent is named only where a report names its client.
 */
export function auditActor(
  run: AuditFacts | null,
  context: { repositoryKey?: string | null; mode?: "quick" | "deep" } = {},
): ActorPresentation {
  const mode = run?.mode ?? context.mode ?? "quick";
  const deep = mode === "deep";
  const investigation = run?.checks.find((c) => c.id === "deep.investigation");
  // Recorded as started: running, or ended with a result. Not checked, not applicable and cancelled before it ran are not.
  const agentSeen =
    deep &&
    !!investigation &&
    ["running", "pass", "findings", "incomplete", "failed"].includes(investigation.state);
  const ended = run
    ? run.checks.filter((c) => !["pending", "running"].includes(c.state)).length
    : 0;
  const about = run
    ? `commit ${run.commit.slice(0, 12)}${run.current ? "" : " · not the newest"}`
    : undefined;
  // One thing while it runs: the count in it changes, the thing does not arrive again.
  const scope: ContextObject | undefined = run
    ? {
        kind: "checks",
        key: `checks:${run.runId}`,
        label: `${ended} of ${run.checks.length} checks ended`,
        detail: about,
      }
    : undefined;
  let d: Draft;
  const kind: ActorKind = agentSeen ? "agent" : "local-engine";
  if (!run)
    d = {
      kind: "local-engine",
      role: "inspector",
      state: deep ? "planned" : "idle",
      activityLabel: deep
        ? "A deep audit is planned · no agent launched"
        : "No audit has run here yet",
    };
  else
    switch (run.state) {
      case "planned":
        d = {
          kind: "local-engine",
          role: "inspector",
          state: "planned",
          activityLabel: deep ? "Planned · no agent launched" : "Planned · not started",
          object: { kind: "plan", label: "Audit plan", detail: about },
        };
        break;
      case "running":
        d = {
          kind,
          role: "inspector",
          state: "active",
          label: run.cancelRequested ? { text: "Stopping", tone: "neutral" } : undefined,
          activityLabel: run.cancelRequested
            ? "Stopping the audit"
            : agentSeen && investigation?.state === "running"
              ? "The agent's investigation is recorded as started"
              : "Running the selected checks",
          object: scope,
        };
        break;
      case "completed":
        d = {
          kind,
          role: "inspector",
          state: "completed",
          label: { text: "Audit completed", tone: "ok", state: "complete" },
          activityLabel:
            run.findings == null
              ? "The audit ended"
              : `${run.findings} finding${run.findings === 1 ? "" : "s"} recorded`,
          object: { kind: "report", label: "Audit report", detail: about },
        };
        break;
      case "incomplete":
        d = {
          kind,
          role: "inspector",
          state: "completed",
          label: { text: "Incomplete", tone: "warn" },
          activityLabel: "Ended with checks that could not run",
          object: scope,
        };
        break;
      case "failed":
        d = {
          kind,
          role: "inspector",
          state: "failed",
          activityLabel: "The audit failed",
          object: scope,
        };
        break;
      case "cancelled":
        d = {
          kind,
          role: "inspector",
          state: "cancelled",
          activityLabel: "The audit was cancelled",
          object: scope,
        };
        break;
      default:
        d = {
          kind: "unknown",
          role: "inspector",
          state: "unknown",
          activityLabel: "A state this version does not know",
        };
    }
  const client = agentSeen ? (run?.client ?? null) : null;
  // A report of a commit the ref has left was still read: it says which commit, and is not "out of date".
  return finish(`audit:${run?.runId ?? "none"}`, d, {
    who:
      d.kind === "agent"
        ? `${clientName(client) ?? "Agent"} · deep audit`
        : d.kind === "unknown"
          ? KINDS.unknown.name
          : deep
            ? "Checks on this computer · the agent is not started"
            : "Checks on this computer · not AI",
    source: run ? "The audit's record on this computer" : "No audit record",
    actualClient: client,
    clientSource: client ? "recorded" : "none",
    repositoryKey: context.repositoryKey ?? null,
    head: run?.commit ?? null,
    sourceTime: run?.updatedAt ?? null,
    evidenceRef: run ? `audit:${run.runId}` : null,
    reason: run && !run.current ? "The ref has moved since: this is about an older commit" : null,
  });
}

/**
 * What found a finding: a fixed check on this computer, or an agent's report. The assurance is the
 * finding's own; an agent's report that nothing confirmed is not known to be true.
 */
export function findingActor(
  f: {
    fingerprint: string;
    assurance: "deterministic" | "confirmed" | "agent-reported" | "unverified";
    check: string;
  },
  context: { commit?: string | null; current?: boolean } = {},
): ActorPresentation {
  const fixed = f.assurance === "deterministic";
  const labels: Record<typeof f.assurance, Label> = {
    deterministic: { text: "Verified rule", tone: "ok" },
    confirmed: { text: "Confirmed", tone: "ok" },
    "agent-reported": { text: "Agent reported", tone: "info" },
    unverified: { text: "Unverified", tone: "warn", state: "unknown" },
  };
  return finish(
    `finding:${f.fingerprint}`,
    {
      kind: fixed ? "local-engine" : "agent",
      role: "inspector",
      state: f.assurance === "unverified" ? "unknown" : "idle",
      label: labels[f.assurance],
      activityLabel: fixed ? "A fixed check found this" : "An agent reported this",
      object: {
        kind: "evidence",
        label: f.check,
        detail: context.commit ? `commit ${context.commit.slice(0, 12)}` : undefined,
      },
    },
    {
      who: fixed ? "Checks on this computer · not AI" : "Agent · deep audit",
      source: "The audit's report",
      head: context.commit ?? null,
      freshness: context.current === false ? "stale" : "fresh",
    },
  );
}

/** What a rule's file and its evidence say, as far as an actor needs it. */
export interface RuleFacts {
  id: string;
  name: string;
  /** Whether a validation command was seen to run it (governance.ts `enforcement`). */
  runs: boolean;
  /** Whether the file is the base branch's own, another one, not there, or not readable. */
  standing: "base" | "other" | "missing" | "unreadable";
  /** Where the file stands, in the words of its own standing (governance.ts `standing`). */
  stands?: string;
  head?: string | null;
}

/** The guardian of a rule: this computer's reading of a policy file. Written down is not enforced. */
export function ruleActor(
  rule: RuleFacts | null,
  context: { repositoryKey?: string | null } = {},
): ActorPresentation {
  const d: Draft = !rule
    ? {
        kind: "local-engine",
        role: "guardian",
        state: "idle",
        activityLabel: "Choose a rule to see what it does",
      }
    : rule.standing === "missing" || rule.standing === "unreadable"
      ? {
          kind: "local-engine",
          role: "guardian",
          state: "unknown",
          label: {
            text: rule.standing === "missing" ? "No policy file" : "Not readable",
            tone: "warn",
            state: "unknown",
          },
          activityLabel: "The rule could not be read",
          object: { kind: "rule", label: rule.name },
        }
      : {
          kind: "local-engine",
          role: "guardian",
          state: "idle",
          label: rule.runs
            ? { text: "Seen to run", tone: "ok" }
            : { text: "Not verified", tone: "neutral" },
          activityLabel:
            rule.standing === "base"
              ? "The rule as the base branch has it"
              : "The rule as this folder has it · not known to be the base branch's",
          object: {
            kind: "rule",
            label: rule.name,
            detail:
              rule.stands ?? (rule.standing === "base" ? "On the base branch" : "In this folder"),
          },
        };
  return finish(`rule:${context.repositoryKey ?? ""}:${rule?.id ?? "none"}`, d, {
    who: "Policy as read on this computer · not AI",
    source: "The repository's policy files, and the validation commands that name them",
    repositoryKey: context.repositoryKey ?? null,
    head: rule?.head ?? null,
    evidenceRef: rule ? `rule:${rule.id}` : null,
  });
}

/** One search of the committed knowledge, as the window holds it. */
export interface SearchFacts {
  query: string;
  state: "none" | "searching" | "results" | "empty" | "failed";
  hits?: number;
  commit?: string | null;
  /** How it was matched, where the index says: "bm25", "semantic". */
  method?: string | null;
}

/**
 * What a search came to. "Nothing found" only when every repository that was asked answered: one
 * that could not be read makes the absence unknown, so the search failed.
 */
export function searchStateOf(v: {
  searching: boolean;
  searched: boolean;
  hits: number;
  answered: readonly boolean[];
}): SearchFacts["state"] {
  if (v.searching) return "searching";
  if (!v.searched) return "none";
  if (v.hits > 0) return "results";
  return v.answered.length === 0 || v.answered.some((ok) => !ok) ? "failed" : "empty";
}

/** The librarian: this computer's index. It is at work only while a search the person asked for runs. */
export function knowledgeActor(
  search: SearchFacts,
  context: { repositoryKey?: string | null } = {},
): ActorPresentation {
  const about = search.commit ? `commit ${search.commit.slice(0, 12)}` : undefined;
  const query: ContextObject = {
    kind: "source",
    label: `“${search.query.slice(0, 60)}”`,
    detail: about,
  };
  const table: Record<SearchFacts["state"], Draft> = {
    none: {
      kind: "local-engine",
      role: "librarian",
      state: "idle",
      activityLabel: "Nothing was searched",
    },
    searching: {
      kind: "local-engine",
      role: "librarian",
      state: "active",
      label: { text: "Searching", tone: "info", state: "running" },
      activityLabel: "Searching what the repository committed",
      object: query,
    },
    results: {
      kind: "local-engine",
      role: "librarian",
      state: "completed",
      label: { text: `${search.hits ?? 0} found`, tone: "ok", state: "complete" },
      activityLabel: `${search.hits ?? 0} recorded source${search.hits === 1 ? "" : "s"} match`,
      object: {
        kind: "source",
        label: `${search.hits ?? 0} source${search.hits === 1 ? "" : "s"}`,
        detail: [search.method, about].filter(Boolean).join(" · ") || undefined,
      },
    },
    empty: {
      kind: "local-engine",
      role: "librarian",
      state: "idle",
      label: { text: "Nothing found", tone: "neutral" },
      activityLabel: "No committed source matches",
      object: query,
    },
    failed: {
      kind: "local-engine",
      role: "librarian",
      state: "failed",
      label: { text: "Search failed", tone: "error", state: "failed" },
      activityLabel: "The search could not be read",
      object: query,
    },
  };
  return finish(`knowledge:${context.repositoryKey ?? ""}:${search.query}`, table[search.state], {
    who: "Index on this computer · not AI",
    source: "The repository's committed knowledge index",
    repositoryKey: context.repositoryKey ?? null,
    head: search.commit ?? null,
  });
}

/**
 * The repository's own validation of a job, apart from GitHub's checks: validated only where a
 * verified head was recorded, and then at that head.
 */
export function validationActor(
  v: { jobId: string; state: string; verifiedHead?: string | null; attempt?: number | null },
  context: { stale?: boolean } = {},
): ActorPresentation {
  const head = v.verifiedHead ? `commit ${v.verifiedHead.slice(0, 12)}` : undefined;
  const d: Draft = v.verifiedHead
    ? {
        kind: "local-engine",
        role: "verifier",
        state: "completed",
        label: { text: "Validated", tone: "ok", state: "complete" },
        activityLabel: "The repository's validation passed at this commit",
        object: { kind: "checks", label: "Verified head", detail: head },
      }
    : v.state === "verifying"
      ? {
          kind: "local-engine",
          role: "verifier",
          state: "verifying",
          activityLabel: "Validating the changes",
          object: {
            kind: "checks",
            label: "The repository's validation",
            detail: v.attempt ? `After attempt ${v.attempt}` : undefined,
          },
        }
      : {
          kind: "local-engine",
          role: "verifier",
          state: "idle",
          label: { text: "Not validated", tone: "neutral" },
          activityLabel: "No verified head is recorded",
        };
  return finish(`validation:${v.jobId}`, d, {
    who: "The repository's validation · not AI",
    source: "The job's record",
    jobId: v.jobId,
    head: v.verifiedHead ?? null,
    freshness: context.stale ? "stale" : "fresh",
  });
}

/** The window's own guidance, for a step of a flow the person is in. Never an agent. */
export function guideActor(step: {
  id: string;
  activity: string;
  state?: Extract<ActorState, "idle" | "active" | "completed" | "blocked" | "unknown">;
  label?: Label;
  object?: ContextObject;
}): ActorPresentation {
  return finish(
    `guide:${step.id}`,
    {
      kind: "guide",
      role: "neutral",
      state: step.state ?? "idle",
      label: step.label,
      activityLabel: step.activity,
      object: step.object,
    },
    {
      who: "Studio · not AI",
      source: "This window's own guidance",
    },
  );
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
const STILL: Motion = { beat: "none", token: null, ms: 0 };
const CHANGE: Motion = { beat: "state", token: "--motion-base", ms: 240 };
const ARRIVAL: Motion = { beat: "arrival", token: "--motion-slow", ms: 520 };

/** States that are simply there: a stop, a doubt and what was never started do not perform. */
const RESTS: ReadonlySet<ActorState> = new Set([
  "idle",
  "planned",
  "queued",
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

/** The catalogue the report and the guide print: one row per recorded change. */
export const MOTION_CATALOGUE: readonly {
  change: string;
  trigger: string;
  key: string;
  shows: string;
  motion: Motion;
  reduced: string;
}[] = [
  {
    change: "first sight, reload, remount, reconnect",
    trigger: "the first read of a record",
    key: "stableId",
    shows: "the state as it is",
    motion: STILL,
    reduced: "the same",
  },
  {
    change: "the same record read again",
    trigger: "a refresh or a duplicate event",
    key: "stableId + state + object",
    shows: "nothing changes",
    motion: STILL,
    reduced: "the same",
  },
  {
    change: "→ planned, queued, idle, cancelled",
    trigger: "the queue or the run's state",
    key: "stableId + state",
    shows: "a resting face, its words",
    motion: STILL,
    reduced: "the same",
  },
  {
    change: "→ stale, unknown",
    trigger: "a failed read; a state not known",
    key: "stableId + freshness",
    shows: "a resting face, qualified words",
    motion: STILL,
    reduced: "the same",
  },
  {
    change: "queued → preparing",
    trigger: "job state claimed or preparing",
    key: "job + attempt",
    shows: "the context arrives once",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "preparing → active",
    trigger: "job state running",
    key: "job + attempt",
    shows: "the specification arrives, eyes lit",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "active → verifying",
    trigger: "job state verifying",
    key: "job + attempt",
    shows: "the checks arrive, handed to the verifier",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "verifying → delivering",
    trigger: "job state delivering",
    key: "job + attempt",
    shows: "the pull request arrives, handed to the coordinator",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "→ waiting-input, waiting-approval",
    trigger: "a pending intervention; awaiting authorization",
    key: "job + request",
    shows: "the face looks up, the question arrives",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "→ blocked, failed",
    trigger: "job or run state",
    key: "job + attempt",
    shows: "the face changes once; nothing comes in",
    motion: CHANGE,
    reduced: "there at once",
  },
  {
    change: "→ completed",
    trigger: "job or run state completed",
    key: "job + attempt",
    shows: "the face settles, the report arrives",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "a later attempt",
    trigger: "a new attempt record",
    key: "job + attempt",
    shows: "another actor, the earlier one kept in the history",
    motion: ARRIVAL,
    reduced: "there at once",
  },
  {
    change: "window hidden or screen left",
    trigger: "visibility, unmount",
    key: "—",
    shows: "the latest state when it is seen again",
    motion: STILL,
    reduced: "the same",
  },
];

// ── Handoffs: what was passed on, between whom, as recorded ─────────────────────────────────────

export interface Handoff {
  id: string;
  from: { role: ActorRole; kind: ActorKind; who: string };
  to: { role: ActorRole; kind: ActorKind; who: string };
  object: ContextObject;
  /** What it is, in words: read without the drawing. */
  text: string;
}

/**
 * The handoff a job's recorded state stands for: who passed what to whom to get here. Only the
 * four the lifecycle records, and each only where its own condition is recorded: an attempt for the
 * agent, a return for the person's own changes, a pull request that still waits for a review.
 */
export function handoffOf(actor: ActorPresentation, job: JobSummary): Handoff | null {
  const named = actor.clientSource === "recorded" ? clientName(actor.actualClient) : null;
  const side = (role: ActorRole, kind: ActorKind, who: string) => ({ role, kind, who });
  const dispatcher = side("coordinator", "dispatcher", "Dispatcher");
  const agent = side("builder", "agent", named ?? "the agent");
  const verifier = side("verifier", "local-engine", "Validation");
  const make = (
    from: Handoff["from"],
    to: Handoff["to"],
    object: ContextObject,
    text: string,
  ): Handoff => ({ id: `${actor.stableId}:${actor.state}`, from, to, object, text });
  if (actor.freshness !== "fresh" || job.cancelRequested) return null;
  switch (job.state) {
    case "running":
      return actor.kind === "agent" && actor.attemptId && actor.object
        ? make(
            dispatcher,
            agent,
            actor.object,
            `The dispatcher handed ${actor.object.kind === "specification" ? "the specification" : "the follow-up"} to ${named ?? "the agent"}`,
          )
        : null;
    case "verifying":
      if (job.manual?.state === "returned")
        return make(
          side("builder", "human", "You"),
          verifier,
          { kind: "changes", label: "Your changes" },
          "The changes you returned are with validation",
        );
      return actor.attemptId
        ? make(
            agent,
            verifier,
            { kind: "changes", label: "The attempt's changes" },
            `${named ? `${named}'s` : "The agent's"} changes are with validation`,
          )
        : null;
    case "delivering":
      return make(
        verifier,
        dispatcher,
        { kind: "checks", label: "Validation result" },
        "Validation handed its result to the dispatcher for delivery",
      );
    case "completed":
      return awaitingReview(job)
        ? make(
            dispatcher,
            side("guardian", "human", "You"),
            pull(job) as ContextObject,
            `Pull request #${job.pullRequest} is with you for review`,
          )
        : null;
    default:
      return null;
  }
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
