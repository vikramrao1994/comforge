<script setup lang="ts">
/**
 * The cross-agent relay (#165): one recorded run in which a planning client (MCP), a coding agent
 * (CLI) and a review client (MCP) work through the same repository records, never talking to each
 * other. Five stages, each with who acted, how, under which principal, the recorded commands and
 * output, the value it is bound to (an evidence packet) and the permission decision. Facts come
 * from lib/connected.ts, which checks every join at build time; nothing is typed here.
 *
 * Playback is user-started only: Play moves through the stages at a reading pace; it stops on
 * pause, a stage chosen by hand, leaving the viewport, a hidden page and unmount, and a finished
 * run never restarts itself. With reduced motion, Play settles on the last stage. Without
 * JavaScript every stage reads in full, in order, inside the same fixed-height frame, so hydrating
 * never moves the page. The one motion: the rail's progress and the packet reaching the chosen
 * stage (`--motion-slow`, a named state change), off with reduced motion.
 */
import connected from "../../.generated/data/connected.json";
import proofs from "../../.generated/data/proofs.json";

type Line = { kind: "cmd" | "out" | "exit"; text: string };
const principals = Object.fromEntries(connected.principals.map((p) => [p.id, p]));
const local = connected.principals.every((p) => !p.writes.some((w) => /start|verify|deliver/.test(w)));
const stages = connected.stages.map((s) => {
  const p = s.principal ? principals[s.principal] : null;
  return {
    ...s,
    lines: s.commands.flatMap((c): Line[] => [
      ...c.command.map((t, i) => ({ kind: "cmd" as const, text: `${i === 0 ? "$" : " "} ${t}` })),
      ...c.output.map((t) => ({ kind: "out" as const, text: t })),
      ...(c.exit !== 0 ? [{ kind: "exit" as const, text: `[exit ${c.exit}]` }] : []),
    ]),
    who: p ? `principal ${p.id} · ${p.profiles.join(", ")}` : "no principal: its own checkout",
    decision: p
      ? `Allowed: ${p.id} holds ${p.profiles.filter((x) => x !== "read-only").join(", ") || "no write profile"}.`
      : local
        ? "Local: no host principal can run this."
        : "Local, through the CLI.",
  };
});
const refused = connected.refused;
const rc = connected.repositoryCase;
const files = proofs.artifacts;
const short = (sha: string) => sha.slice(0, 7);
const cli = connected.packages["@comforge/cli"];
const mcp = connected.packages["@comforge/mcp"];

/** Reading time per stage while playing, not a motion token: long enough to read its packet. */
const STAGE_MS = 3200;

const active = ref(0);
const playing = ref(false);
const started = ref(false);
/** The live region speaks only after the reader acts: a page load announces nothing. */
const touched = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const root = ref<HTMLElement | null>(null);
const { visible } = useSceneVisibility(root);
let timer: ReturnType<typeof setTimeout> | null = null;

const stage = computed(() => stages[active.value] ?? stages[0]);
const last = stages.length - 1;
const mode = computed(() => (playing.value ? "Playing" : !started.value ? "Ready" : active.value === last ? "Complete" : "Paused"));
const status = computed(() => `Stage ${active.value + 1} of ${stages.length}: ${stage.value?.label}, ${stage.value?.actor} through ${stage.value?.transport}`);

function clearTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}
function stop() {
  playing.value = false;
  clearTimer();
}
function advance() {
  if (active.value >= last) {
    stop();
    return;
  }
  active.value++;
  timer = setTimeout(advance, STAGE_MS);
}
function play() {
  started.value = true;
  touched.value = true;
  if (reduced.value) {
    active.value = last;
    return;
  }
  if (active.value >= last) active.value = 0;
  playing.value = true;
  timer = setTimeout(advance, STAGE_MS);
}
function toggle() {
  if (playing.value) stop();
  else play();
}
function choose(i: number) {
  touched.value = true;
  stop();
  active.value = i;
}
function onKey(e: KeyboardEvent, i: number) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  const n = e.key === "Home" ? 0 : e.key === "End" ? last : d ? (i + d + stages.length) % stages.length : -1;
  if (n < 0) return;
  e.preventDefault();
  choose(n);
  (root.value?.querySelector(`#relay-tab-${n}`) as HTMLElement | null)?.focus();
}
watch(visible, (v) => {
  if (!v) stop();
});
watch(reduced, (r) => {
  if (r && playing.value) {
    stop();
    active.value = last;
  }
});
onMounted(() => {
  mounted.value = true;
});
onBeforeUnmount(clearTimer);
</script>

<template>
  <div ref="root" data-testid="agent-relay" :data-playing="playing" :data-stage="active">
  <div class="relay code-surface" :style="{ '--progress': active / last }">
    <div class="flex flex-wrap items-start justify-between gap-4 px-4 pt-4 sm:px-6 sm:pt-6">
      <div class="min-w-0 basis-full sm:basis-0 sm:flex-1">
        <!-- The rail: one node per stage, the line filled up to the chosen one. -->
        <div role="tablist" aria-label="Stages of the recorded run" class="relay-rail">
          <span class="relay-track" aria-hidden="true"><span class="relay-fill" /></span>
          <button
            v-for="(s, i) in stages"
            :id="`relay-tab-${i}`"
            :key="s.id"
            type="button"
            role="tab"
            class="relay-tab"
            :aria-selected="i === active"
            :data-reached="i <= active ? '' : undefined"
            aria-controls="relay-frame"
            :tabindex="i === active ? 0 : -1"
            :disabled="!mounted"
            :data-testid="`relay-tab-${s.id}`"
            @click="choose(i)"
            @keydown="onKey($event, i)"
          >
            <span class="relay-node" aria-hidden="true" />
            <span class="font-semibold">{{ s.label }}</span>
          </button>
        </div>
      </div>
      <UButton
        :disabled="!mounted"
        size="lg"
        color="neutral"
        variant="outline"
        class="relay-play min-h-11"
        :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
        data-testid="relay-play"
        @click="toggle"
      >
        {{ playing ? "Pause" : active === last && started ? "Replay" : "Play the run" }}
      </UButton>
    </div>

    <div id="relay-frame" class="relay-frame" role="tabpanel" :aria-labelledby="`relay-tab-${active}`" tabindex="0" data-testid="relay-frame">
      <template v-if="mounted && stage">
        <Transition name="state" mode="out-in">
          <section :key="stage.id">
            <p class="relay-who font-mono text-xs"><span class="relay-step">0{{ stage.n }}</span> {{ stage.actor }} · {{ stage.transport }} · {{ stage.who }}</p>
            <p class="mt-1 text-base font-semibold">{{ stage.action[0]?.toUpperCase() }}{{ stage.action.slice(1) }}</p>
            <pre class="relay-pre"><span v-for="(l, j) in stage.lines" :key="j" :class="`relay-${l.kind}`">{{ l.text }}
</span></pre>
            <p class="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <span class="packet relay-packet" data-bound data-testid="relay-packet">{{ stage.packet.label }} <b>{{ stage.packet.value }}</b></span>
              <span class="relay-decision" data-testid="relay-decision">{{ stage.decision }}</span>
            </p>
            <p v-if="stage.id === 'review'" class="relay-decision mt-2 text-sm" data-testid="relay-refused">
              Refused on the same host: <span class="font-mono">{{ refused.line }}</span>
            </p>
          </section>
        </Transition>
      </template>
      <template v-else>
        <section v-for="s in stages" :key="s.id" :aria-label="`Stage ${s.n}: ${s.label}`" class="mb-6">
          <p class="relay-who font-mono text-xs">0{{ s.n }} {{ s.label }} — {{ s.actor }} · {{ s.transport }} · {{ s.who }}</p>
          <pre class="relay-pre"><span v-for="(l, j) in s.lines" :key="j" :class="`relay-${l.kind}`">{{ l.text }}
</span></pre>
          <p class="mt-2 text-sm"><span class="packet" data-bound>{{ s.packet.label }} <b>{{ s.packet.value }}</b></span> {{ s.decision }}</p>
        </section>
        <p class="text-sm">Refused on the same host: <span class="font-mono">{{ refused.line }}</span></p>
      </template>
    </div>
    <p class="relay-bar">
      <span>{{ mode }}</span>
      <span class="sr-only" aria-live="polite" data-testid="relay-status">{{ touched ? status : "" }}</span>
      <span>
        Recorded by CI: published CLI {{ cli }}, MCP {{ mcp }}, synthetic GitHub, SDK clients (not hosted models).
        <NuxtLink :to="connected.page" class="underline underline-offset-2">The transcript</NuxtLink>.
      </span>
    </p>
  </div>
  <div class="mt-6 grid gap-x-12 gap-y-4 md:grid-cols-2">
  <div id="artifacts" class="scroll-mt-24">
    <h3 class="text-lg font-semibold text-highlighted">Files, verified on read</h3>
    <p class="mt-1 text-sm text-muted">
      Pulled only when the SHA-256 matches; a tampered <span class="font-mono">{{ files.refused.name }}</span> was refused.
      <NuxtLink :to="files.refs[0]?.page ?? '/docs/demos'" class="text-primary underline underline-offset-2">Recorded run</NuxtLink>.
    </p>
  </div>
  <div>
  <h3 class="text-lg font-semibold text-highlighted">On this repository</h3>
  <p class="mt-1 text-sm text-muted" data-testid="repository-case">
    #{{ rc.issue }} to #{{ rc.pullRequest }}: {{ rc.files }} mockups via a remote MCP host, pulled verified; screenshots bound to
    {{ short(rc.screenshotCommit) }}, not the merged {{ short(rc.mergedHead) }}.
    <template v-if="!rc.reviewRecorded">No connected review was recorded; a person merged.</template>
  </p>
  </div>
  </div>
  </div>
</template>

<style scoped>
.relay {
  border: 1px solid var(--site-code-border);
  border-radius: calc(var(--ui-radius) * 2);
  overflow: hidden;
}
.relay-rail {
  position: relative;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 0.25rem;
}
/* The track runs through the nodes' centres; its fill is the progress to the chosen stage. */
.relay-track {
  position: absolute;
  left: 0.3125rem;
  right: calc(20% - 0.3125rem);
  top: 0.3125rem;
  height: 1px;
  background: var(--site-code-border);
}
.relay-fill {
  position: absolute;
  inset: 0;
  height: 2px;
  margin-top: -0.5px;
  background: var(--site-code-signal);
  transform: scaleX(var(--progress, 0));
  transform-origin: left;
  transition: transform var(--motion-slow) var(--motion-ease-entrance);
}
.relay-tab {
  position: relative;
  display: flex;
  min-height: 2.75rem;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  padding: 1.125rem 0.25rem 0.25rem 0;
  text-align: left;
  font-size: 0.75rem;
  color: var(--site-code-muted);
}
@media (min-width: 640px) {
  .relay-tab { font-size: 0.875rem; }
}
.relay-tab[aria-selected="true"] { color: var(--site-code-fg); }
.relay-tab[aria-selected="true"] .font-semibold { text-decoration: underline; text-underline-offset: 4px; }
.relay-tab:focus-visible { outline: 2px solid var(--site-code-fg); outline-offset: 2px; border-radius: var(--ui-radius); }
.relay-node {
  position: absolute;
  left: 0;
  top: 0;
  width: 0.625rem;
  height: 0.625rem;
  border: 1.5px solid var(--site-code-muted);
  border-radius: 9999px;
  background: var(--site-code-bg);
}
.relay-tab[data-reached] .relay-node { border-color: var(--site-code-signal); background: var(--site-code-signal); }
/* A fixed frame: the server's five stages and the client's one take the same height, so nothing below moves. */
.relay-frame {
  height: 25rem;
  overflow: auto;
  margin-top: 1rem;
  border-top: 1px solid var(--site-code-border);
  padding: 1rem 1rem 1.25rem;
}
@media (min-width: 640px) {
  .relay-frame { padding: 1.25rem 1.5rem; }
}
@media (min-width: 1024px) {
  .relay-frame { height: 23rem; }
}
.relay-frame:focus-visible { outline: 2px solid var(--site-code-fg); outline-offset: -2px; }
.relay-who { color: var(--site-code-muted); }
.relay-step { color: var(--site-code-fg); font-weight: 700; }
.relay-pre {
  margin-top: 0.75rem;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--site-code-fg);
}
.relay-cmd { font-weight: 600; }
.relay-out { color: var(--site-code-muted); }
.relay-exit { color: var(--site-code-error); }
.relay-decision { color: var(--site-code-muted); }
.relay-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  border-top: 1px solid var(--site-code-border);
  padding: 0.625rem 1rem;
  font-size: 0.75rem;
  color: var(--site-code-muted);
}
@media (prefers-reduced-motion: reduce) {
  .relay-fill { transition: none; }
}
</style>
