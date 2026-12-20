/**
 * The projection: what the window says about a job, derived only from what the engine recorded.
 * Nothing here invents a transition, a percentage or a success. A state this build does not
 * know is shown under its own name.
 */
import type { DispatchEvent, JobSummary, RuntimeState, UpdateState } from "./types.ts";

export type Tone = "neutral" | "info" | "warn" | "error" | "ok";
export interface Label {
  text: string;
  tone: Tone;
}

const ACTIVE = new Set(["claimed", "preparing", "running", "verifying", "delivering"]);
export const isActive = (job: JobSummary) => ACTIVE.has(job.state);

const cleanupState = (job: JobSummary): string | null =>
  typeof job.cleanup === "string" ? job.cleanup : (job.cleanup?.state ?? null);

/** The one label a job carries in a list. */
export function jobLabel(job: JobSummary): Label {
  if (job.cancelRequested && (isActive(job) || job.state === "uncertain"))
    return { text: "Cancellation requested", tone: "warn" };
  if (job.intervention?.state === "pending")
    return {
      text: job.intervention.kind === "permission" ? "Permission requested" : "Question pending",
      tone: "warn",
    };
  switch (job.state) {
    case "discovered":
      return { text: "Discovered", tone: "neutral" };
    case "awaiting_authorization":
      return job.reason === "authorization-expired"
        ? { text: "Authorization expired", tone: "warn" }
        : { text: "Approval required", tone: "warn" };
    case "ready":
      return { text: "Authorized · waiting to start", tone: "info" };
    case "claimed":
    case "preparing":
      return { text: "Starting", tone: "info" };
    case "running":
      return { text: "Running", tone: "info" };
    case "verifying":
      return { text: "Verifying", tone: "info" };
    case "delivering":
      return { text: "Delivering", tone: "info" };
    case "completed": {
      const cleanup = cleanupState(job);
      if (cleanup === "cleaned") return { text: "Completed · cleaned up", tone: "ok" };
      // dispatch 0.7.0+: the delivered head's checks, when they did not pass.
      if (job.pullRequest && job.ci?.verdict === "failing")
        return { text: "Pull request open · checks failed", tone: "error" };
      if (
        job.pullRequest &&
        (job.ci?.verdict === "infrastructure" || job.ci?.verdict === "unknown")
      )
        return { text: "Pull request open · checks not passed", tone: "warn" };
      if (cleanup === "awaiting-merge" || job.pullRequest)
        return { text: "Pull request open · awaiting review", tone: "neutral" };
      return { text: "Completed", tone: "ok" };
    }
    case "blocked":
      return { text: "Blocked", tone: "error" };
    case "failed":
      return { text: "Failed", tone: "error" };
    case "uncertain":
      return { text: "Outcome unknown · needs reconciliation", tone: "error" };
    case "cancelled":
      return { text: "Cancelled", tone: "neutral" };
    case "superseded":
      return { text: "Superseded", tone: "neutral" };
    default:
      return { text: job.state, tone: "neutral" };
  }
}

/**
 * Where an authorization stands, as the local dispatcher knows it. "Published somewhere" is not
 * a state this machine can see: until the dispatcher has received a grant, it is `none`.
 */
export type ControlState = "none" | "received" | "applied" | "rejected" | "expired";
export function authorizationState(job: JobSummary): { state: ControlState; text: string } {
  const last = job.grants.at(-1);
  if (job.authorized && job.authorization)
    return {
      state: "applied",
      text: `Applied by the dispatcher (${job.authorization.source}); expires ${job.authorization.expiresAt}`,
    };
  if (job.reason === "authorization-expired")
    return { state: "expired", text: "The authorization expired before the work could use it" };
  if (last?.outcome === "refused")
    return {
      state: "rejected",
      text: `The dispatcher rejected the last grant${last.reason ? ` (${last.reason})` : ""}`,
    };
  if (last?.outcome === "deferred")
    return { state: "received", text: "Received by the dispatcher, not applied yet" };
  return { state: "none", text: "The dispatcher has not received an authorization for this job" };
}

/** A lifecycle step is shown as reached only when the engine's record evidences it. */
export interface Step {
  /** The milestone, said only once the record shows it ("Verification passed"). */
  name: string;
  /** What is in progress while this is the current step ("Running and verifying"): never the outcome. */
  doing: string;
  reached: boolean;
  note?: string;
}
/** What the checks step says beside its name: never "ready" on incomplete evidence. */
export function checksNote(job: JobSummary): string | null {
  const ci = job.ci;
  if (!ci) return null;
  switch (ci.verdict) {
    case "passing":
      return ci.complete ? null : "required checks not known: not called ready";
    case "failing":
      return `failed: ${ci.actionable.join(", ") || "a check"}`;
    case "infrastructure":
      return `not the code: ${ci.infrastructure.join(", ") || "a check"} (cancelled, timed out or an error)`;
    case "unknown":
      return "cannot be judged (an action is required, or only skipped checks)";
    case "pending":
      return "still running";
    default:
      return ci.state === "stale" ? "the pull request moved to another head" : null;
  }
}

export function lifecycle(job: JobSummary): Step[] {
  const order = [
    "discovered",
    "awaiting_authorization",
    "ready",
    "claimed",
    "preparing",
    "running",
    "verifying",
    "delivering",
    "completed",
  ];
  const at = order.indexOf(job.state);
  const past = (state: string) => at >= 0 && at >= order.indexOf(state);
  const cleanup = cleanupState(job);
  const merged = cleanup !== null && !["awaiting-merge", "skipped"].includes(cleanup);
  return [
    { name: "Discovered", doing: "Discovering", reached: true },
    {
      name: "Authorization applied",
      doing: "Waiting for authorization",
      reached: job.authorized || past("ready"),
    },
    { name: "Agent started", doing: "Starting the agent", reached: job.attempts > 0 },
    { name: "Verification passed", doing: "Running and verifying", reached: past("delivering") },
    {
      name: "Pull request published",
      doing: "Delivering the pull request",
      reached: job.pullRequest !== null && job.kind === "initial" ? past("completed") : false,
      ...(job.kind !== "initial" ? { note: "a revision updates its existing pull request" } : {}),
    },
    ...(job.ci
      ? [
          {
            name: "Checks passed",
            doing: "Waiting for the pull request's checks",
            reached:
              job.ci.verdict === "passing" ||
              (job.ci.verdict === null && job.ci.state === "passing"),
            ...(checksNote(job) ? { note: checksNote(job) as string } : {}),
          },
        ]
      : []),
    { name: "Merge observed", doing: "Waiting for your review and merge", reached: merged },
    {
      name: "Cleanup",
      doing: "Cleaning up",
      reached: cleanup === "cleaned",
      ...(cleanup && cleanup !== "cleaned" ? { note: cleanup } : {}),
    },
  ];
}

/** Which engine controls apply to a job now. Anything else is not offered. */
export function controlsFor(job: JobSummary): string[] {
  const out: string[] = [];
  if (job.state === "awaiting_authorization" || job.state === "discovered") out.push("authorize");
  if (job.intervention?.state === "pending") out.push("answer");
  if (job.state === "blocked" || job.state === "failed") out.push("retry");
  if (job.state === "uncertain") out.push("recover");
  if (!["completed", "cancelled", "superseded"].includes(job.state) && !job.cancelRequested)
    out.push("cancel");
  return out;
}

export function runtimeLabel(runtime: RuntimeState | null): Label {
  if (!runtime) return { text: "Checking…", tone: "neutral" };
  const mode = runtime.process.attended ? "Attended" : "Unattended";
  switch (runtime.state) {
    case "listening":
      return { text: `Listening · ${mode}`, tone: "ok" };
    case "paused":
      return { text: "Paused · not taking new jobs", tone: "warn" };
    case "starting":
      return { text: "Starting", tone: "info" };
    case "draining":
      return { text: "Stopping after active jobs", tone: "warn" };
    case "stopping":
      return { text: "Stopping · cancelling jobs", tone: "warn" };
    case "crashed":
      return { text: "Stopped unexpectedly", tone: "error" };
    case "external":
      return { text: "Running outside this app", tone: "info" };
    case "not-configured":
      return { text: "Not set up", tone: "neutral" };
    case "stopped":
      return { text: "Not listening", tone: "neutral" };
    default:
      return { text: "State unknown", tone: "warn" };
  }
}

/** Merges a page of events into the newest-first list, without duplicates. */
export function mergeEvents(
  known: readonly DispatchEvent[],
  page: readonly DispatchEvent[],
  keep = 500,
): DispatchEvent[] {
  const seen = new Set(known.map((e) => e.eventId));
  const merged = [...known];
  for (const event of page)
    if (!seen.has(event.eventId)) {
      seen.add(event.eventId);
      merged.push(event);
    }
  merged.sort((a, b) => b.at.localeCompare(a.at) || b.sequence - a.sequence);
  return merged.slice(0, keep);
}

/** Jobs whose own event sequence has a hole in what was read: a gap to reconcile, not to hide. */
export function gaps(events: readonly DispatchEvent[]): string[] {
  const byJob = new Map<string, number[]>();
  for (const e of events) byJob.set(e.jobId, [...(byJob.get(e.jobId) ?? []), e.sequence]);
  const out: string[] = [];
  for (const [jobId, sequences] of byJob) {
    const sorted = [...new Set(sequences)].sort((a, b) => a - b);
    if (sorted.some((n, i) => i > 0 && n !== (sorted[i - 1] as number) + 1)) out.push(jobId);
  }
  return out;
}

export function eventText(event: DispatchEvent): string {
  if (event.type === "transition")
    return `${event.from ?? "?"} → ${event.to ?? "?"}${event.reasonCode ? ` (${event.reasonCode})` : ""}`;
  if (event.type === "attempt") return "Agent attempt";
  if (event.type === "authorized") return "Authorization applied";
  if (event.type === "discovered") return "Issue discovered";
  return event.type;
}

/** What a build says about its own signature (set by the release workflow, never by the window). */
export function signingLabel(signing: string | undefined): {
  badge: string | null;
  title: string;
  text: string;
} {
  if (signing === "signed") return { badge: null, title: "", text: "signed and notarized" };
  if (signing === "adhoc")
    return {
      badge: "Developer preview",
      title: "Signed ad hoc and not notarized: Apple has not checked this build",
      text: "developer preview: ad-hoc signed, not notarized",
    };
  return {
    badge: "Unsigned preview",
    title: "This build is not signed or notarized",
    text: "unsigned preview build",
  };
}

export function updateLabel(update: UpdateState | null): Label {
  switch (update?.status) {
    case "unavailable":
      return { text: "Updated by installing a newer version", tone: "neutral" };
    case "checking":
      return { text: "Checking…", tone: "info" };
    case "current":
      return { text: "Up to date", tone: "ok" };
    case "available":
      return { text: `Version ${update.available?.version ?? ""} is available`, tone: "info" };
    case "downloading":
      return { text: "Downloading", tone: "info" };
    case "downloaded":
      return update.waiting
        ? { text: "Downloaded · waiting for the dispatcher to stop", tone: "warn" }
        : { text: "Downloaded and verified · ready to install", tone: "info" };
    case "installing":
      return { text: "Installing", tone: "info" };
    case "installed":
      return { text: "Installed · restart to finish", tone: "warn" };
    case "failed":
      return { text: "The last update attempt failed", tone: "error" };
    default:
      return { text: "Not checked yet", tone: "neutral" };
  }
}

/** "12.4 of 28.5 MB (43%)", or what is known when the size is not. */
export function updateProgress(update: UpdateState | null): string {
  const p = update?.progress;
  if (!p) return "Downloading…";
  const mb = (n: number) => (n / 1_000_000).toFixed(1);
  if (!p.total || p.total <= 0) return `Downloaded ${mb(p.received)} MB…`;
  return `Downloaded ${mb(p.received)} of ${mb(p.total)} MB (${Math.min(100, Math.round((p.received / p.total) * 100))}%)`;
}

export const shortTime = (iso: string | null | undefined): string => {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};
