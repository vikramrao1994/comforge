/**
 * What the window's transitions share (docs/contributing/desktop-frontend.md#motion). Vue plays them
 * from classes; nothing here waits, asks for a frame or keeps a timer.
 */

/** The old one goes as the new one comes: two are never on screen, and nothing waits on motion. */
export const leaveAtOnce = (_el: Element, done: () => void) => done();

/** Steps closer together than this are one movement through the list: each is there at once. */
const RAPID_MS = 300;

/** Whether a step follows the one before too soon to be shown as one. Holds the time of the last only. */
export function pace(now: () => number = () => performance.now()) {
  let last = Number.NEGATIVE_INFINITY;
  return (): boolean => {
    const at = now();
    const rapid = at - last < RAPID_MS;
    last = at;
    return rapid;
  };
}
