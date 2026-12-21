/**
 * Durations in human units without precision loss (issue #206 §2): a value is shown in the
 * largest unit that divides it exactly, and entered as a whole number of a chosen unit, so what is
 * saved is exactly what was shown. Bounds are the caller's (the engine's schema decides).
 */
export type DurationUnit = "seconds" | "minutes" | "hours";
export const UNIT_SECONDS: Record<DurationUnit, number> = { seconds: 1, minutes: 60, hours: 3600 };

/** The largest unit that represents `seconds` exactly, and the count in it. */
export function splitDuration(seconds: number): { value: number; unit: DurationUnit } {
  if (seconds > 0 && seconds % 3600 === 0) return { value: seconds / 3600, unit: "hours" };
  if (seconds > 0 && seconds % 60 === 0) return { value: seconds / 60, unit: "minutes" };
  return { value: seconds, unit: "seconds" };
}

/** Whole seconds from a count in a unit, or null for anything that is not a whole positive count. */
export function joinDuration(value: number, unit: DurationUnit): number | null {
  if (!Number.isInteger(value) || value <= 0) return null;
  return value * UNIT_SECONDS[unit];
}

/** "2 h", "1 h 30 min", "90 s": exact, never rounded. */
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "unknown";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [h && `${h} h`, m && `${m} min`, s && `${s} s`].filter(Boolean);
  return parts.length ? parts.join(" ") : "0 s";
}
