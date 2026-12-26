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

// ── A window that was away: what it finds on its return was already true ────────────────────────
/** When the window was last shown again after being hidden, on the page's own clock. */
let shownAt = Number.NEGATIVE_INFINITY;
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
if (typeof document !== "undefined")
  // One listener for the window's life. While it is away, what was moving stops (styles.css
  // `[data-away]`), so nothing is left to play on its return.
  document.addEventListener("visibilitychange", () => {
    if (visible()) shownAt = performance.now();
    document.documentElement.toggleAttribute("data-away", !visible());
  });

/**
 * Whether a change may be drawn as a movement at all. Not while the window is away, not while a
 * screen is still loading, and not for the first change after the window came back: with nothing
 * read while it was hidden, that first read brings what happened meanwhile, which is not news of
 * now. `look()` is called at each change; the first look after a return is the new baseline.
 */
export function watching(now: () => number = () => performance.now()) {
  const loading = settling(now);
  let lookedAt = now();
  return (): boolean => {
    const returned = lookedAt < shownAt;
    lookedAt = now();
    return visible() && !loading() && !returned;
  };
}

/**
 * Whether what a key names changed under the person's eyes: true only for a change of the key
 * that `watching` allows, false on the first look and for the same key read again. For a thing
 * that moves once when a record brought another one (a handoff, a stage).
 */
export function moved(key: () => string | null) {
  const changed = shallowRef(false);
  const look = watching();
  let before: string | null | undefined;
  watch(
    key,
    (now) => {
      const first = before === undefined;
      const same = before === now;
      before = now;
      if (same) return;
      const may = look();
      changed.value = !first && may && now !== null;
    },
    { immediate: true, flush: "sync" },
  );
  return changed;
}

/**
 * The one movement a change of an actor's record gets (actors.ts `motionFor`, issue #227), and the
 * words that say it once. The first look, the same record read again, another subject in the same
 * place, a stale read, a hidden window and the first read after the window came back give none. It
 * keeps the last look only: no timer, no frame, nothing to clear.
 */
export function beats(actor: () => ActorPresentation | null) {
  const beat = shallowRef<Motion>({ beat: "none", token: null, ms: 0 });
  const said = shallowRef("");
  const look = watching();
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
      before = now;
      const may = look();
      beat.value = motionFor(was, now, { visible: may, settling: false });
      // Said when the record changed under the person, also where nothing is drawn moving (a hidden
      // window, a state that rests). A failed read and the first good one after it are the status
      // strip's to say: what they bring was already true.
      const same = !!was && subjectOf(was.stableId) === subjectOf(now.stableId);
      if (same && was?.freshness === "fresh" && now.freshness === "fresh")
        said.value = `${seen?.label.text}: ${seen?.activityLabel}`;
      else if (!same) said.value = "";
    },
    { immediate: true, flush: "sync" },
  );
  return { beat, said };
}
