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
import { reducedMotion } from "./appearance.ts";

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

// ── Quiet: what comes now is not news ───────────────────────────────────────────────────────────
/**
 * The window is quiet while it is hidden, from its return until the read after the first one that
 * ended well, and likewise from the first good read after a failed one. In that time nothing that a
 * record drives moves (styles.css `[data-quiet]`, which names those things and leaves what the
 * person's own hand moves alone): with nothing read meanwhile, what the next read brings
 * already happened, and a record that only came back is not a change. The quiet ends where a read
 * begins, so it needs no timer: the read that follows the first good one is news again.
 */
let quiet = false;
let readsSince = 0;
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
const mark = () => {
  if (typeof document !== "undefined")
    document.documentElement.toggleAttribute("data-quiet", quiet);
};
/** From now on nothing moves, until a read has ended well and the next one begins. */
export function hush(): void {
  quiet = true;
  readsSince = 0;
  mark();
}
/** A read of the records begins: what it brings is news again, once one read has been drawn quietly. */
export function readBegins(): void {
  if (!quiet || readsSince < 1 || !visible()) return;
  quiet = false;
  mark();
}
/** A read of the records ended well. */
export function readEnded(): void {
  if (quiet) readsSince += 1;
}
export const isQuiet = (): boolean => quiet;
if (typeof document !== "undefined")
  // One listener for the window's life: hidden, and shown again, are both the start of a quiet time.
  document.addEventListener("visibilitychange", hush);

/**
 * Whether a change may be drawn as a movement at all: not while the window is hidden or quiet, and
 * not while a screen is still loading.
 */
export function watching(now: () => number = () => performance.now()) {
  const loading = settling(now);
  return (): boolean => visible() && !quiet && !loading();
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
      changed.value = !first && may && now !== null && !reducedMotion();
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
