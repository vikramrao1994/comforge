/**
 * Agent identity and observed state (issue #201, R8–R10). Pure, tested as a truth table
 * (ui/test/agents.test.ts). The identity itself and its expressions are the website's
 * (apps/website/app/utils/agentIdentity.ts, one source since #203), re-exported here.
 * A state is what the dispatcher recorded (the queue's job, the job record's attempts, the
 * window's freshness), never a guess: no "thinking", no progress, no availability. A handoff is
 * drawn only when the ledger records a later attempt by a different runner.
 */

import { type AgentIdentity, identity } from "../../website/app/utils/agentIdentity.ts";
import type { AttemptRecord } from "./execution.ts";
import type { Label } from "./model.ts";
import { latestAttempt, launchProof, START_UNCONFIRMED } from "./presentation.ts";
import type { JobSummary } from "./types.ts";

export {
  type AgentIdentity,
  type Expression,
  expressionOf,
  identity,
} from "../../website/app/utils/agentIdentity.ts";

export type AgentState =
  | "approval"
  | "queued"
  | "preparing"
  | "running"
  | "unconfirmed"
  | "question"
  | "blocked-before-launch"
  | "blocked"
  | "verifying"
  | "delivering"
  | "completed"
  | "failed"
  | "cancelled"
  | "uncertain"
  | "stale"
  | "unknown";

const STATES: Record<AgentState, Label> = {
  approval: { text: "Approval required", tone: "warn" },
  queued: { text: "Queued", tone: "neutral" },
  preparing: { text: "Preparing", tone: "info" },
  running: { text: "Running", tone: "info" },
  unconfirmed: START_UNCONFIRMED,
  question: { text: "Needs an answer", tone: "warn" },
  "blocked-before-launch": { text: "Blocked before launch", tone: "error" },
  blocked: { text: "Blocked", tone: "error" },
  verifying: { text: "Verifying", tone: "info" },
  delivering: { text: "Delivering", tone: "info" },
  completed: { text: "Job completed", tone: "ok" },
  failed: { text: "Failed", tone: "error" },
  cancelled: { text: "Cancelled", tone: "neutral" },
  uncertain: { text: "Outcome unknown", tone: "warn" },
  stale: { text: "Out of date", tone: "warn", state: "stale" },
  unknown: { text: "Unknown", tone: "warn" },
};

export interface AgentPresence {
  identity: AgentIdentity;
  /** Whether the identity was recorded (an attempt, the job's agent) or only configured. */
  source: "recorded" | "configured" | "none";
  state: AgentState;
  label: Label;
  /** Whether the state is an observed activity (running, verifying): its indicator is lit. */
  active: boolean;
  /** The attempt this is about (the latest recorded), if any. */
  attempt: number | null;
  /** When it was last recorded, if known. */
  at: string | null;
}

/**
 * The agent of one job as the record shows it now. `configured`: the repository's configured
 * runner, used only when nothing was recorded yet (said so by `source`). `stale`: the window's
 * last read failed: nothing is shown as active.
 */
export function presence(
  job: JobSummary,
  attempts: readonly AttemptRecord[] = [],
  context: { configured?: string | null; stale?: boolean } = {},
): AgentPresence {
  const last = latestAttempt(attempts);
  const recordedId = last?.agent ?? job.agent ?? null;
  const id = recordedId ?? context.configured ?? null;
  const source: AgentPresence["source"] = recordedId ? "recorded" : id ? "configured" : "none";
  let state: AgentState;
  if (job.intervention?.state === "pending") state = "question";
  else
    switch (job.state) {
      case "discovered":
      case "awaiting_authorization":
        state = "approval";
        break;
      case "ready":
        state = "queued";
        break;
      case "claimed":
      case "preparing":
        state = "preparing";
        break;
      case "running":
        state = launchProof(job, attempts) === "started" ? "running" : "unconfirmed";
        break;
      case "verifying":
        state = "verifying";
        break;
      case "delivering":
        state = "delivering";
        break;
      case "completed":
        state = "completed";
        break;
      case "blocked":
        // Nothing ran: a preflight refusal or a spawn that failed is not a launched agent.
        state =
          job.attempts === 0 ||
          (last ? last.started === false : /^preflight/.test(job.reason ?? ""))
            ? "blocked-before-launch"
            : "blocked";
        break;
      case "failed":
        state = "failed";
        break;
      case "cancelled":
      case "superseded":
        state = "cancelled";
        break;
      case "uncertain":
        state = "uncertain";
        break;
      default:
        state = "unknown";
    }
  if (
    context.stale &&
    ["running", "unconfirmed", "verifying", "preparing", "delivering", "queued"].includes(state)
  )
    state = "stale";
  return {
    identity: identity(id),
    source,
    state,
    label: STATES[state],
    active: state === "running" || state === "verifying",
    attempt: last?.n ?? (attempts.length || null),
    at: last?.endedAt ?? last?.startedAt ?? job.updatedAt ?? null,
  };
}

/** Where a later recorded attempt names a different runner than the one before it. */
export function handoffs(
  attempts: readonly AttemptRecord[],
): { from: AgentIdentity; to: AgentIdentity; attempt: number }[] {
  const out: { from: AgentIdentity; to: AgentIdentity; attempt: number }[] = [];
  for (let i = 1; i < attempts.length; i += 1) {
    const before = attempts[i - 1]?.agent;
    const now = attempts[i]?.agent;
    if (before && now && before !== now)
      out.push({ from: identity(before), to: identity(now), attempt: attempts[i]?.n ?? i + 1 });
  }
  return out;
}
