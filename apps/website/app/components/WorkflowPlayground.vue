<script setup lang="ts">
/**
 * The workflow playground (#203): one implementation for the homepage and /workflows, replacing the
 * single five-stage simulation. Six scenarios over recorded runs (lib/scenarios.ts): pick one, step
 * through its stages on a rail of faces, and read each stage's evidence: the recorded command and
 * the line it printed, or, for the one documented scenario, the released behaviour over synthetic
 * data. A replay, never an execution: nothing here runs a command, reaches an agent or writes.
 *
 * Playback is the reader's: it starts only on Play, stops on any manual control, when the scene
 * leaves the viewport or the page is hidden, and on unmount; it never replays by itself; with
 * reduced motion Play settles on the last stage. The server HTML is a complete, readable state, and
 * on /workflows every stage of every scenario is in a native disclosure that works without
 * JavaScript. With `share`, the state is the page's link (`?scenario=&step=`): it loads, survives a
 * reload, and the back button returns to the scenario before.
 */
import data from "../../.generated/data/scenarios.json";
import type { ResolvedScenario, ResolvedStep } from "../../lib/scenarios";
import { expressionOf, identity } from "../utils/agentIdentity";
import { back, choose, fromQuery, goTo, initialState, isLast, next, type PlaygroundState, reset, shareLink, stateQuery } from "../utils/playground";

const props = withDefaults(defineProps<{ share?: boolean }>(), { share: false });
const SCENARIOS = data as unknown as ResolvedScenario[];

/** Reading time per stage while playing: a pace named here, not a motion token. */
const DWELL_MS = 3200;
/** How long the copy confirmation stays: a reading time for the feedback. */
const FEEDBACK_MS = 2000;

const state = ref<PlaygroundState>(initialState(SCENARIOS));
const playing = ref(false);
const mounted = ref(false);
const copied = ref("");
const reduced = useReducedMotion();
const root = ref<HTMLElement | null>(null);
const { visible } = useSceneVisibility(root);
const route = useRoute();
const router = useRouter();
let timer: ReturnType<typeof setTimeout> | null = null;
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const scenario = computed(() => SCENARIOS.find((s) => s.id === state.value.scenario) ?? (SCENARIOS[0] as ResolvedScenario));
const step = computed(() => scenario.value.steps[state.value.step] as ResolvedStep);
const recorded = computed(() => scenario.value.steps.every((s) => s.evidence.kind === "recorded"));
const last = computed(() => isLast(SCENARIOS, state.value));
const status = computed(() => `Step ${state.value.step + 1} of ${scenario.value.steps.length}: ${step.value.stage}`);
const mode = computed(() => (playing.value ? "Playing" : last.value ? "Complete" : "Paused"));

const ROLE: Record<string, string> = { you: "You", plan: "Plans", build: "Builds", review: "Reviews", comforge: "Comforge" };
const TONE_WORD: Record<string, string> = { neutral: "Recorded", info: "Working", ok: "Passed", warn: "Attention", error: "Refused" };
const faceOf = (s: ResolvedStep) => identity(s.runner);
const actor = (s: ResolvedStep) => (s.runner ? `${ROLE[s.role]} · ${faceOf(s).name}` : ROLE[s.role]);

function clearTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}
function pause() {
  clearTimer();
  playing.value = false;
}
function schedule() {
  clearTimer();
  if (!playing.value) return;
  if (last.value) {
    playing.value = false; // finished: never replays by itself
    return;
  }
  timer = setTimeout(() => {
    state.value = next(SCENARIOS, state.value);
    schedule();
  }, DWELL_MS);
}
function play() {
  if (playing.value) return pause();
  if (reduced.value) {
    state.value = goTo(SCENARIOS, state.value, scenario.value.steps.length - 1); // settle: no timer
    return;
  }
  if (last.value) state.value = reset(state.value);
  playing.value = true;
  schedule();
}
const onNext = () => {
  pause();
  state.value = next(SCENARIOS, state.value);
};
const onBack = () => {
  pause();
  state.value = back(state.value);
};
const onReset = () => {
  pause();
  state.value = reset(state.value);
};
const onChoose = (id: string) => {
  pause();
  state.value = choose(SCENARIOS, state.value, id);
};
const lane = ref<HTMLElement[]>([]);
function onPick(i: number) {
  pause();
  state.value = goTo(SCENARIOS, state.value, i);
}
/** The rail is one tab stop: arrows, Home and End move between stages, as in a toolbar. */
function onLaneKey(e: KeyboardEvent) {
  const n = scenario.value.steps.length;
  const to = { ArrowRight: state.value.step + 1, ArrowLeft: state.value.step - 1, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  onPick(Math.min(Math.max(to, 0), n - 1));
  nextTick(() => lane.value[state.value.step]?.focus());
}

async function copyLink() {
  if (copyTimer) clearTimeout(copyTimer);
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(shareLink(window.location.origin, state.value));
    copied.value = "Link copied";
  } catch {
    copied.value = "Copy failed: the link is in the address bar";
  }
  copyTimer = setTimeout(() => {
    copied.value = "";
    copyTimer = null;
  }, FEEDBACK_MS);
}

watch(reduced, (r) => {
  if (r && playing.value) {
    pause();
    state.value = goTo(SCENARIOS, state.value, scenario.value.steps.length - 1);
  }
});
// Leaving the viewport or hiding the page stops playback; it does not resume by itself.
watch(visible, (v) => v || pause(), { flush: "sync" });

// The link is the state (on /workflows): a new scenario is a history entry, a step replaces it.
watch(state, (now, before) => {
  if (!props.share || !mounted.value) return;
  // Only a change the reader made is written: a page opened without a state keeps its address
  // (and its #section) until then.
  const named = fromQuery(SCENARIOS, route.query);
  if (named.scenario === now.scenario && named.step === now.step) return;
  const query = stateQuery(now);
  const to = { query: { ...route.query, ...query }, hash: route.hash };
  if (before && now.scenario !== before.scenario) router.push(to);
  else router.replace(to);
});
watch(
  () => [route.query.scenario, route.query.step],
  () => {
    if (!props.share || !mounted.value) return;
    const s = fromQuery(SCENARIOS, route.query);
    if (s.scenario !== state.value.scenario || s.step !== state.value.step) {
      pause();
      state.value = s;
    }
  },
);

onMounted(() => {
  if (props.share) state.value = fromQuery(SCENARIOS, route.query);
  mounted.value = true;
});
onBeforeUnmount(() => {
  pause();
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <section ref="root" class="playground" :data-scenario="scenario.id" :data-step="state.step" :data-playing="playing || undefined" aria-labelledby="playground-title" data-testid="workflow-playground">
    <h3 id="playground-title" class="sr-only">Workflow playground</h3>
    <!-- The scenarios: one pressed at a time. -->
    <div class="flex flex-wrap gap-2" role="group" aria-label="Scenarios" data-testid="playground-scenarios">
      <UButton
        v-for="s in SCENARIOS"
        :key="s.id"
        size="md"
        class="min-h-11"
        :color="s.id === scenario.id ? 'primary' : 'neutral'"
        :variant="s.id === scenario.id ? 'solid' : 'outline'"
        :aria-pressed="s.id === scenario.id"
        :disabled="!mounted"
        :data-scenario="s.id"
        @click="onChoose(s.id)"
      >{{ s.title }}</UButton>
    </div>
    <p class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-toned">
      <span>{{ scenario.summary }}</span>
      <span class="pill" :data-tone="recorded ? 'info' : 'neutral'" data-testid="playground-kind">{{ recorded ? "Recorded run, replayed" : "Documented behaviour, synthetic data" }}</span>
    </p>

    <!-- The rail: each stage with the face of who acts; reached stages filled, the current one
         underlined and bold. One tab stop; arrows move. -->
    <ol class="rail mt-8" aria-label="Stages" data-testid="playground-rail" @keydown="onLaneKey">
      <li v-for="(s, i) in scenario.steps" :key="`${scenario.id}-${s.id}`" class="rail-item" :data-reached="i <= state.step || undefined">
        <button
          :ref="(el) => { if (el) lane[i] = el as HTMLElement }"
          type="button"
          class="rail-stop"
          :tabindex="i === state.step ? 0 : -1"
          :aria-current="i === state.step ? 'step' : undefined"
          :disabled="!mounted"
          @click="onPick(i)"
        >
          <span class="face" aria-hidden="true">
            <AgentAvatar v-if="s.runner" :identity="faceOf(s)" :size="32" :active="i === state.step && (s.state === 'running' || s.state === 'verifying')" :expression="i === state.step ? expressionOf(s.state) : 'idle'" />
            <UIcon v-else-if="s.role === 'you'" name="i-lucide-user-round" class="size-5" aria-hidden="true" />
            <svg v-else width="20" height="20" viewBox="0 0 32 32"><path d="M16 4l10 5.8v12.4L16 28 6 22.2V9.8z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" /></svg>
          </span>
          <span class="rail-label">{{ s.stage }}</span>
        </button>
      </li>
    </ol>

    <!-- The inspector: who acts, what happened, and its evidence. -->
    <div class="inspector card-frame mt-6 p-5 sm:p-6" data-testid="playground-inspector">
      <Transition name="state" mode="out-in">
        <div :key="`${scenario.id}-${step.id}`">
          <div class="flex flex-wrap items-center gap-3">
            <AgentAvatar v-if="step.runner" :identity="faceOf(step)" :size="44" :tone="step.tone" :active="step.state === 'running' || step.state === 'verifying'" :expression="expressionOf(step.state)" />
            <p class="font-semibold text-highlighted">{{ actor(step) }}</p>
            <span class="pill" :data-tone="step.tone">{{ TONE_WORD[step.tone] }}</span>
          </div>
          <p class="mt-3 max-w-[62ch] text-lg text-highlighted">{{ step.text }}</p>
          <div v-if="step.evidence.kind === 'recorded'" class="evidence code-surface mt-4 rounded-lg p-4 font-mono text-xs" data-testid="playground-evidence">
            <p v-for="(c, j) in step.evidence.command" :key="j" class="whitespace-pre-wrap break-all"><span aria-hidden="true">$ </span>{{ c }}</p>
            <p v-if="step.evidence.line" class="mt-2 break-all opacity-80">{{ step.evidence.line }}</p>
            <p class="evidence-foot mt-3 flex flex-wrap gap-x-4 font-sans">
              <span>Recorded output · exit {{ step.evidence.exit }}</span>
              <NuxtLink :to="step.evidence.transcript" class="underline underline-offset-4">Transcript</NuxtLink>
            </p>
          </div>
          <div v-else class="card mt-4 p-4 text-sm" data-testid="playground-evidence">
            <p class="font-mono text-xs text-highlighted">{{ step.evidence.note }}</p>
            <p class="mt-2 text-muted">Released behaviour from the guide, shown over synthetic data. Not a recording.</p>
          </div>
        </div>
      </Transition>
    </div>

    <!-- Controls: icon-led, each with its words. -->
    <div class="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Playground controls">
      <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" class="min-h-11" :disabled="!mounted || state.step === 0" data-testid="workflow-back" @click="onBack">Back</UButton>
      <UButton trailing-icon="i-lucide-chevron-right" class="min-h-11" :disabled="!mounted || last" data-testid="workflow-next" @click="onNext">Next</UButton>
      <UButton :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'" color="neutral" variant="outline" class="min-h-11" :disabled="!mounted" data-testid="workflow-play" @click="play">{{ playing ? "Pause" : "Play" }}</UButton>
      <UButton icon="i-lucide-rotate-ccw" color="neutral" variant="ghost" class="min-h-11" :disabled="!mounted" data-testid="workflow-reset" @click="onReset">Reset</UButton>
      <UButton icon="i-lucide-link" color="neutral" variant="ghost" class="min-h-11" :disabled="!mounted" data-testid="playground-copy" @click="copyLink">Copy link</UButton>
      <span class="text-sm text-toned" role="status" data-testid="playground-copied">{{ copied }}</span>
    </div>
    <p class="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm">
      <span class="font-semibold text-highlighted" aria-live="polite" data-testid="workflow-status">{{ status }}</span>
      <span class="font-mono text-xs uppercase tracking-[0.12em] text-toned" data-testid="workflow-mode">{{ mode }}</span>
    </p>
    <p class="mt-2 text-xs text-muted">
      A replay of recorded runs: nothing here runs a command, reaches an agent or writes.
      <NuxtLink :to="scenario.more.to" class="font-semibold text-highlighted underline-offset-4 hover:underline">{{ scenario.more.label }}</NuxtLink>
    </p>

    <!-- Every stage of every scenario as text: the complete content without JavaScript. -->
    <details v-if="share" class="mt-6 text-sm" data-testid="playground-text">
      <summary class="min-h-11 cursor-pointer py-2 font-semibold text-highlighted">Every scenario as text</summary>
      <div class="grid gap-6 pt-2 md:grid-cols-2">
        <section v-for="s in SCENARIOS" :key="s.id" :aria-label="s.title">
          <h4 class="font-semibold text-highlighted">{{ s.title }}</h4>
          <ol class="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li v-for="x in s.steps" :key="x.id"><span class="font-medium text-default">{{ x.stage }}</span> ({{ actor(x) }}): {{ x.text }}</li>
          </ol>
        </section>
      </div>
    </details>
  </section>
</template>

<style scoped>
/* The rail (visual grammar): a hairline through the stages, filled up to the current one. */
.rail { display: flex; gap: 0; overflow-x: auto; padding-bottom: 0.25rem; }
.rail-item { position: relative; flex: 1 0 6.5rem; }
.rail-item + .rail-item::before { content: ""; position: absolute; top: 22px; right: calc(50% + 26px); left: calc(-50% + 26px); height: 1px; background: var(--site-connector); transition: background-color var(--motion-base) var(--motion-ease-standard); }
.rail-item[data-reached] + .rail-item[data-reached]::before { background: var(--site-signal); height: 2px; }
.rail-stop { display: flex; width: 100%; flex-direction: column; align-items: center; gap: 0.5rem; padding: 0 0.25rem 0.25rem; border-radius: var(--radius-group); color: var(--ui-text-muted); }
.rail-stop:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.face { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--site-connector); color: var(--ui-text-toned); background: var(--ui-bg); transition: box-shadow var(--motion-base) var(--motion-ease-standard); }
.rail-item[data-reached] .face { box-shadow: inset 0 0 0 1.5px var(--site-signal); }
.rail-label { font-size: 0.8125rem; line-height: 1.2; text-align: center; }
.rail-item[data-reached] .rail-label { color: var(--ui-text-toned); }
.rail-stop[aria-current="step"] .rail-label { color: var(--ui-text-highlighted); font-weight: 600; text-decoration: underline; text-underline-offset: 4px; }
.evidence-foot { color: var(--site-code-muted); }
@media (forced-colors: active) { .rail-stop[aria-current="step"] { outline: 2px solid CanvasText; } }
</style>
