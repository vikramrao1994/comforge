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
    :class="{ 'is-playing': playing, 'is-ready': stage < 0 }"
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
    <div class="connector" aria-hidden="true">
      <svg viewBox="0 0 300 30" preserveAspectRatio="none">
        <path class="pipe" d="M50 0V12H250V0M150 12V30" />
        <path class="signal" d="M50 0V12H150V30M250 0V12H150" />
      </svg>
      <span class="connector-label">CLI · MCP · SDK</span>
    </div>

    <div class="core">
      <div class="flex items-center justify-between gap-2">
        <p class="flex items-center gap-2 font-mono text-xs font-bold tracking-[0.2em] text-highlighted">
          <svg width="14" height="14" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 4l10 5.8v12.4L16 28 6 22.2V9.8z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" /></svg>
          COMFORGE
        </p>
        <p class="hidden text-xs text-toned sm:block">one infrastructure layer</p>
      </div>
      <ol class="mt-3 grid grid-cols-2 gap-2" aria-label="Comforge capabilities">
        <li v-for="n in MODULES" :key="n.id" class="node module" :class="{ active: isActive(n.id) }" :aria-current="isActive(n.id) ? 'true' : undefined">
          <span class="flex items-center gap-1.5 font-medium"><UIcon :name="n.icon" class="node-icon" aria-hidden="true" />{{ n.label }}</span>
          <span class="module-role">{{ n.role }}</span>
        </li>
      </ol>
    </div>

    <div class="connector" aria-hidden="true">
      <svg viewBox="0 0 300 30" preserveAspectRatio="none">
        <path class="pipe" d="M150 0V18M50 30V18H250V30" />
        <path class="signal" d="M150 0V18H50V30M150 18H250V30M150 18V30" />
      </svg>
      <span class="connector-label">governed writes · verified reads</span>
    </div>
    <ol class="grid grid-cols-3 gap-2" aria-label="Destinations">
      <li v-for="n in DESTINATIONS" :key="n.id" class="node" :class="{ active: isActive(n.id) }" :aria-current="isActive(n.id) ? 'true' : undefined">
        <UIcon :name="n.icon" class="node-icon" aria-hidden="true" />{{ n.label }}
      </li>
    </ol>

    <div class="progress-track mt-4" aria-hidden="true"><div class="progress-bar" :style="{ width: `${progress}%` }" /></div>

    <div class="mt-3" data-testid="workflow-status">
      <p class="text-sm font-semibold text-highlighted" aria-live="polite">{{ status }}</p>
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
.node.active .node-icon { color: var(--ui-primary); }
.module { flex-direction: column; align-items: flex-start; gap: 0.15rem; padding: 0.6rem 0.7rem; text-align: left; }
.module-role { font-size: 0.75rem; color: var(--ui-text-toned); }
@media (max-width: 639px) { .module-role { display: none; } }
/* The core is the scene's centre: the one muted surface with a strong edge; agents and
   destinations sit on the canvas around it. Restrained linework, no glow. */
.core {
  border: 2px solid var(--ui-primary);
  border-radius: 0.625rem;
  padding: 0.9rem;
  background: var(--ui-bg-muted);
}
.core .node:not(.active) { background: var(--ui-bg); }
.connector { position: relative; height: 1.9rem; }
.connector svg { display: block; width: 100%; height: 100%; }
.connector-label {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  padding: 0 0.45rem; font-family: var(--font-mono); font-size: 0.6875rem; font-weight: 500; letter-spacing: 0.05em;
  color: var(--ui-text-toned); background: var(--ui-bg); white-space: nowrap;
}
.pipe { fill: none; stroke: var(--ui-text-muted); stroke-width: 1.5; vector-effect: non-scaling-stroke; }

.signal { fill: none; stroke: var(--ui-primary); stroke-width: 2; stroke-dasharray: 10 150; opacity: 0; vector-effect: non-scaling-stroke; }
/* The one exceptional loop: only while the user has it playing. */
.is-playing .signal { opacity: 1; animation: workflow-flow 1.1s linear infinite; } /* motion-exception: a continuous flow cue while the user plays; a loop has no token */
@keyframes workflow-flow { from { stroke-dashoffset: 160; } to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .is-playing .signal { animation: none; opacity: 0; } }
.progress-track { height: 3px; background: var(--ui-bg-accented); border-radius: 2px; overflow: hidden; }
.progress-bar { height: 100%; background: var(--ui-primary); transition: width var(--motion-slow) var(--motion-ease-entrance); }
.panels { display: grid; grid-template-columns: minmax(0, 1fr); }
.panel { grid-area: 1 / 1; min-width: 0; visibility: hidden; opacity: 0; transition: opacity var(--motion-base) var(--motion-ease-standard), visibility 0s linear var(--motion-base); } /* motion-exception: visibility switches instantly once the fade ends; a zero duration is not motion */
.panel.shown { visibility: visible; opacity: 1; transition: opacity var(--motion-base) var(--motion-ease-standard); }
.ready-list { display: grid; gap: 0.3rem; padding-top: 0.25rem; }
.decision { display: inline-block; min-width: 4.5rem; border-radius: 0.25rem; padding: 0 0.35rem; font-family: var(--font-mono); font-size: 0.7rem; text-align: center; }
.decision.allow { color: var(--ui-success); background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.decision.deny { color: var(--ui-error); background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.lane { color: var(--ui-primary); }
.shown .convergence li { animation: workflow-converge var(--motion-base) var(--motion-ease-entrance) both; animation-delay: calc(var(--i, 0) * var(--motion-fast)); }
@keyframes workflow-converge { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .shown .convergence li { animation: none; } }
</style>
