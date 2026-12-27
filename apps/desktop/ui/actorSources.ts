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
 * result of its own (pass or findings). The client a report names is the one that was chosen, and
 * is used only to name an agent that such a result evidences. "Running" is not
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
  // Evidence of a launch: a result that only an agent gives. The report's client is not: the engine
  // writes the client it chose before any process exists, also when the agent could not be started.
  // Running, failed, incomplete, cancelled, not checked and not applicable are not evidence either.
  const agentSeen = deep && !!investigation && ["pass", "findings"].includes(investigation.state);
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
              ? "Checks on this computer · not AI"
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
            ? { text: "Named by a command", tone: "info" }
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
  /** A pose the record gives this end itself (checks that failed), over the verb's own. */
  pose?: Pose;
}
export interface Handoff {
  /** The subject and what was passed: another one is another handoff, the same read again is not. */
  id: string;
  from: FlowEnd;
  to: FlowEnd;
  object: ContextObject;
  /**
   * `done`: recorded as passed on. `stopped`: it did not get past a boundary, which is named.
   * `planned`: the next handoff of the lifecycle, not reached. `unproven`: a step of it is recorded
   * (a launch), and that it arrived is not: the thing is still drawn at its source.
   */
  status: "done" | "stopped" | "planned" | "unproven";
  /** What is done with the thing: how it is drawn and how it moves (`VERBS`). */
  verb: Verb;
  /** The verb's mark is not earned here: the record does not say that everything passed. */
  unmarked?: boolean;
  /** What in the record proves the status, in words: read on request. */
  proof: string;
  /** `back`: what failed went back to a next attempt. */
  way: "forward" | "back";
  /** `unknown`: nothing was stopped; the record ends here. Drawn as a doubt, not as a failure. */
  boundary?: { label: string; detail?: string; unknown?: boolean } | null;
  /** What is said of a receiver that nothing reached, where "not reached" is not it (a relation). */
  missed?: string;
  /** From a read that failed: the handoff as it was last read, drawn as that and never moving. */
  lastRead?: boolean;
  /** All of it, in words: read without the drawing. */
  text: string;
}

/**
 * One verb for each kind of recorded step, and what its two ends do (#227, R2). The verb decides the
 * shape of the thing, its path and the props, in one place (styles.css `[data-verb]`): a view never
 * chooses a gesture. A pose is only ever what the record says of that end.
 */
export type Pose = "rest" | "work" | "ask" | "decide" | "check" | "review" | "stopped" | "gather";
export type Verb =
  | "hold"
  | "start"
  | "check"
  | "result"
  | "ask"
  | "answer"
  | "deliver"
  | "stop"
  | "return"
  | "find"
  | "take"
  | "relate";
export const VERBS: Record<Verb, { from: Pose; to: Pose; mark?: "pass" | "stop" | "answer" }> = {
  hold: { from: "rest", to: "rest" },
  start: { from: "rest", to: "work" },
  check: { from: "rest", to: "check" },
  result: { from: "check", to: "rest", mark: "pass" },
  ask: { from: "ask", to: "decide" },
  answer: { from: "rest", to: "rest", mark: "answer" },
  // No mark: a pull request that waits for review is neither approved nor merged.
  deliver: { from: "rest", to: "review" },
  stop: { from: "rest", to: "rest", mark: "stop" },
  return: { from: "rest", to: "work" },
  find: { from: "gather", to: "rest" },
  take: { from: "rest", to: "rest" },
  relate: { from: "rest", to: "rest" },
};
/** The glyph of a pose, held at the side of who takes it; at rest there is none. */
export const PROPS: Record<Pose, string | null> = {
  rest: null,
  work: "i-lucide-wrench",
  ask: "i-lucide-hand",
  decide: "i-lucide-hourglass",
  check: "i-lucide-scan-search",
  review: "i-lucide-eye",
  stopped: "i-lucide-x",
  gather: "i-lucide-search",
};

const end = (
  role: ActorRole,
  kind: ActorKind,
  who: string,
  client: string | null = null,
): FlowEnd => ({ role, kind, who, client });
/** A reason or a check's name as it may be drawn: text of the record, bounded. */
const short = (text: string | null | undefined): string | undefined =>
  typeof text === "string" && text ? text.slice(0, 80) : undefined;
/** The dispatcher's reasons for a job that validation itself refused. */
const refusedByValidation = (reason: string | null | undefined): boolean =>
  /^(verify|verification|validation)-?(failed)?$/.test(reason ?? "");
/** Whether an answer was used up: the launch that took it ran. One whose spawn failed gives it back. */
const stillAnswered = (by: number | null | undefined, attempts: HandoffRecord["attempts"]) =>
  typeof by === "number" && attempts?.find((a) => a.n === by)?.started !== false;
/** What the job's own record adds to the queue's summary. Not read: less is drawn, never guessed. */
export interface HandoffRecord {
  attempts?: readonly { n?: number; started?: boolean; startedAt?: string }[];
  /** `verify`: the work is kept, and validated next without a launch. */
  resumeAt?: string | null;
  verifiedHead?: string | null;
  intervention?: { answer?: { consumedBy?: number | null } | null } | null;
  authorization?: { authorization?: { deferrals?: readonly unknown[] | null } | null } | null;
  recovery?: { action?: string | null } | null;
}
const DISPATCHER = end("coordinator", "dispatcher", "Dispatcher");
const VALIDATION = end("verifier", "local-engine", "Validation");
const YOU = end("neutral", "human", "You");

/**
 * The handoff a job's recorded state stands for: who passed what to whom to get here, where it
 * stopped, or what the lifecycle does next. Each is drawn only where its own condition is recorded:
 * an attempt for the agent, a return for the person's own changes, a pull request that still waits.
 * A stale read, a cancellation, an unknown outcome and a state this version does not know have none.
 */
export function handoffOf(
  actor: ActorPresentation,
  job: JobSummary,
  record: HandoffRecord | null = null,
): Handoff | null {
  if (actor.freshness === "unknown" || job.cancelRequested || !actor.jobId) return null;
  // From a read that failed the last handoff stays where it was, marked as last read: taking it
  // away would lose who held what, and shift the page under the person.
  const lastRead = actor.freshness === "stale";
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
    verb: Verb,
    proof: string,
    from: FlowEnd,
    to: FlowEnd,
    object: ContextObject,
    text: string,
    more: Partial<Handoff> = {},
  ): Handoff => ({
    id: `job:${actor.jobId}:${attempt}:${what}`,
    verb,
    proof,
    from,
    to,
    object,
    status: "done",
    way: "forward",
    boundary: null,
    text: lastRead ? `As last read: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text,
    ...(lastRead ? { lastRead } : {}),
    ...more,
  });
  const work = actor.object;
  const verified = !!record?.verifiedHead;
  const deferred = (record?.authorization?.authorization?.deferrals?.length ?? 0) > 0;
  const spec = { kind: "specification" as const, label: "Specification" };
  // Whose changes they are: the person's where the job was returned from their terminal.
  // A launch after the return makes them the agent's again, and only the record tells the two apart.
  const gaveBack = job.manual?.state === "returned" ? (job.manual.returnedAt ?? "") : null;
  const relaunched =
    gaveBack !== null &&
    (record?.attempts ?? []).some((a) => a.started !== false && (a.startedAt ?? "") > gaveBack);
  const undecided = gaveBack !== null && attempt > 0 && !record;
  const returned = gaveBack !== null && !relaunched && !undecided;
  const changedBy = undecided
    ? end("builder", "unknown", "The job's work")
    : returned
      ? end("builder", "human", "You")
      : attempt
        ? agent
        : end("builder", "agent", "the agent");
  const changes: ContextObject = { kind: "changes", label: returned ? "Your changes" : "Changes" };
  const result: ContextObject = {
    kind: "checks",
    label: returned ? "Result for your changes" : "Validation result",
  };
  // A follow-up whose round the record does not give as a number draws nothing.
  const round = job.followUpOf && typeof job.followUpOf.round === "number" ? job.followUpOf : null;
  if (job.manual?.state === "active")
    return make(
      "manual",
      "take",
      "The job's record: you took it over",
      DISPATCHER,
      YOU,
      { kind: "context", label: "The job's checkout" },
      "The job is with you, in your own terminal",
    );
  if (job.intervention?.state === "pending")
    return job.intervention.kind === "permission"
      ? make(
          "permission",
          "ask",
          "The job's record: a permission request that waits",
          agent,
          YOU,
          { kind: "rule", label: "Permission request" },
          `${named ?? "The agent"} asks you for a permission`,
        )
      : make(
          "question",
          "ask",
          "The job's record: a question that waits",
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
        "ask",
        "The queue: this job waits for an authorization",
        DISPATCHER,
        YOU,
        {
          kind: "plan",
          label: attempt ? "Approval request" : "Approval request · nothing launched",
        },
        attempt
          ? "The dispatcher asks for your approval"
          : "The dispatcher asks for your approval. Nothing has been launched",
      );
    case "ready":
    case "claimed":
    case "preparing":
      // The person's own answer, recorded and not yet handed to a launch.
      if (
        job.intervention?.answered &&
        record &&
        !stillAnswered(record.intervention?.answer?.consumedBy, record.attempts)
      )
        return make(
          "answer",
          "answer",
          "The job's record: the request has an answer",
          YOU,
          DISPATCHER,
          { kind: "question", label: "Your answer" },
          "Your answer is recorded. The dispatcher gives it to the next launch",
        );
      if (record?.resumeAt === "verify")
        return make(
          "kept",
          "hold",
          "The job's record: it goes on at validation",
          changedBy,
          VALIDATION,
          { kind: "changes", label: "The work so far" },
          "Next: the work that is kept is validated. No agent is launched for it",
          { status: "planned" },
        );
      // Work was done, and what comes next is not said by the summary, or is another step than a launch.
      if (
        (attempt > 0 || job.manual) &&
        (!record ||
          (record.recovery?.action && !["none", "launch"].includes(record.recovery.action)))
      )
        return null;
      return make(
        "launch",
        "hold",
        "The queue: no launch is recorded for this step",
        DISPATCHER,
        end("builder", "agent", "the agent"),
        job.state === "ready" ? spec : { kind: "context", label: "Context" },
        "Next: the dispatcher starts an agent with the specification",
        { status: "planned" },
      );
    case "running":
      if (!attempt || !work) return null;
      // The state, the count and the runner's name are written before the process is: with no more
      // than that the specification has not left the dispatcher.
      if (actor.launch !== "started")
        return actor.launch === "not-started"
          ? make(
              "not-started",
              "stop",
              "The attempt's record: its process could not be started",
              DISPATCHER,
              agent,
              spec,
              "The agent could not be started: no process ran",
              { status: "stopped", boundary: { label: "Not started" } },
            )
          : make(
              "launch-recorded",
              "hold",
              "The queue: a launch is recorded. No process is",
              DISPATCHER,
              agent,
              spec,
              `The specification is still with the dispatcher: that ${named ?? "the agent"} started is not confirmed`,
              { status: "unproven" },
            );
      if (job.followUpOf && !round) return null;
      if (round)
        // A review is a reviewer's: the record does not say that it was the person at this window.
        return make(
          "follow-up",
          "return",
          "The follow-up's own record, and a process recorded as started",
          round.trigger === "ci"
            ? { ...end("verifier", "unknown", "GitHub's checks"), pose: "stopped" }
            : end("neutral", "human", "A reviewer"),
          agent,
          work,
          `${round.trigger === "ci" ? "Failed checks" : "A review"} went back to ${named ?? "the agent"} as follow-up round ${round.round}`,
          { way: "back" },
        );
      return make(
        "work",
        "start",
        "The dispatcher recorded the agent's process. That the agent took the work in is not recorded",
        DISPATCHER,
        agent,
        work,
        `The dispatcher started ${named ?? "the agent"} with ${job.kind === "revision" ? "the revision" : "the specification"}`,
      );
    case "verifying":
      if (!returned && !attempt) return null;
      return make(
        returned ? "returned" : "changes",
        "check",
        "The queue: the job is in validation",
        changedBy,
        VALIDATION,
        changes,
        returned
          ? "The changes you returned are with validation"
          : `${named ? `${named}'s` : "The agent's"} changes are with validation`,
      );
    case "delivering":
      return make(
        "result",
        "result",
        deferred
          ? "The job's record: verified for a draft; the checks you took on yourself were not run"
          : verified
            ? "The job's record: a verified head"
            : "The queue: delivery starts after validation",
        VALIDATION,
        DISPATCHER,
        { kind: "checks", label: "Validation result" },
        "Validation handed its result to the dispatcher for delivery",
        { unmarked: !verified || deferred },
      );
    case "completed":
      return awaitingReview(job) && typeof job.pullRequest === "number"
        ? make(
            "review",
            "deliver",
            "The queue: a pull request that waits for its merge",
            DISPATCHER,
            YOU,
            pull(job) as ContextObject,
            `Pull request #${job.pullRequest} is with you for review`,
          )
        : null;
    case "blocked":
      // Where a blocked job stopped is said only where the record says it: a launch check before any
      // agent, or validation's own refusal. A job blocked for any other reason (a limit, a moved
      // head, a cancellation, a retry that was refused) may have stopped before, in or after
      // validation, so no line is drawn for it.
      if (actor.kind === "local-engine") {
        // A launch check is named only where the reason is one. Otherwise only this is known: that
        // nothing was launched.
        const check = /^preflight/.test(job.reason ?? "");
        const spawn = actor.launch === "not-started";
        return make(
          "refused",
          "stop",
          job.reason
            ? `The queue's reason: ${short(job.reason)}`
            : "The queue: blocked, with no launch",
          DISPATCHER,
          end("builder", "agent", "the agent"),
          spec,
          check
            ? "Stopped at a launch check"
            : spawn
              ? "The agent could not be started: no process ran"
              : "Stopped before an agent was launched",
          {
            status: "stopped",
            boundary: {
              label: check ? "Launch check" : spawn ? "Not started" : "Not launched",
              detail: short((check ? job.preflight?.check : null) ?? job.reason),
            },
          },
        );
      }
      // A verdict of validation makes a job "failed". Blocked at it means that it did not judge the
      // work: something else was in the way (uncommitted files, another head, a missing trailer).
      return refusedByValidation(job.reason)
        ? make(
            "not-validated",
            "stop",
            `The queue's reason: ${short(job.reason)}`,
            changedBy,
            VALIDATION,
            changes,
            "Stopped at validation, without a verdict on the work",
            { status: "stopped", boundary: { label: "Not validated", detail: short(job.reason) } },
          )
        : null;
    case "failed":
      return actor.role === "verifier"
        ? make(
            "validation-failed",
            "stop",
            `The queue's reason: ${short(job.reason)}`,
            VALIDATION,
            DISPATCHER,
            result,
            "Validation failed: nothing went on to delivery",
            { status: "stopped", boundary: { label: "Failed", detail: short(job.reason) } },
          )
        : null;
    default:
      return null;
  }
}

/** A step that is the person's own, in this window: nothing is handed to an agent and nothing starts. */
export function localFlow(
  id: string,
  from: FlowEnd,
  to: FlowEnd,
  object: ContextObject,
  text: string,
  more: Partial<Handoff> & { verb: Verb; proof: string },
): Handoff {
  return { id, from, to, object, status: "done", way: "forward", boundary: null, text, ...more };
}
export const flowEnd = end;

/**
 * A rule, from what declares it to what would run it (#227, R2). What the file declares and what
 * enforces it are two things: a command that names the rule is the repository's configuration, not a
 * run, so the line is planned; where nothing was seen to name it, the line stops there.
 */
export function ruleFlow(rule: RuleFacts, runBy: string, declared = "a rule"): Handoff {
  const file = end("guardian", "local-engine", "Policy file");
  const to = end("verifier", "local-engine", "Validation");
  const object: ContextObject = { kind: "rule", label: rule.name };
  const id = `rule:${rule.id}`;
  return rule.runs
    ? localFlow(id, file, to, object, `Declared: ${declared}. Configured to run: ${runBy}`, {
        status: "planned",
        verb: "relate",
        missed: "configured",
        proof: "The policy file and the configured commands. No run is recorded here",
      })
    : localFlow(
        id,
        file,
        to,
        object,
        `Declared: ${declared}. Enforcement not verified: ${runBy.replace(/^Not seen: /, "")}`,
        {
          status: "stopped",
          verb: "relate",
          missed: "not known",
          proof: "The policy file and the configured commands: none names it",
          boundary: { label: "No run seen", unknown: true },
        },
      );
}

/** The chosen domain and what it imports, as the analyzers counted it: no agent, and no run of a check. */
export function domainFlow(d: {
  id: string;
  imports: readonly { to: string; listed: boolean }[];
  /** What the rules reported about it, in their own words. */
  findings: readonly string[];
  complete: boolean;
}): Handoff {
  const n = d.imports.length;
  const others = d.imports.filter((e) => !e.listed).map((e) => e.to);
  const [unlisted, reported] = [others.length, d.findings.length];
  const what = `${n} import${n === 1 ? "" : "s"}`;
  const from = end("coordinator", "unknown", d.id);
  const to = end("guardian", "local-engine", "The policy's list");
  const object: ContextObject = { kind: "graph", label: what };
  const id = `domain:${d.id}:${n}:${unlisted}:${reported}`;
  const proof = d.complete
    ? "The analyzers' count of the source, against the architecture policy"
    : "The analyzers' count of the source, which is not complete";
  if (unlisted || reported)
    return localFlow(
      id,
      from,
      to,
      object,
      [
        unlisted
          ? `${d.id} imports ${others.slice(0, 3).join(", ")}${unlisted > 3 ? ` and ${unlisted - 3} more` : ""}, which the policy's list does not name.`
          : "",
        reported
          ? `Reported: ${d.findings[0]}${reported > 1 ? ` And ${reported - 1} more, below.` : ""}`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
      {
        status: "stopped",
        verb: "check",
        missed: unlisted ? "not all in it" : "see what was reported",
        proof,
        boundary: { label: unlisted ? `${unlisted} not listed` : `${reported} reported` },
      },
    );
  return localFlow(
    id,
    from,
    to,
    object,
    !n
      ? `${d.id} imports no other domain`
      : d.complete
        ? `Every import of ${d.id} is in the policy's list`
        : `Every import of ${d.id} that was read is in the policy's list. Not everything was read`,
    {
      verb: n && d.complete ? "result" : "relate",
      status: n ? "done" : "planned",
      missed: "nothing to check",
      proof,
    },
  );
}

/** What a search came to: sources that the index returned to the person, or where it stopped. */
export function searchFlow(search: SearchFacts): Handoff | null {
  const index = end("librarian", "local-engine", "Index on this computer");
  const about = search.commit ? `commit ${search.commit.slice(0, 12)}` : undefined;
  const id = `knowledge:${search.query}:${search.state}:${search.hits ?? 0}`;
  const found = `${search.hits ?? 0} source${search.hits === 1 ? "" : "s"}`;
  const asked: ContextObject = { kind: "source", label: `“${search.query.slice(0, 40)}”` };
  const proof = "The index's answer to this search";
  if (search.state === "results")
    return localFlow(
      id,
      index,
      YOU,
      { kind: "source", label: found, detail: about },
      `The index returned ${found} for “${search.query}”`,
      { verb: "find", proof },
    );
  if (search.state === "failed")
    return localFlow(
      id,
      index,
      YOU,
      asked,
      "The search could not be read in every repository: what is missing is not known",
      { status: "stopped", verb: "stop", proof, boundary: { label: "Search failed" } },
    );
  if (search.state === "empty")
    return localFlow(id, index, YOU, asked, `No committed source matches “${search.query}”`, {
      status: "stopped",
      verb: "find",
      proof,
      boundary: { label: "Nothing found", unknown: true },
    });
  return null;
}

/** A deep audit's two parts: this computer's checks, and an agent only where its launch is recorded. */
export function auditFlow(run: AuditFacts, actor: ActorPresentation): Handoff | null {
  if (run.mode !== "deep") return null;
  const investigation = run.checks.find((c) => c.id === "deep.investigation");
  const state = investigation?.state ?? "none";
  const checks = end("inspector", "local-engine", "Checks on this computer");
  const seen = actor.kind === "agent";
  const agent = end(
    "inspector",
    "agent",
    seen ? (clientName(actor.actualClient) ?? "Agent") : "Agent",
    seen ? (actor.actualClient ?? null) : null,
  );
  const object: ContextObject = { kind: "evidence", label: "The commit's copy" };
  const id = `audit:${run.runId}:${state}:${actor.kind}`;
  const flow = (text: string, more: Partial<Handoff> & { verb: Verb; proof: string }) =>
    localFlow(id, checks, agent, object, text, more);
  if (seen)
    return flow("An agent investigated a copy of the commit", {
      // Investigated, not passed: what it found is in the report.
      verb: "check",
      proof: "The investigation ended with a result of its own",
    });
  if (state === "running")
    return flow(
      "The investigation is recorded as started. That an agent was launched is not confirmed",
      {
        status: "unproven",
        verb: "hold",
        proof: "The audit's record: written before it is known that an agent can start",
      },
    );
  if (["not-checked", "not-applicable", "cancelled", "failed", "incomplete"].includes(state))
    return flow(
      state === "failed"
        ? "The investigation failed. Whether an agent ran is not recorded"
        : "No agent investigation is recorded",
      {
        status: "stopped",
        verb: "stop",
        proof: `The audit's record: the investigation is "${state}"`,
        boundary: {
          label: state === "cancelled" ? "Cancelled" : state === "failed" ? "Failed" : "Not run",
        },
      },
    );
  return flow("Planned: an agent investigates after the fixed checks. None was launched", {
    status: "planned",
    verb: "hold",
    proof: "The audit's plan",
  });
}
