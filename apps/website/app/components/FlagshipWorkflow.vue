<script setup lang="ts">
/**
 * The workflow, one implementation for every entry point (hero and showcase). A labelled
 * simulation over verified fixtures: the policy decisions come from the published
 * @comforge/core at build time and the artifact digest from the fixture's bytes. Playback is
 * user-initiated only and stops on manual control, when the scene leaves the viewport, when the
 * page is hidden and on unmount; it never replays by itself. The server HTML shows a complete,
 * readable state, and every stage stays reachable with the step controls without JavaScript-driven
 * motion (reduced motion settles immediately).
 */
import artifact from "../../.generated/data/artifact.json";
import policy from "../../.generated/data/policy.json";

const props = withDefaults(defineProps<{ variant?: "hero" | "full" }>(), { variant: "hero" });

const decision = (id: string) => policy.scenarios.find((s) => s.id === id);
const allow = decision("publish-validated");
const deny = decision("target-diverged");

type Node = "a0" | "a1" | "a2" | "m0" | "m1" | "m2" | "m3" | "d0" | "d1" | "d2";
interface Stage {
  title: string;
  summary: string;
  active: Node[];
  command: string;
}
// Commands are the documented CLI (docs/reference/cli.md); identifiers are fixtures.
const STAGES: Stage[] = [
  { title: "Specification", summary: "A planning agent publishes the specification and its design inputs, each with a SHA-256 manifest.", active: ["a0", "m2", "d1"], command: "comforge_publish_specification (MCP over HTTP)\ncomforge artifacts attach --issue 12 inputs/ --purpose input" },
  { title: "Discovery", summary: "The implementing agent starts an isolated checkout and retrieves what the repository already decided.", active: ["a1", "m0", "d0"], command: "npx comforge start ACME-101 --issue 12 --expect-digest <hex>\nnpx comforge knowledge search \"widget cache\"" },
  { title: "Governed operation", summary: "Every write is decided by code from observed evidence, never by the agent's own report.", active: ["a1", "m1", "d1"], command: "npx comforge verify ACME-101\nnpx comforge publish ACME-101 --title \"…\" --execute" },
  { title: "Evidence exchange", summary: "Screenshots and reports are attached to the pull request, bound to the exact commit they show.", active: ["a2", "m2", "d2"], command: "npx comforge artifacts attach --pr 43 shots/ --purpose evidence --commit HEAD --execute" },
  { title: "Verification", summary: "The reviewing agent verifies every file byte for byte; the ledger records each write once, so a retry reconciles instead of repeating it.", active: ["a2", "m3", "d2"], command: "npx comforge artifacts verify --pr 43 art_…\nnpx comforge review get 43 latest" },
];
const AGENTS: [Node, string][] = [["a0", "ChatGPT"], ["a1", "Claude Code"], ["a2", "Codex"]];
const MODULES: [Node, string][] = [["m0", "Context retrieval"], ["m1", "Governance"], ["m2", "Artifacts"], ["m3", "Durable ledger"]];
const DESTINATIONS: [Node, string][] = [["d0", "Knowledge"], ["d1", "Repository"], ["d2", "Evidence"]];

/** Stage dwell while playing. A signal-specific timing (reading time per stage), not a motion token. */
const DWELL_MS = 2400;

const stage = ref(-1); // -1: ready
const playing = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const root = ref<HTMLElement | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;
let observer: IntersectionObserver | null = null;

const current = computed(() => (stage.value >= 0 ? STAGES[stage.value] : undefined));
const isActive = (n: Node) => current.value?.active.includes(n) ?? false;
const progress = computed(() => ((stage.value + 1) / STAGES.length) * 100);
const status = computed(() =>
  stage.value < 0 ? "Ready: five stages, from specification to verification." : `State ${stage.value + 1} of ${STAGES.length}: ${current.value?.title}`,
);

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
  if (stage.value >= STAGES.length - 1) {
    playing.value = false; // finished: never replays by itself
    return;
  }
  timer = setTimeout(() => {
    stage.value += 1;
    schedule();
  }, DWELL_MS);
}
function play() {
  if (playing.value) return pause();
  if (stage.value >= STAGES.length - 1) stage.value = -1;
  if (reduced.value) {
    stage.value = STAGES.length - 1; // settle: final state, no timer
    return;
  }
  playing.value = true;
  stage.value += 1;
  schedule();
}
function next() {
  pause(); // manual control overrides playback
  stage.value = stage.value >= STAGES.length - 1 ? 0 : stage.value + 1;
}
function reset() {
  pause();
  stage.value = -1;
}
function onVisibility() {
  if (document.visibilityState === "hidden") pause();
}

watch(reduced, (r) => {
  if (r && playing.value) {
    pause();
    stage.value = STAGES.length - 1;
  }
});

onMounted(() => {
  mounted.value = true;
  document.addEventListener("visibilitychange", onVisibility);
  if (typeof IntersectionObserver === "function" && root.value) {
    observer = new IntersectionObserver((entries) => {
      if (entries.every((e) => !e.isIntersecting)) pause();
    });
    observer.observe(root.value);
  }
});
onBeforeUnmount(() => {
  pause();
  document.removeEventListener("visibilitychange", onVisibility);
  observer?.disconnect();
});

const retrieval = [
  { path: "docs/decisions/0002-published-harness.md", lane: "both" },
  { path: "docs/decisions/0001-deterministic-governance.md", lane: "lexical" },
  { path: "docs/concepts/engineering-knowledge.md", lane: "semantic" },
];
</script>

<template>
  <section
    ref="root"
    class="workflow"
    :class="{ 'is-playing': playing }"
    :data-stage="stage"
    :data-playing="playing"
    aria-labelledby="workflow-title"
    data-testid="flagship-workflow"
  >
    <header class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="workflow-title" class="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-primary">
        Interactive workflow · {{ stage < 0 ? "00" : `0${stage + 1}` }}/0{{ STAGES.length }}
      </h2>
      <span class="text-xs text-muted">Simulation · fixture data · no live operations</span>
    </header>

    <ol class="mt-4 grid grid-cols-3 gap-2" aria-label="Agents">
      <li v-for="[id, label] in AGENTS" :key="id" class="node" :class="{ active: isActive(id) }">{{ label }}</li>
    </ol>
    <svg class="pipes" viewBox="0 0 300 28" preserveAspectRatio="none" aria-hidden="true">
      <path class="pipe" d="M50 0V12H150V28M150 0V28M250 0V12H150" />
      <path class="signal" d="M50 0V12H150V28M150 0V28M250 0V12H150" />
    </svg>
    <div class="forge">
      <p class="font-mono text-[11px] font-semibold tracking-[0.2em] text-primary">COMFORGE</p>
      <ol class="mt-2 grid grid-cols-2 gap-2" aria-label="Comforge capabilities">
        <li v-for="[id, label] in MODULES" :key="id" class="node" :class="{ active: isActive(id) }">{{ label }}</li>
      </ol>
    </div>
    <svg class="pipes" viewBox="0 0 300 28" preserveAspectRatio="none" aria-hidden="true">
      <path class="pipe" d="M150 0V14H50V28M150 0V28M150 14H250V28" />
      <path class="signal" d="M150 0V14H50V28M150 0V28M150 14H250V28" />
    </svg>
    <ol class="grid grid-cols-3 gap-2" aria-label="Destinations">
      <li v-for="[id, label] in DESTINATIONS" :key="id" class="node" :class="{ active: isActive(id) }">{{ label }}</li>
    </ol>

    <div class="progress-track mt-4" aria-hidden="true"><div class="progress-bar" :style="{ width: `${progress}%` }" /></div>

    <div class="mt-3 min-h-[8.5rem]" aria-live="polite" data-testid="workflow-status">
      <p class="text-sm font-semibold text-highlighted">{{ status }}</p>
      <Transition name="state" mode="out-in">
        <div :key="stage" class="mt-1 text-sm text-muted">
          <p v-if="!current">Specification → discovery → governed operation → evidence exchange → verification. Run it, or step through.</p>
          <template v-else>
            <p>{{ current.summary }}</p>
            <!-- Discovery: lexical and semantic signals converge on ranked committed documents. -->
            <ul v-if="stage === 1" class="convergence mt-2 space-y-1 font-mono text-xs" aria-label="Retrieved documents">
              <li v-for="(r, i) in retrieval" :key="r.path" :style="{ '--i': i }"><span class="lane">{{ r.lane === "both" ? "lexical + semantic" : r.lane }}</span> {{ r.path }}</li>
              <li class="font-sans text-[11px] not-italic">CLI and MCP search is lexical; hybrid ranking runs through the SDK.</li>
            </ul>
            <ul v-else-if="stage === 2" class="mt-2 space-y-1 text-xs" aria-label="Policy decisions">
              <li v-if="allow"><span class="decision allow">allow</span> {{ allow.label }}</li>
              <li v-if="deny"><span class="decision deny">deny</span> {{ deny.label }} — <code>{{ deny.reasons[0]?.code }}</code></li>
            </ul>
            <p v-else-if="stage === 3 || stage === 4" class="mt-2 break-all font-mono text-xs">
              <span class="decision allow">{{ stage === 4 ? "verified" : "manifest" }}</span> {{ artifact.filename }} · sha256 {{ stage === 4 ? artifact.sha256 : `${artifact.sha256.slice(0, 16)}…` }}
            </p>
          </template>
        </div>
      </Transition>
    </div>

    <pre v-if="props.variant === 'full' && current" class="mt-3 overflow-x-auto rounded-md bg-graphite-950 p-3 font-mono text-xs text-graphite-100" tabindex="0" :aria-label="`${current.title} commands`">{{ current.command }}</pre>

    <div class="mt-3 flex flex-wrap gap-2" role="group" aria-label="Workflow controls">
      <UButton size="sm" :disabled="!mounted" :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'" data-testid="workflow-play" @click="play">
        {{ playing ? "Pause" : stage >= STAGES.length - 1 ? "Run again" : stage >= 0 ? "Resume" : "Run workflow" }}
      </UButton>
      <UButton size="sm" color="neutral" variant="outline" :disabled="!mounted" icon="i-lucide-step-forward" data-testid="workflow-next" @click="next">Next step</UButton>
      <UButton size="sm" color="neutral" variant="ghost" :disabled="!mounted || stage < 0" icon="i-lucide-rotate-ccw" data-testid="workflow-reset" @click="reset">Reset</UButton>
    </div>
    <noscript><p class="mt-2 text-xs text-muted">Step controls need JavaScript; the stages are described in the documentation.</p></noscript>
  </section>
</template>

<style scoped>
/* Local: this scene's own chrome. Shared timing comes from the motion tokens. */
.node {
  border: 1px solid var(--ui-border);
  border-radius: 0.375rem;
  padding: 0.55rem 0.25rem;
  text-align: center;
  font-size: 0.8125rem;
  color: var(--ui-text-toned);
  transition: border-color var(--motion-base) var(--motion-ease-standard), background-color var(--motion-base) var(--motion-ease-standard), color var(--motion-base) var(--motion-ease-standard);
}
.node.active {
  border-color: var(--ui-primary);
  background: color-mix(in oklab, var(--ui-primary) 14%, transparent);
  color: var(--ui-text-highlighted);
}
.forge {
  border: 1px solid color-mix(in oklab, var(--ui-primary) 55%, var(--ui-border));
  border-radius: 0.5rem;
  padding: 0.75rem;
}
.pipes { display: block; width: 100%; height: 1.75rem; }
.pipe { fill: none; stroke: var(--ui-border-accented); stroke-width: 1.5; }
.signal { fill: none; stroke: var(--ui-primary); stroke-width: 2; stroke-dasharray: 10 150; opacity: 0; }
/* The one exceptional loop: only while the user has it playing. */
.is-playing .signal { opacity: 1; animation: workflow-flow 1.1s linear infinite; } /* motion-exception: a continuous flow cue while the user plays; a loop has no token */
@keyframes workflow-flow { from { stroke-dashoffset: 160; } to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .is-playing .signal { animation: none; opacity: 0; } }
.progress-track { height: 3px; background: var(--ui-bg-accented); border-radius: 2px; overflow: hidden; }
.progress-bar { height: 100%; background: var(--ui-primary); transition: width var(--motion-slow) var(--motion-ease-entrance); }
.decision { display: inline-block; min-width: 4.5rem; border-radius: 0.25rem; padding: 0 0.35rem; font-family: var(--font-mono); font-size: 0.7rem; text-align: center; }
.decision.allow { color: var(--ui-success); background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.decision.deny { color: var(--ui-error); background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.lane { color: var(--ui-primary); }
.convergence li { animation: workflow-converge var(--motion-base) var(--motion-ease-entrance) both; animation-delay: calc(var(--i, 0) * var(--motion-fast)); }
@keyframes workflow-converge { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .convergence li { animation: none; } }
</style>
