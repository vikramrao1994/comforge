<script setup lang="ts">
/**
 * The hero's scene (issue #227, R3): one repository whose context stays, and the piece of work that
 * passes through it from one actor to the next. Six recorded steps (lib/scenes.ts), chosen by the
 * reader or played once from the first to the last. A replay of records: nothing here runs a command,
 * reaches an agent or sends a request.
 *
 * The server's HTML is a complete, readable scene, and every step is in the disclosure under it, so
 * nothing needs JavaScript. A step moves only when the reader chose it or is playing: never on load,
 * off screen, in a hidden page, with reduced motion, or again when it is chosen twice. Playing stops at
 * the last step, on any choice, when the scene leaves the screen and on unmount; it never catches up.
 */
import "../assets/css/actors.css";
import data from "../../.generated/data/scenes.json";
import { ORIGINS, type Scene, UNKNOWN_SCENE } from "../../lib/scenes";
import { SHARED } from "../utils/connected";
import { CONTEXT } from "../utils/homepage";
import { lineOf, OUTCOMES } from "../utils/sceneLine";

const SCENES = (data as unknown as { hero: Scene[] }).hero;
/** The runs the steps are of, each once. */
const runs = [...new Map(SCENES.flatMap((s) => (s.evidence ? [[s.evidence.run, s.evidence] as const] : []))).values()];
/** Reading time for each step while playing: a pace named here, not a motion token. */
const DWELL_MS = 3200;
const START = 1; // Build: the repository gives, an agent receives.

const root = ref<HTMLElement | null>(null);
const at = ref(START);
const playing = ref(false);
const plays = ref(false);
/** Whether the reader has chosen or played anything: only then is a step announced, also with reduced motion. */
const used = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const { visible } = useSceneVisibility(root);
const scene = computed(() => SCENES[at.value] ?? UNKNOWN_SCENE);
const line = computed(() => lineOf(scene.value));
let timer: ReturnType<typeof setTimeout> | null = null;

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  playing.value = false;
}
function show(i: number) {
  if (i === at.value) return;
  plays.value = !reduced.value && visible.value;
  used.value = true;
  at.value = i;
}
function choose(i: number) {
  stop();
  show(i);
}
function schedule() {
  timer = setTimeout(() => {
    // Started off screen (the hero's action, on a phone), or left since: nothing goes on unseen.
    if (!visible.value || at.value >= SCENES.length - 1) return stop();
    show(at.value + 1);
    if (at.value >= SCENES.length - 1) return stop();
    schedule();
  }, DWELL_MS);
}
/** From the first step to the last, once. With reduced motion the last step is simply there. */
function play() {
  if (playing.value) return stop();
  stop();
  if (reduced.value) return show(SCENES.length - 1);
  show(0);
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
watch(visible, (v) => {
  if (!v) {
    stop();
    // What was under way is where it ends; nothing is left to play on return.
    plays.value = false;
  }
});
watch(reduced, (r) => {
  if (r) stop();
});
/** The hero's second action: counted, so that a press before this is live is played once it is. */
const asked = useState("comforge-handoff-asked", () => 0);
onMounted(() => {
  mounted.value = true;
  watch(asked, (n) => n > 0 && !playing.value && play(), { immediate: true });
});
onBeforeUnmount(stop);
</script>

<template>
  <figure id="handoff" ref="root" class="context-scene plate scroll-mt-24" data-testid="context-scene" :data-scene="scene.id">
    <figcaption class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <span class="text-lg font-semibold tracking-tight text-highlighted sm:text-xl">{{ CONTEXT.heading }}</span>
      <span class="text-xs text-toned" data-testid="scene-origin">{{ ORIGINS[scene.origin] }}: {{ scene.evidence?.run }}</span>
    </figcaption>

    <!-- What stays: the same four things in every step, the ones this step uses marked. -->
    <div class="context-repository mt-4">
      <p class="flex items-center gap-2 font-semibold text-highlighted"><UIcon name="i-lucide-folder-git-2" class="size-5" aria-hidden="true" />{{ CONTEXT.repository }}</p>
      <ul class="mt-3 grid grid-cols-1 gap-2 min-[22rem]:grid-cols-2 sm:grid-cols-4">
        <li v-for="k in SHARED.reused" :key="k.id">
          <NuxtLink :to="k.to" class="context-kept" :data-used="CONTEXT.uses[scene.id]?.includes(k.id) || undefined"><UIcon :name="k.icon" class="size-4 shrink-0" aria-hidden="true" />{{ k.label }}<span v-if="CONTEXT.uses[scene.id]?.includes(k.id)" class="sr-only">, used in this step</span></NuxtLink>
        </li>
      </ul>
    </div>

    <!-- The steps before what they show: read and tabbed in that order. -->
    <div class="mt-4 flex items-center gap-2">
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

    <div id="handoff-panel" class="mt-6 min-h-[14.5rem] sm:min-h-[10rem]" role="tabpanel" :aria-labelledby="`handoff-${scene.id}`">
      <HandoffLine :line="line" :plays="plays" :size="44" />
      <p class="mt-2 text-sm text-toned"><span class="font-semibold text-highlighted">{{ OUTCOMES[scene.outcome] }}.</span> {{ scene.next }}</p>
      <p v-if="scene.evidence" class="scene-line">
        <code>{{ scene.evidence.line }}</code> <NuxtLink :to="scene.evidence.source" no-prefetch class="font-semibold text-highlighted underline-offset-4 hover:underline">Transcript</NuxtLink>
      </p>
      <p class="sr-only" role="status">{{ used ? `${scene.stage}: ${OUTCOMES[scene.outcome]}. ${scene.text}` : "" }}</p>
    </div>

    <!-- Where each step comes from, and all of them in words: also without JavaScript. -->
    <details class="mt-2 text-sm" data-testid="scene-proof">
      <summary class="min-h-11 cursor-pointer py-3 font-semibold text-highlighted">All six steps in words, from three recorded runs</summary>
      <ol class="grid gap-3 pb-2">
        <li v-for="s in SCENES" :key="s.id" class="border-t border-default pt-2">
          <p class="text-toned"><b class="text-highlighted">{{ s.stage }}: {{ OUTCOMES[s.outcome] }}.</b> {{ s.text }} {{ s.next }}</p>
        </li>
      </ol>
      <p class="pb-2 text-muted">Transcripts: <template v-for="r in runs" :key="r.run"><NuxtLink :to="r.source" no-prefetch class="underline underline-offset-4">{{ r.run }}</NuxtLink>{{ " " }}</template></p>
    </details>
  </figure>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). */
/* A page is read, not worked in: more air between who, their prop and the sentence than in Studio. */
.context-scene .flow-end { gap: 8px; }
.context-scene .flow-words { margin-top: 0.5rem; font-size: 1rem; }
.context-scene { padding: 1.25rem; background: var(--ui-bg); min-width: 0; }
@media (min-width: 640px) { .context-scene { padding: 1.75rem; } }
.context-repository { padding: 1rem; border-radius: var(--radius-group); background: var(--surface-inset); }
.context-kept { display: flex; align-items: center; gap: 0.375rem; min-width: 0; min-height: 2.75rem; padding: 0.25rem 0.5rem; border: 1px solid var(--border-subtle); border-radius: 6px; background: var(--ui-bg); color: var(--ui-text-toned); font-size: 0.8125rem; transition: border-color var(--motion-base) var(--motion-ease-standard), color var(--motion-base) var(--motion-ease-standard); }
.context-kept:hover { border-color: var(--ui-text-toned); }
.context-kept:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
/* Used by this step: told by its weight and edge, and in words to assistive technology. */
.context-kept[data-used] { border-color: var(--ui-text-highlighted); color: var(--ui-text-highlighted); font-weight: 600; }
.scene-line { margin-top: 0.5rem; color: var(--ui-text-muted); font-size: 0.875rem; display: flex; align-items: baseline; gap: 0.75rem; min-width: 0; }
.scene-line code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.context-stages { display: grid; flex: 1 1 auto; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px; padding: 3px; border-radius: 10px; background: var(--surface-inset); }
@media (min-width: 480px) { .context-stages { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
.context-stages button { min-height: 2.75rem; border-radius: 8px; color: var(--ui-text-toned); font-size: 0.875rem; cursor: pointer; }
.context-stages button:hover { color: var(--ui-text-highlighted); }
.context-stages button[aria-selected="true"] { background: var(--ui-bg); color: var(--ui-text-highlighted); font-weight: 600; box-shadow: inset 0 0 0 1px var(--border-subtle); }
.context-stages button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
</style>
