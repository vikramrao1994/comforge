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
import { durationOf, shapesOf } from "../utils/handoffMotion";
import { handoffOf, saidOf, wordOf } from "../utils/handoffProjection";

const SCENES = (data as unknown as { hero: Scene[] }).hero;
/** The runs the steps are of, each once. */
const runs = [...new Map(SCENES.flatMap((s) => (s.evidence ? [[s.evidence.run, s.evidence] as const] : []))).values()];
/** Reading time for each step while playing: a pace named here, not a motion token. */
const DWELL_MS = 3200;
const START = 1; // Build: the repository gives, an agent receives.

const root = ref<HTMLElement | null>(null);
const at = ref(START);
const playing = ref(false);
/** Whether the reader has chosen or played anything: only then is a step announced, also with reduced motion. */
const used = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const { visible } = useSceneVisibility(root);
const scene = computed(() => SCENES[at.value] ?? UNKNOWN_SCENE);
const handoff = computed(() => handoffOf(scene.value));
const { canvas, wanted, lit, ask, paint, drop } = useStagePainter();
const drawn = () => shapesOf(handoff.value, progress.value, 2);
/** How far the step on screen has come: 1 is its still picture, and the server's. */
const { progress, start, settle } = useOneMovement((between, now) => paint(drawn, between ? now : undefined));
let timer: ReturnType<typeof setTimeout> | null = null;

/** Play goes no further. */
function quiet() {
  if (timer) clearTimeout(timer);
  timer = null;
  playing.value = false;
}
/** Stop: the step on screen is whole at once, and nothing is left to run, to draw or to arrive. */
function stop() {
  quiet();
  // The canvas first: then settling draws nothing on it.
  drop();
  settle();
}
/** The step on screen, moved once, if it may move: else its still picture is there at once. */
function move(gesture: boolean) {
  if (reduced.value || !visible.value || !handoff.value.isKnown) return stop();
  start(durationOf(handoff.value));
  // Its first frame is its own, on every device: never the step before under new names.
  void ask(gesture, drawn);
  paint(drawn);
}
function show(i: number, gesture: boolean) {
  used.value = true;
  at.value = i;
  move(gesture);
}
/** Also the step that is there: then it is played again. */
function choose(i: number) {
  quiet();
  show(i, true);
}
function schedule() {
  timer = setTimeout(() => {
    // Started off screen (the hero's action, on a phone), or left since: nothing goes on unseen.
    if (!visible.value || at.value >= SCENES.length - 1) return stop();
    show(at.value + 1, false);
    if (at.value < SCENES.length - 1) return schedule();
    // It plays until the last step has moved: until then the button stops it.
    timer = setTimeout(quiet, durationOf(handoff.value));
  }, DWELL_MS);
}
/** From the first step to the last, once. With reduced motion the last step is simply there. */
function play() {
  if (playing.value) return stop();
  quiet();
  if (reduced.value) return show(SCENES.length - 1, true);
  show(0, true);
  playing.value = true;
  schedule();
}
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
watch(visible, (v) => !v && stop());
watch(reduced, (r) => r && stop());
/** The hero's second action: a press before this is live is played once it is, and each press only once. */
const asked = useState("comforge-handoff-asked", () => 0);
onMounted(() => {
  mounted.value = true;
  watch(
    asked,
    (n) => {
      if (n === 0) return;
      asked.value = 0;
      if (!playing.value) play();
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
      <span class="text-xs text-toned">Three recorded runs, not live</span>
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
      <UButton color="neutral" variant="ghost" class="min-h-11 min-w-11 shrink-0 justify-center" :icon="playing ? 'i-lucide-square' : 'i-lucide-play'" :aria-label="playing ? 'Stop the handoff' : 'Play the handoff, step by step'" :disabled="!mounted" data-testid="scene-play" @click="play" />
    </div>

    <div id="handoff-panel" role="tabpanel" :aria-labelledby="`handoff-${scene.id}`">
      <!-- Covered by the canvas the SVG is at rest: whole, for when it is seen again. -->
      <HandoffStage :scene="scene" :progress="lit ? 1 : progress" class="mt-2 sm:mt-3" :data-moving="progress < 1 || undefined" :data-lit="lit || undefined" data-testid="stage">
        <canvas v-if="wanted" ref="canvas" class="stage-canvas" />
      </HandoffStage>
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
      <summary class="min-h-11 cursor-pointer py-3 font-semibold text-highlighted">All six steps in words, from three recorded runs</summary>
      <ol class="grid gap-3 pb-2">
        <li v-for="s in SCENES" :key="s.id" class="border-t border-default pt-2">
          <p class="text-toned"><b class="text-highlighted">{{ s.stage }}.</b> {{ saidOf(s) }} {{ s.text }} {{ s.next }}</p>
        </li>
      </ol>
      <p class="pb-2 text-muted">Transcripts: <template v-for="r in runs" :key="r.run"><NuxtLink :to="r.source" no-prefetch class="underline underline-offset-4">{{ r.run }}</NuxtLink>{{ " " }}</template></p>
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
  .context-scene .stage-names { flex-direction: column; align-items: center; gap: 0.25rem; }
  .context-scene .stage-names > * { width: auto; max-width: 100%; }
  .context-scene .stage-names b { align-self: center; }
  .stage-ground, .context-kept { padding-inline: 4px; }
  .context-scene .scene-line code { flex: 1 0 100%; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
}
.context-stages button { min-height: 2.75rem; border-radius: 8px; color: var(--ui-text-toned); font-size: 0.875rem; cursor: pointer; }
.context-stages button:hover { color: var(--ui-text-highlighted); }
.context-stages button[aria-selected="true"] { background: var(--ui-bg); color: var(--ui-text-highlighted); font-weight: 600; box-shadow: inset 0 0 0 1px var(--border-subtle); }
.context-stages button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
</style>
