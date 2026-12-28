/**
 * One finite movement from 0 to 1 (issue #227, R4), and the site's only frame clock
 * (scripts/check-design.ts, `timers`): it runs from `start` to the last frame and schedules nothing at
 * rest. `settle` ends it where it ends, whatever interrupts it.
 */
export function useOneMovement(onFrame: (between: boolean, now: number) => void) {
  const progress = ref(1);
  let frame = 0;
  function settle() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (progress.value === 1) return;
    progress.value = 1;
    onFrame(false, performance.now());
  }
  /** `ms`: how long this one takes. */
  function start(ms: number) {
    cancelAnimationFrame(frame);
    progress.value = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // A frame that came late does not skip the movement, and down to ten a second it takes no longer than it should.
      progress.value = Math.min(1, progress.value + Math.min(100, Math.max(0, now - last)) / ms);
      last = now;
      // The next frame first: whatever the drawing does, the movement ends.
      frame = progress.value < 1 ? requestAnimationFrame(tick) : 0;
      onFrame(progress.value < 1, now);
    };
    frame = requestAnimationFrame(tick);
  }
  onBeforeUnmount(() => cancelAnimationFrame(frame));
  return { progress, start, settle };
}
