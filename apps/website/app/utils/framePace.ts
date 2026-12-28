/** So many late frames in a movement, and the device is a slow one until it ends: while fewer than half are late. */
const LATE = 8;
/** What is asked of a slow device: a frame when at least this has passed, about 30 a second. */
const SLOW_MS = 26;

/**
 * Which of a screen's frames are drawn in one movement (issue #227, R5 and R6): every one up to 90 a second, and of a
 * faster screen every second, third or fourth, so that the interval is even and about 60 a second are drawn. By the
 * time between frames, not by the kind of pointer: a touch screen says nothing about a device's speed. A device
 * that keeps missing them, or still draws the one before (`busy`), is asked for about 30 from then on: even is
 * better than now and then. One that misses half of them or more has every frame drawn that it brings.
 */
export function framePace() {
  let before = Number.NaN;
  let drawn = Number.NEGATIVE_INFINITY;
  /** The shortest time between two frames: a late one does not make a screen slow. */
  let refresh = Number.POSITIVE_INFINITY;
  let [seen, late] = [0, 0];
  return (now: number, busy = false): boolean => {
    const gap = now - before;
    before = now;
    if (gap > 0) refresh = Math.min(refresh, gap);
    seen++;
    const slow = late >= LATE && late < 0.45 * seen;
    const every = Math.max(1, Math.floor(19.2 / refresh));
    const due = now - drawn >= (slow ? SLOW_MS : (every - 0.5) * refresh || 0);
    if ((due && busy) || (gap > 1.6 * refresh && gap > 20)) late++;
    if (!due || busy) return false;
    drawn = now;
    return true;
  };
}
