/**
 * Which of a screen's frames are drawn (issue #227, R5): every one up to 90 a second, and of a faster screen
 * every second, third or fourth, so that the interval is even and about 60 a second are drawn. By the
 * time between frames, not by the kind of pointer: a touch screen says nothing about a device's speed. A device
 * that is too slow for that is held back elsewhere, by not drawing while it still draws (useStagePainter).
 */
export function framePace() {
  let before = Number.NaN;
  /** The shortest time between two frames: a late one does not make a screen slow. */
  let refresh = Number.POSITIVE_INFINITY;
  let skipped = 0;
  return (now: number): boolean => {
    if (now > before) refresh = Math.min(refresh, now - before);
    before = now;
    const every = Math.max(1, Math.floor(19.2 / refresh));
    if (++skipped < every) return false;
    skipped = 0;
    return true;
  };
}
