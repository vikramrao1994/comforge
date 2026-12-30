/**
 * One finite movement (issues #227 and #239), and the site's only frame clock (scripts/check-design.ts,
 * `timers`): it runs from `start` to the last frame and schedules nothing at rest or while it is held. It counts
 * the milliseconds of the movement, not of the day: `hold` stops them and `go` lets them run on from there.
 */
export function useOneMovement(onFrame: (between: boolean, now: number) => void) {
  /** How much of the movement is over, in ms, and how long it is. */
  const elapsed = ref(0);
  const lasts = ref(0);
  const held = ref(false);
  let frame = 0;
  const over = () => elapsed.value >= lasts.value;
  function cancel() {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function run() {
    cancel();
    let last = performance.now();
    const tick = (now: number) => {
      // A frame that came late does not skip the movement, and down to ten a second it takes no longer than it should.
      elapsed.value = Math.min(lasts.value, elapsed.value + Math.min(100, Math.max(0, now - last)));
      last = now;
      // The next frame first: whatever the drawing does, the movement ends.
      frame = over() ? 0 : requestAnimationFrame(tick);
      onFrame(!over(), now);
    };
    frame = requestAnimationFrame(tick);
  }
  /** `ms`: how long this one takes. */
  function start(ms: number) {
    held.value = false;
    elapsed.value = 0;
    lasts.value = ms;
    run();
  }
  /** Where it ends, at once: for a page that nobody sees, or a reader who wants no movement. */
  function settle() {
    cancel();
    held.value = false;
    if (over()) return;
    elapsed.value = lasts.value;
    onFrame(false, performance.now());
  }
  function hold() {
    cancel();
    held.value = true;
  }
  function go() {
    if (!held.value) return;
    held.value = false;
    if (!over()) run();
  }
  onBeforeUnmount(cancel);
  return { elapsed, held, over, start, settle, hold, go };
}
