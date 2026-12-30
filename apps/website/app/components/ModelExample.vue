<script setup lang="ts">
/**
 * One rule as a bounded model, walked (issue #239, R3): with a guard taken out, the recorded steps to the state that must
 * not be; then the repair, and the model as it is. The words and results are the engine's two recorded answers
 * (lib/assurance.ts), the graph the model's own states (lib/modelGraph.ts), where everything is at a moment
 * utils/modelScene.ts. A replay: no engine runs here.
 *
 * The server sends every word of it and the first state; the graph is drawn once it is live. It moves only for the
 * reader's choice or Play, on the site's one clock, and not off screen, in a hidden page or with reduced motion.
 */
import data from "../../.generated/data/assurance.json";
import type { ModelCase } from "../../lib/assurance";
import { LAYERS } from "../utils/homepage";
import { AFTER, atRest, BEFORE, STAGES, walked, walkTo } from "../utils/modelScene";

const m = (data as unknown as { model: ModelCase }).model;
const g = m.graph;
const layer = LAYERS.find((l) => l.id === "behavior");
const root = ref<HTMLElement | null>(null);
const mounted = ref(false);
onMounted(() => (mounted.value = true));
const reduced = useReducedMotion();
const { visible } = useSceneVisibility(root);
const at = ref(0);
const used = ref(false);
const playing = ref(false);
const walk = shallowRef(atRest(0));
/** While it plays, the end of one stage begins the next. */
const { elapsed, over, start, settle, hold, go } = useOneMovement((between) => {
  if (between || !playing.value) return;
  if (at.value < AFTER) show(at.value + 1);
  else playing.value = false;
});
const moment = computed(() => (over() ? walk.value.lasts : elapsed.value));
const view = computed(() => walked(g, walk.value, moment.value));
/** The recorded steps as far as they have been taken; the repair takes the last one back. */
const taken = computed(() => (at.value === AFTER ? BEFORE : at.value === 5 ? 3 : at.value));
const after = computed(() => at.value > BEFORE);
/** What a stage says, and once its result is there, the result: never ahead of the picture. */
const told = (i: number, done: boolean) => {
  if (i === 0) return "The first state: nobody has asked for the document.";
  if (i <= BEFORE) return `Step ${i}: ${m.broken.steps[i - 1]?.action}${i === BEFORE && done ? `, a second time. Counterexample found: ${m.broken.property}` : ""}.`;
  if (i < AFTER) return "The repair: a link that was taken is not taken again.";
  return `The same step is refused now. ${done ? `Proved in all ${m.fixed.states} states of the model.` : "The engine goes on through every other state."}`;
};
const says = computed(() => told(at.value, Math.max(view.value[3] ?? 0, view.value[4] ?? 0) > 0.5));
const paused = ref(false);
function show(i: number) {
  used.value = true;
  const next = walkTo(g, walk.value, moment.value, i);
  at.value = i;
  if (reduced.value || !visible.value) {
    playing.value = false;
    walk.value = atRest(i);
    start(walk.value.lasts);
    return settle();
  }
  walk.value = next;
  start(next.lasts);
}
function choose(i: number) {
  playing.value = paused.value = false;
  show(i);
}
function play() {
  if (paused.value) {
    paused.value = false;
    return go();
  }
  if (playing.value) {
    paused.value = true;
    return hold();
  }
  if (reduced.value) return choose(AFTER);
  playing.value = true;
  show(at.value === AFTER ? 0 : Math.min(AFTER, at.value + 1));
}
/** Unseen, or unwanted: where the stage ends, and no further. */
function rest() {
  playing.value = paused.value = false;
  settle();
}
watch(visible, (v) => !v && rest());
watch(reduced, (r) => r && rest());
</script>

<template>
  <figure ref="root" class="model capability" data-testid="model-example" data-capability="behavior" :data-stage="STAGES[at]" :data-moving="!over() || undefined">
    <h3 class="flex flex-wrap items-baseline justify-between gap-x-4 text-xl font-semibold tracking-tight text-highlighted">{{ layer?.title }} <small class="text-sm font-normal text-muted">{{ layer?.adoption }}</small></h3>
    <p class="mt-1 text-toned">{{ layer?.asks }}</p>
    <div class="ledger-turns mt-4" role="group" aria-label="Explore what could go wrong">
      <button type="button" :aria-pressed="!after" :disabled="!mounted" @click="choose(BEFORE)">Before</button>
      <button type="button" :aria-pressed="after" :disabled="!mounted" @click="choose(AFTER)">After</button>
      <button type="button" :disabled="!mounted" data-testid="model-play" @click="play">{{ reduced && mounted ? "Show the result" : paused ? "Go on" : playing ? "Pause" : at === AFTER ? "Replay" : "Play" }}</button>
    </div>
    <div class="model-body">
      <div>
        <div class="stage model-stage" aria-hidden="true">
          <LazyModelPicture v-if="mounted" :graph="g" :view="view" :way="g.trace.slice(0, taken + 1)" />
        </div>
        <p class="model-says" :aria-hidden="mounted || undefined">{{ used || !mounted ? says : "Play it, or choose a step." }}</p>
        <!-- Said once for a stage, whole: what is seen says its result when it is there. -->
        <p class="sr-only" role="status">{{ used ? told(at, true) : "" }}</p>
      </div>
      <div class="model-words">
        <div :data-now="!after || undefined">
          <h4>With one guard taken out</h4>
          <ol class="model-steps">
            <li v-for="(s, i) in m.broken.steps" :key="i"><button type="button" :aria-current="at === i + 1 ? 'step' : undefined" :disabled="!mounted" @click="choose(i + 1)">{{ s.action }}<small v-if="s.sent"> · sent {{ s.sent }}×</small></button></li>
          </ol>
          <p class="model-verdict text-error"><UIcon name="i-lucide-circle-x" aria-hidden="true" /> Counterexample found: {{ m.broken.property }}</p>
        </div>
        <div :data-now="after || undefined">
          <h4>With the guard</h4>
          <code class="model-line">+ {{ m.repair }}</code>
          <p class="model-verdict text-success"><UIcon name="i-lucide-circle-check" aria-hidden="true" /> Proved in all {{ m.fixed.states }} states of the model</p>
        </div>
      </div>
    </div>
    <figcaption class="mt-4 text-sm text-muted">The rule: {{ m.says }}. {{ m.id }}, {{ m.bounds }}, {{ m.engine }}, {{ m.packages }}. It proves the model within these bounds, not the code. Drawn from its source; the engine counted as many states and transitions ({{ g.transitions }}). <a href="https://github.com/vikramrao1994/comforge/tree/main/evidence/homepage-010/model" class="underline">The record</a> <NuxtLink v-if="layer" :to="layer.link.to" no-prefetch class="underline">{{ layer.link.label }}</NuxtLink></figcaption>
  </figure>
</template>

<style>
/* Not scoped, as the other pictures of this page: an attribute on every element costs its document. */
.model-body { display: grid; gap: 1rem 3rem; margin-top: 1rem; }
@media (min-width: 900px) { .model-body { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); } }
/* Room for the picture before it is drawn. */
.model-stage { aspect-ratio: 470 / 200; }
.model-says { min-height: 3rem; }
.model-words { display: grid; align-content: start; gap: 1.25rem; }
/* Which of the two is on the picture: told by its edge, and in words by the pressed button. */
.model-words > div { min-width: 0; padding-left: 1rem; border-left: 2px solid var(--border-subtle); }
.model-words > [data-now] { border-color: var(--ui-text-highlighted); }
.model-steps { margin-block: 0.25rem; counter-reset: s; }
.model-steps button { width: 100%; min-height: 2.75rem; border-radius: 6px; color: var(--ui-text-toned); text-align: left; cursor: pointer; }
.model-steps button::before { counter-increment: s; content: counter(s) ". "; }
.model-steps button:hover, .model-steps [aria-current] { color: var(--ui-text-highlighted); }
.model-steps [aria-current] { font-weight: 600; }
.model-line { display: block; overflow-x: auto; margin-block: 0.5rem; padding: 0.75rem; border-radius: 8px; background: var(--surface-inset); font-size: 0.8125rem; white-space: nowrap; }
.model h4, .model-verdict { font-weight: 600; color: var(--ui-text-highlighted); }
.model .text-error { color: var(--ui-error); }
.model .text-success { color: var(--ui-success); }
</style>
