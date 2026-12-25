/** When the next recorded expiry among the jobs is due (issue #223). Pure, tested as a table. */
import type { JobSummary } from "./types.ts";

/** A timer longer than this is not set: the next read sets it again long before. */
const LONGEST_MS = 60 * 60 * 1000;
/** A moment past the recorded time, so that the clock that is read then is past it too. */
const AFTER_MS = 50;

/** Milliseconds until the first expiry still to come, or null when none is near. */
export function nextDeadline(
  jobs: readonly Pick<JobSummary, "authorization" | "intervention">[],
  now: number,
): number | null {
  const times = jobs
    .flatMap((j) => [j.authorization?.expiresAt, j.intervention?.expiresAt])
    .map((t) => Date.parse(t ?? ""))
    .filter((t) => t > now);
  if (times.length === 0) return null;
  const wait = Math.min(...times) - now + AFTER_MS;
  return wait <= LONGEST_MS ? wait : null;
}
