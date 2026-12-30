<script setup lang="ts">
/**
 * The hero's scene (issue #227, R3): one repository whose context stays, and the piece of work that
 * passes through it from one actor to the next. Six recorded steps (lib/scenes.ts), chosen by the
 * reader or played once from the first to the last. A replay of records: nothing here runs a command,
 * reaches an agent or sends a request. What may be drawn of a step is utils/handoffProjection.ts, how
 * it moves is utils/handoffMotion.ts, on one clock that runs only while a step moves (useOneMovement). The
 * SVG is the picture; WebGPU redraws the same shapes over it once a step moves (useStagePainter), and
 * nothing depends on that.
 *
 * The server's HTML is a complete, readable scene, and every step is in the disclosure under it, so
 * nothing needs JavaScript. A step moves only when the reader chose it or is playing: never on load,
 * off screen, in a hidden page or with reduced motion. Choosing it again plays it again. Playing stops at
 * the last step, on any choice, when the scene leaves the screen and on unmount; it never catches up.
 */
import data from "../../.generated/data/scenes.json";
import { ORIGINS, type Scene, UNKNOWN_SCENE } from "../../lib/scenes";
import { SHARED } from "../utils/connected";
import { CONTEXT } from "../utils/homepage";
import { handoffOf, saidOf, wordOf } from "../utils/handoffProjection";
import { drawn, retarget, sample, still, trail } from "../utils/handoffWorld";

const SCENES = (data as unknown as { hero: Scene[] }).hero;
/** The runs the steps are of, each once. */
const runs = [...new Map(SCENES.flatMap((s) => (s.evidence ? [[s.evidence.run, s.evidence] as const] : []))).values()];
/** Reading time for each step while playing: a pace named here, not a motion token. */
const DWELL_MS = 3200;
const START = 1; // Build: the repository gives, an agent receives.
const STEPS = SCENES.map(handoffOf);

const root = ref<HTMLElement | null>(null);
const at = ref(START);
const playing = ref(false);
/** Whether the reader has chosen or played anything: only then is a step announced, also with reduced motion. */
const used = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const { visible } = useSceneVisibility(root);
const scene = computed(() => SCENES[at.value] ?? UNKNOWN_SCENE);
const { canvas, wanted, lit, ask, paint, drop } = useStagePainter();
/** What goes on, and how much of it is over: together the picture, for both renderers. */
const move = shallowRef(still(STEPS, START));
const { elapsed, held, over, start, settle, hold, go } = useOneMovement((between, now) => paint(shapes, between ? now : undefined));
/** The moment on the screen: a movement that is over, and the page as the server sent it, are where it ends. */
const moment = computed(() => (over() ? move.value.lasts : elapsed.value));
const view = computed(() => sample(STEPS, move.value, moment.value));
const end = computed(() => sample(STEPS, move.value, move.value.lasts));
const was = computed(() => trail(STEPS, move.value, moment.value));
const shapes = () => drawn(view.value, 2, was.value).flatMap((p) => p.shapes);
const paused = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
/** When what the timer waits for is due: a pause keeps what is left of it. */
let due = 0;
let left = 0;
function wait(then: () => void, ms: number) {
  due = performance.now() + ms;
  timer = setTimeout(then, ms);
}

/** Nothing comes after the step on screen. */
function quiet() {
  if (timer) clearTimeout(timer);
  timer = null;
  // The Stop button goes with the playing: its focus stays beside it.
  if (document.activeElement?.matches("[data-testid=scene-stop]")) root.value?.querySelector<HTMLElement>("[data-testid=scene-play]")?.focus();
  playing.value = paused.value = false;
}
/** Where nobody sees it, or nobody wants it to move: whole at once, and nothing is left to run or to draw. */
function rest() {
  quiet();
  // The canvas first: then settling draws nothing on it.
  drop();
  settle();
}
/** The reader's Stop: no step follows, and the one on screen comes to its rest instead of jumping there. */
function stop() {
  quiet();
  go();
}
/** Into step `i`, from whatever is on the screen and as fast as it goes. */
function show(i: number, gesture: boolean) {
  used.value = true;
  const next = retarget(STEPS, move.value, moment.value, i);
  at.value = i;
  if (reduced.value || !visible.value || !STEPS[i]?.isKnown) {
    drop();
    move.value = still(STEPS, i);
    start(move.value.lasts);
    return settle();
  }
  move.value = next;
  start(next.lasts);
  void ask(gesture, shapes);
  paint(shapes);
}
/** Also the step that is there: then it is played again. */
function choose(i: number) {
  quiet();
  show(i, true);
}
function schedule(ms = DWELL_MS) {
  wait(() => {
    // Started off screen (the hero's action, on a phone), or left since: nothing goes on unseen.
    if (!visible.value || at.value >= SCENES.length - 1) return rest();
    show(at.value + 1, false);
    if (at.value < SCENES.length - 1) return schedule();
    // It plays until the last step has moved: until then the button holds it.
    wait(quiet, move.value.lasts);
  }, ms);
}
/** Play from the first step to the last, once; pressed again it holds everything where it is, and then goes on. */
function play() {
  if (paused.value) {
    paused.value = false;
    go();
    if (at.value < SCENES.length - 1) schedule(left);
    else wait(quiet, left);
    return;
  }
  if (playing.value) {
    if (timer) clearTimeout(timer);
    timer = null;
    left = Math.max(0, due - performance.now());
    paused.value = true;
    return hold();
  }
  quiet();
  if (reduced.value) return show(SCENES.length - 1, true);
  show(0, true);
  playing.value = true;
  schedule();
}
const finished = computed(() => used.value && !playing.value && at.value === SCENES.length - 1);
async function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return; // the browser's own
  const last = SCENES.length - 1;
  const to = { ArrowRight: at.value + 1, ArrowLeft: at.value - 1, Home: 0, End: last }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  choose((to + SCENES.length) % SCENES.length);
  await nextTick();
  root.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
}
// What was under way is where it ends; nothing is left to play on return.
watch(visible, (v) => !v && rest());
watch(reduced, (r) => r && rest());
/** The hero's second action: a press before this is live is played once it is, and each press only once. */
const asked = useState("comforge-handoff-asked", () => 0);
onMounted(() => {
  mounted.value = true;
  watch(
    asked,
    (n) => {
      if (n === 0) return;
      asked.value = 0;
      if (!playing.value || paused.value) play();
    },
    { immediate: true },
  );
});
onBeforeUnmount(quiet);
</script>

<template>
  <figure id="handoff" ref="root" class="context-scene plate scroll-mt-24" data-testid="context-scene" :data-scene="scene.id">
    <figcaption class="flex flex-wrap items-baseline justify-between gap-x-3">
      <span class="font-semibold tracking-tight text-highlighted max-[359px]:sr-only sm:text-xl">{{ CONTEXT.heading }}</span>
      <span class="text-xs text-toned">One recorded run, a scripted agent</span>
    </figcaption>

    <!-- The steps before what they show: read and tabbed in that order. -->
    <div class="mt-2 flex flex-wrap items-center gap-1 sm:mt-4 sm:gap-2">
      <div class="context-stages" role="tablist" aria-label="Steps of the handoff" @keydown="onKey">
        <button
          v-for="(s, i) in SCENES"
          :id="`handoff-${s.id}`"
          :key="s.id"
          type="button"
          role="tab"
          aria-controls="handoff-panel"
          :aria-selected="i === at"
          :tabindex="i === at ? 0 : -1"
          :disabled="!mounted"
          @click="choose(i)"
        >{{ s.stage }}</button>
      </div>
      <UButton color="neutral" variant="ghost" class="min-h-11 min-w-11 shrink-0 justify-center" :icon="playing && !paused ? 'i-lucide-pause' : finished ? 'i-lucide-rotate-ccw' : 'i-lucide-play'" :aria-label="reduced && mounted ? 'Show the last step' : paused ? 'Go on' : playing ? 'Pause' : finished ? 'Replay from the first step' : 'Play, step by step'" :disabled="!mounted" data-testid="scene-play" @click="play" />
      <UButton v-if="playing" color="neutral" variant="ghost" class="min-h-11 min-w-11 shrink-0 justify-center" icon="i-lucide-square" aria-label="Stop" data-testid="scene-stop" @click="stop" />
    </div>

    <div id="handoff-panel" role="tabpanel" :aria-labelledby="`handoff-${scene.id}`">
      <!-- Covered by the canvas the SVG rests. If WebGPU fails it is drawn again at the moment that it is then. -->
      <HandoffWorld :scenes="SCENES" :scene="scene" :view="view" :rest="lit ? end : null" :was="was" class="mt-2 sm:mt-3" :data-moving="!over() || undefined" :data-lit="lit || undefined" data-testid="stage">
        <canvas v-if="wanted" ref="canvas" class="stage-canvas" />
      </HandoffWorld>
      <!-- What stays, under every step: the same four things, the ones this step uses marked. -->
      <div class="stage-ground">
        <p class="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-highlighted"><UIcon name="i-lucide-folder-git-2" class="size-4" aria-hidden="true" />{{ CONTEXT.repository }} <span class="text-xs font-normal text-toned">{{ CONTEXT.marked }}</span></p>
        <ul class="context-list">
          <li v-for="k in SHARED.reused" :key="k.id">
            <NuxtLink :to="k.to" class="context-kept" :data-used="CONTEXT.uses[scene.id]?.includes(k.id) || undefined"><UIcon :name="k.icon" class="size-4 shrink-0" aria-hidden="true" />{{ k.label }}<span v-if="CONTEXT.uses[scene.id]?.includes(k.id)" class="sr-only">, used in this step</span></NuxtLink>
          </li>
        </ul>
      </div>
      <div class="stage-words">
        <p class="stage-text">{{ scene.text }}</p>
        <p class="mt-1 text-sm text-toned"><span class="font-semibold text-highlighted">{{ wordOf(scene) }}.</span> {{ scene.next }}</p>
        <p v-if="scene.evidence" class="scene-line">
          <span data-testid="scene-origin">{{ ORIGINS[scene.origin] }}: {{ scene.evidence.run }}</span> <code>{{ scene.evidence.line }}</code> <NuxtLink :to="scene.evidence.source" no-prefetch class="-my-3 py-3 font-semibold text-highlighted underline-offset-4 hover:underline">Transcript</NuxtLink>
        </p>
      </div>
      <p class="sr-only" role="status">{{ used ? `${scene.stage}. ${saidOf(scene)} ${scene.text}` : "" }}</p>
    </div>

    <!-- Where each step comes from, and all of them in words: also without JavaScript. -->
    <details class="mt-2 text-sm" data-testid="scene-proof">
      <summary class="min-h-11 cursor-pointer py-3 font-semibold text-highlighted">All six steps in words, from one recorded run</summary>
      <ol class="grid gap-3 pb-2">
        <li v-for="s in SCENES" :key="s.id" class="border-t border-default pt-2">
          <p class="text-toned"><b class="text-highlighted">{{ s.stage }}.</b> {{ saidOf(s) }} {{ s.text }} {{ s.next }}</p>
        </li>
      </ol>
      <p class="pb-2 text-muted">No model took part: the agent's changes are scripted, on a synthetic GitHub. Transcript: <template v-for="r in runs" :key="r.run"><NuxtLink :to="r.source" no-prefetch class="underline underline-offset-4">{{ r.run }}</NuxtLink>{{ " " }}</template></p>
    </details>
  </figure>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). */
.context-scene { padding: 12px; background: var(--ui-bg); min-width: 0; }
@media (min-width: 640px) { .context-scene { padding: 1.25rem 1.5rem 0.75rem; } }
.stage-ground { margin-top: 0.75rem; padding: 12px; border-radius: var(--radius-group); background: var(--surface-inset); }
.stage-words { margin-top: 0.75rem; min-height: 11rem; }
@media (min-width: 640px) { .stage-words { min-height: 6.25rem; } .context-scene .scene-line span { flex: 0 1 auto; } .context-scene .scene-line code { flex: 1 1 9rem; max-width: max-content; } }
.stage-text { color: var(--ui-text-highlighted); }
.context-kept { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 2.75rem; padding: 4px 8px; border: 1px solid var(--border-subtle); border-radius: 6px; background: var(--ui-bg); color: var(--ui-text-toned); font-size: 0.8125rem; transition: border-color var(--motion-base) var(--motion-ease-standard), color var(--motion-base) var(--motion-ease-standard); }
@media (max-width: 359px) { .context-kept { font-size: 0.75rem; padding-inline: 6px; } }
.context-kept:hover { border-color: var(--ui-text-toned); }
.context-kept:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
/* Used by this step: told by its weight and edge, and in words to assistive technology. */
.context-kept[data-used] { border-color: var(--ui-text-highlighted); color: var(--ui-text-highlighted); font-weight: 600; }
.scene-line { margin-top: 0.5rem; color: var(--ui-text-muted); font-size: 0.875rem; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.125rem 0.75rem; min-width: 0; }
.scene-line span { flex: 1 0 100%; }
.scene-line code { flex: 0 1 auto; max-width: calc(100% - 6rem); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* As many columns as the words have room for, three on a phone and six beside each other: with larger text
   there are fewer, and Play goes to a row of its own. */
.context-stages { display: grid; flex: 1 1 12rem; grid-template-columns: repeat(auto-fit, minmax(max(4rem, 30%), 1fr)); gap: 2px; padding: 3px; border-radius: 10px; background: var(--surface-inset); }
@media (min-width: 480px) { .context-stages { grid-template-columns: repeat(auto-fit, minmax(max(4.5rem, 14%), 1fr)); } }
.context-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 6.75rem), 1fr)); gap: 0.5rem; margin-top: 0.5rem; }
/* Text so large that a line holds a word or two (320 px at 200 %): one thing under another, in the order of the
   drawing, and whole rather than cut. A container's rem is the reader's; a screen's would not be. */
#handoff-panel { container-type: inline-size; }
@container (max-width: 8.5rem) {
  .context-scene .stage-names { flex-direction: column; }
  .context-scene .stage-names > * { align-self: center; width: auto; max-width: 100%; }
  .stage-ground, .context-kept { padding-inline: 4px; }
  .context-scene .scene-line code { max-width: 100%; white-space: normal; }
}
.context-stages button { min-height: 2.75rem; border-radius: 8px; color: var(--ui-text-toned); font-size: 0.875rem; cursor: pointer; }
.context-stages button:hover { color: var(--ui-text-highlighted); }
.context-stages button[aria-selected="true"] { background: var(--ui-bg); color: var(--ui-text-highlighted); font-weight: 600; box-shadow: inset 0 0 0 1px var(--border-subtle); }
.context-stages button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
</style>
