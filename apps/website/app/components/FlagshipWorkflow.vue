<script setup lang="ts">
/**
 * The workflow, one implementation for every entry point (hero and showcase). A labelled
 * simulation over verified fixtures: the policy decisions come from the published
 * @comforge/core at build time and the artifact digest from the fixture's bytes. Playback is
 * user-initiated only and stops on manual control, when the scene leaves the viewport, when the
 * page is hidden and on unmount; it never replays by itself. The server HTML shows a complete,
 * readable state, and every stage stays reachable with the step controls without JavaScript-driven
 * motion (reduced motion settles immediately). Nothing loops: a stage lights its own route (agent,
 * layer, destination) and stays there until the next state change.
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
  /** The ready state's one line for this stage. */
  brief: string;
  summary: string;
  active: Node[];
  command: string;
}
// Commands are the documented CLI (docs/reference/cli.md); identifiers are fixtures.
const STAGES: Stage[] = [
  { title: "Specification", brief: "the plan and its inputs, each hashed", summary: "A planning agent publishes the specification and its design inputs, each with a SHA-256 manifest.", active: ["a0", "m2", "d1"], command: "comforge_publish_specification (MCP over HTTP)\ncomforge artifacts attach --issue 12 inputs/ --purpose input" },
  { title: "Discovery", brief: "what the repository already decided", summary: "The implementing agent starts an isolated checkout and retrieves what the repository already decided.", active: ["a1", "m0", "d0"], command: "npx comforge start ACME-101 --issue 12 --expect-digest <hex>\nnpx comforge knowledge search \"widget cache\"" },
  { title: "Governed operation", brief: "every write decided by code", summary: "Every write is decided by code from observed evidence, never by the agent's own report.", active: ["a1", "m1", "d1"], command: "npx comforge verify ACME-101\nnpx comforge publish ACME-101 --title \"…\" --execute" },
  { title: "Evidence exchange", brief: "results bound to their exact commit", summary: "Screenshots and reports are attached to the pull request, bound to the exact commit they show.", active: ["a2", "m2", "d2"], command: "npx comforge artifacts attach --pr 43 shots/ --purpose evidence --commit HEAD --execute" },
  { title: "Verification", brief: "integrity checked byte for byte", summary: "The reviewing agent verifies every file byte for byte; the ledger records each write once, so a retry reconciles instead of repeating it.", active: ["a2", "m3", "d2"], command: "npx comforge artifacts verify --pr 43 art_…\nnpx comforge review get 43 latest" },
];
interface Item {
  id: Node;
  label: string;
  icon: string;
  role?: string;
}
const AGENTS: Item[] = [
  { id: "a0", label: "ChatGPT", icon: "i-lucide-message-square-text" },
  { id: "a1", label: "Claude Code", icon: "i-lucide-terminal" },
  { id: "a2", label: "Codex", icon: "i-lucide-square-code" },
];
const MODULES: Item[] = [
  { id: "m0", label: "Context retrieval", icon: "i-lucide-search", role: "committed decisions, fresh" },
  { id: "m1", label: "Governance", icon: "i-lucide-shield-check", role: "every write decided by code" },
  { id: "m2", label: "Artifacts", icon: "i-lucide-file-check", role: "SHA-256 manifests" },
  { id: "m3", label: "Durable ledger", icon: "i-lucide-history", role: "each write recorded once" },
];
const DESTINATIONS: Item[] = [
  { id: "d0", label: "Knowledge", icon: "i-lucide-book-open" },
  { id: "d1", label: "Repository", icon: "i-lucide-git-pull-request" },
  { id: "d2", label: "Evidence", icon: "i-lucide-badge-check" },
];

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
/** The stage's own route through the scene: its agent into Comforge, its layer, its destination. */
const IN_PATHS = ["M50 0V10H150V44", "M150 0V44", "M250 0V10H150V44"];
const OUT_PATHS = ["M150 0V34H50V44", "M150 0V44", "M150 0V34H250V44"];
const routeOf = (items: Item[], paths: string[]) => paths[items.findIndex((n) => isActive(n.id))] ?? "";
const routeIn = computed(() => routeOf(AGENTS, IN_PATHS));
const routeOut = computed(() => routeOf(DESTINATIONS, OUT_PATHS));
const activeLayers = computed(() => MODULES.flatMap((n, i) => (isActive(n.id) ? [i] : [])));
/** Playback state in one word, next to the stage: the control's label is never the only cue. */
const mode = computed(() =>
  playing.value ? "Playing" : stage.value < 0 ? "Ready" : stage.value >= STAGES.length - 1 ? "Complete" : "Paused",
);
const READY_STATUS = "Ready: five stages, from specification to verification.";
const stageStatus = (i: number) => `State ${i + 1} of ${STAGES.length}: ${STAGES[i]?.title}`;
const status = computed(() => (stage.value < 0 ? READY_STATUS : stageStatus(stage.value)));
/** The longest status the line can show. It reserves the line's height, so a status that wraps never moves the controls. */
const LONGEST_STATUS = [READY_STATUS, ...STAGES.map((_, i) => stageStatus(i))].reduce((a, b) => (b.length > a.length ? b : a));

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
/**
 * Start, resume or replay. Start (from ready) and replay (after the last stage) show the first
 * stage; resume keeps the current stage and gives it a full dwell before advancing: a paused stage
 * is never skipped. Only the dwell timer or an explicit Next advances.
 */
function play() {
  if (playing.value) return pause();
  if (reduced.value) {
    stage.value = STAGES.length - 1; // settle: final state, no timer
    return;
  }
  if (stage.value < 0 || stage.value >= STAGES.length - 1) stage.value = 0;
  playing.value = true;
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
    :class="{ 'is-ready': stage < 0 }"
    :data-stage="stage"
    :data-playing="playing"
    aria-labelledby="workflow-title"
    data-testid="flagship-workflow"
  >
    <header class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="workflow-title" class="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-primary">
        Interactive workflow · {{ stage < 0 ? "00" : `0${stage + 1}` }}/0{{ STAGES.length }}
      </h2>
      <span class="text-xs text-toned">Simulation · fixture data · no live operations</span>
    </header>

    <ol class="mt-4 grid grid-cols-3 gap-2" aria-label="Agents">
      <li v-for="n in AGENTS" :key="n.id" class="node" :class="{ active: isActive(n.id) }" :aria-current="isActive(n.id) ? 'true' : undefined">
        <UIcon :name="n.icon" class="node-icon" aria-hidden="true" />{{ n.label }}
      </li>
    </ol>
    <div class="connector in" aria-hidden="true">
      <svg viewBox="0 0 300 44" preserveAspectRatio="none">
        <path v-for="d in IN_PATHS" :key="d" class="pipe" :d="d" />
        <path class="route" :class="{ on: routeIn }" :d="routeIn || IN_PATHS[1]" />
      </svg>
      <span class="connector-label">CLI · MCP · SDK</span>
    </div>

    <div class="core">
      <div class="flex items-center justify-between gap-2">
        <p class="flex items-center gap-2 font-mono text-xs font-bold tracking-[0.2em] text-highlighted">
          <svg width="14" height="14" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 4l10 5.8v12.4L16 28 6 22.2V9.8z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" /></svg>
          COMFORGE
        </p>
        <p class="text-xs text-toned">four layers, one infrastructure</p>
      </div>
      <!-- The forge: one plate per layer, each joined to its row. The rows carry the names. -->
      <div class="forge mt-2">
        <ForgeStack class="forge-plates" :active="activeLayers" leaders stretch />
        <ol class="layers" aria-label="Comforge capabilities">
          <li v-for="n in MODULES" :key="n.id" class="layer" :class="{ active: isActive(n.id) }" :aria-current="isActive(n.id) ? 'true' : undefined">
            <span class="layer-label"><UIcon :name="n.icon" class="node-icon" aria-hidden="true" />{{ n.label }}</span>
            <span class="layer-role">{{ n.role }}</span>
          </li>
        </ol>
      </div>
    </div>

    <div class="connector out" aria-hidden="true">
      <svg viewBox="0 0 300 44" preserveAspectRatio="none">
        <path v-for="d in OUT_PATHS" :key="d" class="pipe" :d="d" />
        <path class="route" :class="{ on: routeOut }" :d="routeOut || OUT_PATHS[1]" />
      </svg>
      <span class="connector-label">governed writes · verified reads</span>
    </div>
    <ol class="grid grid-cols-3 gap-2" aria-label="Destinations">
      <li v-for="n in DESTINATIONS" :key="n.id" class="node" :class="{ active: isActive(n.id) }" :aria-current="isActive(n.id) ? 'true' : undefined">
        <UIcon :name="n.icon" class="node-icon" aria-hidden="true" />{{ n.label }}
      </li>
    </ol>

    <!-- One segment per stage, and the playback state in a fixed-width slot beside them; the
         status line below says the stage in words. -->
    <div class="mt-4 flex items-center gap-3">
      <ol class="steps flex-1" aria-hidden="true">
        <li v-for="(s, i) in STAGES" :key="s.title" class="step" :class="{ done: i <= stage }" />
      </ol>
      <p class="min-w-20 text-right font-mono text-xs uppercase tracking-[0.12em] text-toned" data-testid="workflow-mode">{{ mode }}</p>
    </div>

    <div class="mt-2" data-testid="workflow-status">
      <!-- The line shares one grid cell with an invisible copy of the longest status (drawn from
           an attribute, so it is not text), so a status that wraps never moves the controls. -->
      <div class="status-line text-sm font-semibold text-highlighted">
        <span class="status-sizer" :data-text="LONGEST_STATUS" aria-hidden="true" />
        <p aria-live="polite">{{ status }}</p>
      </div>
      <!-- Every panel shares one grid cell: the area is as tall as the tallest panel at any width,
           so stages change without moving the controls, and no space is reserved by guesswork. -->
      <div class="panels mt-1 text-sm text-muted">
        <div class="panel" :class="{ shown: stage < 0 }">
          <ol class="ready-list" aria-label="Stages">
            <li v-for="(s, i) in STAGES" :key="s.title" class="flex items-baseline gap-2">
              <span class="font-mono text-xs text-primary">0{{ i + 1 }}</span>
              <span><span class="font-medium text-default">{{ s.title }}</span><span class="hidden sm:inline"> — {{ s.brief }}</span></span>
            </li>
          </ol>
        </div>
        <div v-for="(s, i) in STAGES" :key="s.title" class="panel" :class="{ shown: stage === i }">
          <p>{{ s.summary }}</p>
          <!-- Discovery: lexical and semantic signals converge on ranked committed documents. -->
          <ul v-if="i === 1" class="convergence mt-2 space-y-1 font-mono text-xs" aria-label="Retrieved documents">
            <li v-for="(r, j) in retrieval" :key="r.path" :style="{ '--i': j }"><span class="lane">{{ r.lane === "both" ? "lexical + semantic" : r.lane }}</span> {{ r.path }}</li>
            <li class="font-sans text-[11px]">CLI and MCP search is lexical; hybrid ranking runs through the SDK.</li>
          </ul>
          <ul v-else-if="i === 2" class="mt-2 space-y-1 text-xs" aria-label="Policy decisions">
            <li v-if="allow"><span class="decision allow">allow</span> {{ allow.label }}</li>
            <li v-if="deny"><span class="decision deny">deny</span> {{ deny.label }} — <code>{{ deny.reasons[0]?.code }}</code></li>
          </ul>
          <p v-else-if="i === 3 || i === 4" class="mt-2 break-all font-mono text-xs">
            <span class="decision allow">{{ i === 4 ? "verified" : "manifest" }}</span> {{ artifact.filename }} · sha256 {{ i === 4 ? artifact.sha256 : `${artifact.sha256.slice(0, 16)}…` }}
          </p>
          <pre v-if="props.variant === 'full'" class="mt-3 overflow-x-auto rounded-md code-surface p-3 font-mono text-xs" :tabindex="stage === i ? 0 : -1" :aria-label="`${s.title} commands`">{{ s.command }}</pre>
        </div>
      </div>
    </div>

    <div class="mt-3 flex flex-wrap gap-2" role="group" aria-label="Workflow controls">
      <!-- A fixed width: the label changes (Run workflow, Pause, Resume, Run again) without moving the other controls. -->
      <UButton size="sm" class="min-w-34 justify-center" :disabled="!mounted" :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'" data-testid="workflow-play" @click="play">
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
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  /* Node edges at ~3:1 against the canvas (WCAG non-text contrast), not the faint layout border. */
  border: 1px solid color-mix(in oklab, var(--ui-text-muted) 85%, var(--ui-bg));
  border-radius: 0.375rem;
  padding: 0.55rem 0.35rem;
  font-size: 0.8125rem;
  color: var(--ui-text-toned);
  background: var(--ui-bg);
  transition: border-color var(--motion-base) var(--motion-ease-standard), background-color var(--motion-base) var(--motion-ease-standard), color var(--motion-base) var(--motion-ease-standard);
}
.node-icon { width: 0.95rem; height: 0.95rem; flex: none; color: var(--ui-text-toned); transition: color var(--motion-base) var(--motion-ease-standard); }
/* Active: a stronger border, weight and contrast, plus aria-current; never colour alone. */
.node.active { border-color: var(--ui-primary); background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); font-weight: 600; box-shadow: inset 0 0 0 1px var(--ui-primary); }
.node.active .node-icon, .layer.active .node-icon { color: var(--ui-primary); }
/* The core is the scene's centre: the one muted surface with a strong edge; agents and
   destinations sit on the canvas around it. Restrained linework, no glow. */
.core {
  border: 2px solid var(--ui-primary);
  border-radius: 0.625rem;
  padding: 0.75rem 0.9rem 0.5rem;
  background: var(--ui-bg-muted);
}
/* Plates and rows share four equal tracks, so each plate's connector meets its own row. */
.forge { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); }
.forge-plates { display: block; width: 100%; height: 100%; }
.layers { display: grid; grid-template-rows: repeat(4, minmax(3rem, 1fr)); }
.layer {
  display: flex; flex-direction: column; justify-content: center; gap: 0.1rem;
  padding: 0.3rem 0 0.3rem 0.6rem; font-size: 0.8125rem; color: var(--ui-text-toned);
  transition: color var(--motion-base) var(--motion-ease-standard);
}
@media (min-width: 640px) {
  .layer { flex-direction: row; align-items: center; justify-content: space-between; gap: 0.75rem; }
  .layer-role { text-align: right; }
}
.layer + .layer { border-top: 1px solid var(--ui-border); }
.layer-label { display: inline-flex; align-items: center; gap: 0.375rem; font-weight: 500; color: var(--ui-text); white-space: nowrap; }
.layer-role { font-size: 0.75rem; }
/* Active: weight and contrast in the row, a filled plate and a heavier connector beside it. */
.layer.active .layer-label { font-weight: 700; color: var(--ui-text-highlighted); }
.layer.active .layer-role { color: var(--ui-text-highlighted); }
.connector { position: relative; height: 2.75rem; }
.connector svg { display: block; width: 100%; height: 100%; }
.connector-label {
  position: absolute; left: 50%; transform: translate(-50%, -50%);
  padding: 0 0.45rem; font-family: var(--font-mono); font-size: 0.6875rem; font-weight: 500; letter-spacing: 0.05em;
  color: var(--ui-text-toned); background: var(--ui-bg); white-space: nowrap;
}
.connector.in .connector-label { top: 62%; }
.connector.out .connector-label { top: 38%; }
.pipe { fill: none; stroke: var(--ui-text-muted); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
/* The active stage's route: one agent in, one destination out. A state change, not a loop. */
.route { fill: none; stroke: var(--ui-primary); stroke-width: 3; stroke-linejoin: round; opacity: 0; vector-effect: non-scaling-stroke; transition: opacity var(--motion-base) var(--motion-ease-standard); }
.route.on { opacity: 1; }
.steps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.25rem; }
/* A pending segment is a hairline at the node-edge contrast; a reached one is a full bar: the
   difference is thickness as well as colour. */
.step { height: 3px; border-radius: 2px; background: color-mix(in oklab, var(--ui-text-muted) 85%, var(--ui-bg)); transform: scaleY(0.34); transition: background-color var(--motion-base) var(--motion-ease-standard), transform var(--motion-base) var(--motion-ease-standard); }
.step.done { background: var(--ui-primary); transform: none; }
.panels { display: grid; grid-template-columns: minmax(0, 1fr); }
.panel { grid-area: 1 / 1; min-width: 0; visibility: hidden; opacity: 0; transition: opacity var(--motion-base) var(--motion-ease-standard), visibility 0s linear var(--motion-base); } /* motion-exception: visibility switches instantly once the fade ends; a zero duration is not motion */
.panel.shown { visibility: visible; opacity: 1; transition: opacity var(--motion-base) var(--motion-ease-standard); }
.status-line { display: grid; grid-template-columns: minmax(0, 1fr); }
.status-line > * { grid-area: 1 / 1; min-width: 0; }
.status-sizer { visibility: hidden; }
.status-sizer::before { content: attr(data-text); }
.ready-list { display: grid; gap: 0.3rem; padding-top: 0.25rem; }
.decision { display: inline-block; min-width: 4.5rem; border-radius: 0.25rem; padding: 0 0.35rem; font-family: var(--font-mono); font-size: 0.7rem; text-align: center; }
.decision.allow { color: var(--ui-success); background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.decision.deny { color: var(--ui-error); background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.lane { color: var(--ui-primary); }
.shown .convergence li { animation: workflow-converge var(--motion-base) var(--motion-ease-entrance) both; animation-delay: calc(var(--i, 0) * var(--motion-fast)); }
@keyframes workflow-converge { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .shown .convergence li { animation: none; } }
</style>
