/**
 * The actors of the screens that are read when they are opened (issue #227): an audit and its
 * findings, a rule, a search, a job's validation, a flow's guidance, the lifecycle's stages, the
 * handoffs of a job and the motion catalogue. The vocabulary, the job's own actor and what moves are
 * in `actors.ts`, which the first screen needs; this module is kept out of the first script. Pure,
 * tested with it (ui/test/actors.test.ts).
 */
import {
  type ActorKind,
  type ActorPresentation,
  type ActorRole,
  type ActorState,
  ARRIVAL,
  CHANGE,
  type ContextObject,
  clientName,
  type Draft,
  finish,
  KINDS,
  type Motion,
  pull,
  ROLES,
  STILL,
} from "./actors.ts";
import type { StageId } from "./execution.ts";
import type { Label } from "./model.ts";
import { awaitingReview } from "./presentation.ts";
import type { JobSummary } from "./types.ts";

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
 * A deep audit shows an agent only where its launch is evidenced: the investigation ended with a
 * result of its own (pass or findings), or the report names the client it used. "Running" is not
 * that: the engine records the investigation as running before it checks again that an agent can
 * start, so until it ends the agent's launch is said to be not confirmed. The agent is named only
 * where a report names its client.
 */
export function auditActor(
  run: AuditFacts | null,
  context: { repositoryKey?: string | null; mode?: "quick" | "deep" } = {},
): ActorPresentation {
  const mode = run?.mode ?? context.mode ?? "quick";
  const deep = mode === "deep";
  const investigation = run?.checks.find((c) => c.id === "deep.investigation");
  // Evidence of a launch: a result that only an agent gives, or a report that names its client.
  // Running, failed, incomplete, not checked, not applicable and cancelled are not.
  const agentSeen =
    deep &&
    !!investigation &&
    (["pass", "findings"].includes(investigation.state) ||
      (!!run?.client &&
        !["pending", "not-checked", "not-applicable"].includes(investigation.state)));
  const unconfirmed = deep && investigation?.state === "running";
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
            : unconfirmed
              ? "The investigation is recorded as started · the agent's launch is not confirmed"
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
            ? unconfirmed
              ? "Checks on this computer · an agent's launch is not confirmed"
              : "Checks on this computer · the agent is not started"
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

export interface FlowEnd {
  role: ActorRole;
  kind: ActorKind;
  who: string;
  /** The runner as recorded, where this end is a recorded agent: its face's accent. */
  client?: string | null;
}
export interface Handoff {
  /** The subject and what was passed: another one is another handoff, the same read again is not. */
  id: string;
  from: FlowEnd;
  to: FlowEnd;
  object: ContextObject;
  /**
   * `done`: recorded as passed on. `stopped`: it did not get past a boundary, which is named.
   * `planned`: the next handoff of the lifecycle, not reached. Nothing else is drawn.
   */
  status: "done" | "stopped" | "planned";
  /** `back`: what failed went back to a next attempt. */
  way: "forward" | "back";
  boundary?: { label: string; detail?: string } | null;
  /** All of it, in words: read without the drawing. */
  text: string;
}

const end = (
  role: ActorRole,
  kind: ActorKind,
  who: string,
  client: string | null = null,
): FlowEnd => ({ role, kind, who, client });
const DISPATCHER = end("coordinator", "dispatcher", "Dispatcher");
const VALIDATION = end("verifier", "local-engine", "Validation");
const YOU = end("neutral", "human", "You");

/**
 * The handoff a job's recorded state stands for: who passed what to whom to get here, where it
 * stopped, or what the lifecycle does next. Each is drawn only where its own condition is recorded:
 * an attempt for the agent, a return for the person's own changes, a pull request that still waits.
 * A stale read, a cancellation, an unknown outcome and a state this version does not know have none.
 */
export function handoffOf(actor: ActorPresentation, job: JobSummary): Handoff | null {
  if (actor.freshness !== "fresh" || job.cancelRequested || !actor.jobId) return null;
  const named = actor.clientSource === "recorded" ? clientName(actor.actualClient) : null;
  const agent = end(
    "builder",
    "agent",
    named ?? "the agent",
    actor.clientSource === "recorded" ? (actor.actualClient ?? null) : null,
  );
  const attempt = actor.attemptId ?? 0;
  const make = (
    what: string,
    from: FlowEnd,
    to: FlowEnd,
    object: ContextObject,
    text: string,
    more: Partial<Handoff> = {},
  ): Handoff => ({
    id: `job:${actor.jobId}:${attempt}:${what}`,
    from,
    to,
    object,
    status: "done",
    way: "forward",
    boundary: null,
    text,
    ...more,
  });
  const work = actor.object;
  const spec = { kind: "specification" as const, label: "Specification" };
  if (job.manual?.state === "active")
    return make(
      "manual",
      DISPATCHER,
      YOU,
      { kind: "context", label: "The job's checkout" },
      "The job is with you, in your own terminal",
    );
  if (job.intervention?.state === "pending")
    return job.intervention.kind === "permission"
      ? make(
          "permission",
          agent,
          YOU,
          { kind: "rule", label: "Permission request" },
          `${named ?? "The agent"} asks you for a permission`,
        )
      : make(
          "question",
          agent,
          YOU,
          { kind: "question", label: "Question" },
          `${named ?? "The agent"} asks you a question`,
        );
  switch (job.state) {
    case "discovered":
    case "awaiting_authorization":
      return make(
        "approval",
        DISPATCHER,
        YOU,
        { kind: "plan", label: "Approval request" },
        "The dispatcher asks for your approval",
      );
    case "ready":
    case "claimed":
    case "preparing":
      return make(
        "launch",
        DISPATCHER,
        end("builder", "agent", "the agent"),
        job.state === "ready" ? spec : { kind: "context", label: "Context" },
        "Next: the dispatcher starts an agent with the specification",
        { status: "planned" },
      );
    case "running":
      if (actor.kind !== "agent" || !attempt || !work) return null;
      if (job.followUpOf)
        return make(
          "follow-up",
          job.followUpOf.trigger === "ci" ? end("verifier", "dispatcher", "GitHub's checks") : YOU,
          agent,
          work,
          `${job.followUpOf.trigger === "ci" ? "Failed checks" : "A review"} went back to ${named ?? "the agent"} as follow-up round ${job.followUpOf.round}`,
          { way: "back" },
        );
      return make(
        "work",
        DISPATCHER,
        agent,
        work,
        `The dispatcher handed ${work.kind === "specification" ? "the specification" : "the follow-up"} to ${named ?? "the agent"}`,
      );
    case "verifying":
      if (job.manual?.state === "returned")
        return make(
          "returned",
          end("builder", "human", "You"),
          VALIDATION,
          { kind: "changes", label: "Your changes" },
          "The changes you returned are with validation",
        );
      return attempt
        ? make(
            "changes",
            agent,
            VALIDATION,
            { kind: "changes", label: "Changes" },
            `${named ? `${named}'s` : "The agent's"} changes are with validation`,
          )
        : null;
    case "delivering":
      return make(
        "result",
        VALIDATION,
        DISPATCHER,
        { kind: "checks", label: "Validation result" },
        "Validation handed its result to the dispatcher for delivery",
      );
    case "completed":
      return awaitingReview(job)
        ? make(
            "review",
            DISPATCHER,
            YOU,
            pull(job) as ContextObject,
            `Pull request #${job.pullRequest} is with you for review`,
          )
        : null;
    case "blocked":
      return actor.kind === "agent"
        ? make(
            "blocked",
            agent,
            VALIDATION,
            { kind: "changes", label: "Changes" },
            `${named ?? "The agent"} stopped: its changes did not reach validation`,
            { status: "stopped", boundary: { label: "Blocked", detail: job.reason ?? undefined } },
          )
        : make(
            "refused",
            DISPATCHER,
            end("builder", "agent", "the agent"),
            spec,
            "A launch check stopped it: no agent was started",
            {
              status: "stopped",
              boundary: {
                label: "Launch check",
                detail: job.preflight?.check ?? job.reason ?? undefined,
              },
            },
          );
    case "failed":
      return actor.role === "verifier"
        ? make(
            "validation-failed",
            attempt ? agent : end("builder", "agent", "the agent"),
            DISPATCHER,
            { kind: "changes", label: "Changes" },
            "Validation failed: the changes were not delivered",
            {
              status: "stopped",
              boundary: { label: "Validation failed", detail: job.reason ?? undefined },
            },
          )
        : null;
    default:
      return null;
  }
}

/** One end of a handoff as something to draw: a recorded agent's face, or the tile of what it is. */
export const endActor = (e: FlowEnd): ActorPresentation =>
  finish(
    `end:${e.kind}:${e.role}:${e.client ?? ""}`,
    { kind: e.kind, role: e.role, state: "idle", activityLabel: e.who },
    {
      who: e.who,
      source: "",
      actualClient: e.client ?? null,
      clientSource: e.client ? "recorded" : "none",
    },
  );

/** A step that is the person's own, in this window: nothing is handed to an agent and nothing starts. */
export function localFlow(
  id: string,
  from: FlowEnd,
  to: FlowEnd,
  object: ContextObject,
  text: string,
  more: Partial<Handoff> = {},
): Handoff {
  return { id, from, to, object, status: "done", way: "forward", boundary: null, text, ...more };
}
export const flowEnd = end;

/** What reads a rule, and whether a validation command was seen to run it: a boundary where none was. */
export function ruleFlow(rule: RuleFacts, runBy: string): Handoff {
  return localFlow(
    `rule:${rule.id}`,
    end("guardian", "local-engine", "Policy file"),
    end("verifier", "local-engine", "Validation"),
    { kind: "rule", label: rule.name },
    rule.runs
      ? `A validation command runs this rule: ${runBy}`
      : `No validation command was seen to run this rule. ${runBy}`,
    rule.runs ? {} : { status: "stopped", boundary: { label: "Not verified" } },
  );
}

/** What a search came to: sources that the index returned to the person, or where it stopped. */
export function searchFlow(search: SearchFacts): Handoff | null {
  const index = end("librarian", "local-engine", "Index on this computer");
  const about = search.commit ? `commit ${search.commit.slice(0, 12)}` : undefined;
  const id = `knowledge:${search.query}:${search.state}:${search.hits ?? 0}`;
  if (search.state === "results")
    return localFlow(
      id,
      index,
      YOU,
      {
        kind: "source",
        label: `${search.hits} source${search.hits === 1 ? "" : "s"}`,
        detail: about,
      },
      `The index returned ${search.hits} source${search.hits === 1 ? "" : "s"} for “${search.query}”`,
    );
  if (search.state === "failed")
    return localFlow(
      id,
      index,
      YOU,
      { kind: "source", label: `“${search.query.slice(0, 40)}”` },
      "The search could not be read in every repository: what is missing is not known",
      { status: "stopped", boundary: { label: "Search failed" } },
    );
  if (search.state === "empty")
    return localFlow(
      id,
      index,
      YOU,
      { kind: "source", label: `“${search.query.slice(0, 40)}”` },
      `No committed source matches “${search.query}”`,
      { status: "stopped", boundary: { label: "Nothing found" } },
    );
  return null;
}

/** A deep audit's two parts: this computer's checks, and an agent only where its launch is recorded. */
export function auditFlow(run: AuditFacts, actor: ActorPresentation): Handoff | null {
  if (run.mode !== "deep") return null;
  const investigation = run.checks.find((c) => c.id === "deep.investigation");
  const checks = end("inspector", "local-engine", "Checks on this computer");
  const agent = end(
    "inspector",
    "agent",
    actor.kind === "agent" ? (clientName(actor.actualClient) ?? "Agent") : "Agent",
    actor.kind === "agent" ? (actor.actualClient ?? null) : null,
  );
  const object: ContextObject = { kind: "evidence", label: "The commit's copy" };
  const id = `audit:${run.runId}:${investigation?.state ?? "none"}:${actor.kind}`;
  if (actor.kind === "agent")
    return localFlow(id, checks, agent, object, "An agent investigated a copy of the commit");
  if (investigation?.state === "running")
    return localFlow(
      id,
      checks,
      agent,
      object,
      "The investigation is recorded as started. That an agent was launched is not confirmed",
      { status: "planned" },
    );
  if (
    investigation &&
    ["not-checked", "not-applicable", "cancelled", "failed", "incomplete"].includes(
      investigation.state,
    )
  )
    return localFlow(id, checks, agent, object, "No agent investigation is recorded", {
      status: "stopped",
      boundary: {
        label:
          investigation.state === "cancelled"
            ? "Cancelled"
            : investigation.state === "failed"
              ? "Failed"
              : "Not run",
      },
    });
  return localFlow(
    id,
    checks,
    agent,
    object,
    "Planned: an agent investigates after the fixed checks. None was launched",
    { status: "planned" },
  );
}
