/**
 * What the window's transitions share (docs/contributing/desktop-frontend.md#motion). Vue plays them
 * from classes; nothing here waits, asks for a frame or keeps a timer.
 */
import { shallowRef, watch } from "vue";
import {
  type ActorPresentation,
  type Motion,
  motionFor,
  type Seen,
  seenOf,
  subjectOf,
} from "./actors.ts";

/** The old one goes as the new one comes: two are never on screen, and nothing waits on motion. */
export const leaveAtOnce = (_el: Element, done: () => void) => done();

/** What a load brings is not a change: for this long after it is drawn, a part takes its values at once. */
const SETTLES_MS = 1000;
export function settling(now: () => number = () => performance.now()) {
  const until = now() + SETTLES_MS;
  return (): boolean => now() < until;
}

/** More than this many at once is a burst: they are all there, and none is pointed at. */
const MOST_ARRIVALS = 5;
/**
 * The ids that a new record brought since the last look: none on the first one, none in a burst.
 * `settle` ends them, where the person asks for another view of the same records.
 */
export function arrivals(ids: () => readonly string[] | null) {
  const fresh = shallowRef<ReadonlySet<string>>(new Set());
  let known: Set<string> | null = null;
  watch(
    ids,
    (now) => {
      if (!now) return;
      const before = known;
      known = new Set(now);
      const came = before ? now.filter((id) => !before.has(id)) : [];
      fresh.value = new Set(came.length <= MOST_ARRIVALS ? came : []);
    },
    { immediate: true, flush: "sync" },
  );
  return {
    fresh,
    settle: () => {
      fresh.value = new Set();
    },
  };
}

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

/**
 * The one movement a change of an actor's record gets (actors.ts `motionFor`, issue #227), and the
 * words that say it once. The first look, the same record read again, another subject in the same
 * place, a stale read and a hidden window give none. It keeps the last look only: no timer, no
 * frame, nothing to clear.
 */
export function beats(actor: () => ActorPresentation | null) {
  const beat = shallowRef<Motion>({ beat: "none", token: null, ms: 0 });
  const said = shallowRef("");
  const loading = settling();
  let before: Seen | null = null;
  watch(
    // A key, so that a look that saw the same is not a change at all.
    () => {
      const a = actor();
      const s = a ? seenOf(a) : null;
      return s ? `${s.stableId}|${s.state}|${s.freshness}|${s.objectKey ?? ""}` : null;
    },
    (key) => {
      const seen = actor();
      const now = key && seen ? seenOf(seen) : null;
      if (!now) return;
      const was = before;
      if (
        was &&
        was.stableId === now.stableId &&
        was.state === now.state &&
        was.freshness === now.freshness &&
        was.objectKey === now.objectKey
      )
        return;
      before = now;
      beat.value = motionFor(was, now, {
        visible: typeof document === "undefined" || document.visibilityState === "visible",
        settling: loading(),
      });
      const a = actor();
      // Said when the record changed under the person, also where nothing is drawn moving (a hidden
      // window, a state that rests). A failed read and the first good one after it are the status
      // strip's to say: what they bring was already true.
      const same = !!was && subjectOf(was.stableId) === subjectOf(now.stableId);
      if (same && a && was?.freshness === "fresh" && now.freshness === "fresh")
        said.value = `${a.label.text}: ${a.activityLabel}`;
      else if (!same) said.value = "";
    },
    { immediate: true, flush: "sync" },
  );
  return { beat, said };
}
