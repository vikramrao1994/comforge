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
const after = computed(() => at.value > BEFORE);
/** What a stage says, and once its result is there, the result: never ahead of the picture. */
const told = (i: number, done: boolean) => {
  if (i === 0) return "Nobody has asked for the document yet.";
  if (i <= BEFORE) return `Step ${i}: ${m.broken.steps[i - 1]?.action}${i === BEFORE && done ? `, a second time. Counterexample found: ${m.broken.property}` : ""}.`;
  if (i < AFTER) return "The repair: a link that was taken is not taken again.";
  return `The same step is refused now. ${done ? `Proved in all ${m.fixed.states} states of the model.` : "Every other state is asked as well."}`;
};
/** Only the stage's own result: another one may still be leaving. */
const done = computed(() => (view.value[at.value === AFTER ? 4 : 3] ?? 0) > 0.5);
const says = computed(() => told(at.value, done.value));
/** Said to who does not see it: what was chosen and its result once it is there, and while it plays the results alone. */
const said = computed(() => (used.value && (!playing.value || (done.value && (at.value === BEFORE || at.value === AFTER))) ? says.value : ""));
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
  // What moves already is seen to its end, and then goes on.
  if (over()) show(at.value === AFTER ? 0 : at.value + 1);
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
  <figure ref="root" class="model capability scroll-mt-16" id="model" data-testid="model-example" :data-stage="STAGES[at]" :data-moving="!over() || undefined">
    <h3 class="flex flex-wrap items-baseline justify-between gap-x-4 text-xl font-semibold tracking-tight text-highlighted">{{ layer?.title }} <small class="text-sm font-normal text-muted">{{ layer?.adoption }}</small></h3>
    <p class="mt-1 text-toned">Explore what could go wrong: bounded model verification with Blood, an optional engine.</p>
    <div class="ledger-turns mt-4" role="group" aria-label="The model">
      <button type="button" :aria-pressed="!after" :disabled="!mounted" @click="choose(BEFORE)">Before</button>
      <button type="button" :aria-pressed="after" :disabled="!mounted" @click="choose(AFTER)">After</button>
      <button type="button" :disabled="!mounted" data-testid="model-play" @click="play">{{ reduced && mounted ? "Show the result" : paused ? "Go on" : playing ? "Pause" : at === AFTER ? "Replay" : "Play" }}</button>
    </div>
    <div class="model-body">
      <div>
        <div class="stage model-stage" aria-hidden="true">
          <LazyModelPicture v-if="mounted" :graph="g" :view="view" :after="after" />
        </div>
        <p class="model-says" :aria-hidden="mounted || undefined">{{ used || !mounted ? says : "Play it, or choose a step." }}</p>
        <p class="sr-only" role="status">{{ said }}</p>
      </div>
      <div class="model-words">
        <div :data-now="!after || undefined">
          <h4>With one guard taken out</h4>
          <ol>
            <li v-for="(s, i) in m.broken.steps" :key="i"><button type="button" :aria-current="at === i + 1 ? 'step' : undefined" :disabled="!mounted" @click="choose(i + 1)">{{ s.action }}<small v-if="s.sent"> · sent {{ s.sent }}×</small></button></li>
          </ol>
          <p class="text-error"><UIcon name="i-lucide-circle-x" aria-hidden="true" /> Counterexample found: {{ m.broken.property }}</p>
        </div>
        <div :data-now="after || undefined">
          <h4>With the guard</h4>
          <code>{{ m.repair[0] }}<b>{{ m.repair[1] }}</b>{{ m.repair[2] }}</code>
          <p class="text-success"><UIcon name="i-lucide-circle-check" aria-hidden="true" /> Proved in all {{ m.fixed.states }} states of the model</p>
        </div>
      </div>
    </div>
    <figcaption class="text-sm text-muted">The rule: {{ m.says }}. {{ m.id }}, {{ m.bounds }}, {{ m.engine }}, {{ m.packages }}. It proves the model within these bounds, not the code. Drawn from a copy with the engine's counts ({{ g.before.states }} before, {{ g.after.states }} after) and lit by distance, not in its order. <a :href="m.source" class="underline">The record</a> <NuxtLink v-if="layer" :to="layer.link.to" no-prefetch class="underline">{{ layer.link.label }}</NuxtLink></figcaption>
  </figure>
</template>

<style>
/* Not scoped, and by element where there is one kind: every name and attribute costs the page's document. */
.model-body { display: grid; gap: 1rem 3rem; margin-top: 1rem; }
@media (min-width: 900px) { .model-body { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); } }
/* Room for the picture before it is drawn, and for two lines under it. */
.model-stage { aspect-ratio: 470 / 200; }
.model-says { min-height: 3rem; }
/* Which of the two is on the picture: told by its edge, and in words by the pressed button. */
.model-words > div { margin-bottom: 1.25rem; padding-left: 1rem; border-left: 2px solid var(--border-subtle); }
.model-words > [data-now] { border-color: var(--ui-text-highlighted); }
.model ol { padding-left: 1.25rem; list-style: decimal; }
.model li button { width: 100%; min-height: 2.75rem; color: var(--ui-text-toned); text-align: left; cursor: pointer; }
.model li button:hover, .model [aria-current] { color: var(--ui-text-highlighted); }
.model h4, .model [aria-current], .model-words p { font-weight: 600; }
.model code { display: block; margin-block: 0.5rem; padding: 0.75rem; border-radius: 8px; background: var(--surface-inset); font-size: 0.8125rem; }
</style>
