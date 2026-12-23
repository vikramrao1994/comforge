/**
 * Two reads of the same record (issue #211). `share` returns the earlier value where the later one
 * says the same, part by part: an unchanged job keeps its identity, so what is drawn from it is not
 * computed or drawn again. Nothing is left out: where the answers differ, the later one is returned.
 */
import type { RuntimeState, StatusResult } from "./types.ts";

export function share<T>(before: unknown, after: T): T {
  if (Object.is(before, after)) return after;
  if (
    before === null ||
    after === null ||
    typeof before !== "object" ||
    typeof after !== "object" ||
    Array.isArray(before) !== Array.isArray(after)
  )
    return after;
  const old = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  const keys = Object.keys(next);
  let same = Object.keys(old).length === keys.length;
  for (const key of keys) {
    const kept = share(old[key], next[key]);
    if (!Object.is(kept, old[key]) || !Object.hasOwn(old, key)) same = false;
    next[key] = kept;
  }
  return same ? (before as T) : after;
}

const byId = (jobs: StatusResult["jobs"]) => new Map(jobs.map((j) => [j.jobId, j]));

/**
 * The queue as read, sharing what did not change. A job is compared with itself, wherever it now
 * stands in the list. When the only difference is when the engine answered and how old the
 * heartbeat was then, nothing changed: both are the runtime state's to say (`shareRuntime`).
 */
export function shareStatus(before: StatusResult | null, after: StatusResult): StatusResult {
  if (!before) return after;
  const known = byId(before.jobs);
  const jobs = after.jobs.map((j) => share(known.get(j.jobId), j));
  const next = { ...after, jobs } as StatusResult & { at?: unknown };
  const heartbeat = before.heartbeat &&
    next.heartbeat && {
      ...next.heartbeat,
      at: before.heartbeat.at,
      ageSeconds: before.heartbeat.ageSeconds,
    };
  const timeless = {
    ...next,
    ...("at" in next ? { at: (before as { at?: unknown }).at } : {}),
    ...(heartbeat ? { heartbeat } : {}),
  };
  return share(before, timeless) === before ? before : share(before, next);
}

/** The runtime state, sharing it while only the age of a heartbeat that is not late moved. */
export function shareRuntime(before: RuntimeState | null, after: RuntimeState): RuntimeState {
  if (!before?.heartbeat || !after.heartbeat || after.heartbeat.stale) return share(before, after);
  const same = {
    ...after,
    heartbeat: { ...after.heartbeat, ageSeconds: before.heartbeat.ageSeconds },
  };
  return share(before, same) === before ? before : share(before, after);
}
