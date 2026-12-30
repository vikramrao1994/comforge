<script setup lang="ts">
/**
 * The recorded engineering session (#162): four scenes of real transcript output, chosen and parsed
 * at build time by lib/session.ts from the demos CI re-records. Not a simulation: every line was
 * printed by the published CLI against a local synthetic GitHub. The scenes come from three runs,
 * and the page says so (the source line under the terminal names each scene's transcript).
 *
 * Playback is user-started only. While playing, the active scene prints line by line, then moves
 * on; it stops on pause, a scene chosen by hand, leaving the viewport, a hidden page and unmount,
 * and a finished run never restarts itself. With reduced motion, Play settles on the last scene
 * with every line shown. Without JavaScript every scene names its commands and links its transcript, inside the same
 * fixed-height frame, so hydrating never moves the page.
 */
import session from "../../.generated/data/session.json";

type Line = { kind: "note" | "cmd" | "out" | "exit"; text: string };
/**
 * The search's own highlight markers («term») shown as emphasis instead of as characters: a
 * presentation of the recorded line, whose text is otherwise unchanged.
 */
const parts = (text: string) =>
  text.split(/(«[^»]*»)/).map((t) => (t.startsWith("«") && t.endsWith("»") ? { hit: true, t: t.slice(1, -1) } : { hit: false, t }));
const scenes = session.scenes.map((s) => ({
  ...s,
  page: (session.pages as Record<string, string>)[s.demo] ?? "/docs/demos",
  lines: s.steps.flatMap((st): Line[] => [
    ...(st.note ? [{ kind: "note" as const, text: `# ${st.note}` }] : []),
    ...st.command.map((c, i) => ({ kind: "cmd" as const, text: `${i === 0 ? "$" : " "} ${c}` })),
    ...st.output.map((o) => ({ kind: "out" as const, text: o })),
    ...(st.exit !== 0 ? [{ kind: "exit" as const, text: `[exit ${st.exit}]` }] : []),
  ]),
}));

/**
 * Reading time, not motion tokens: how long a printed line stays before the next one while playing
 * (a command reads slower than its output), and the pause at the end of a scene.
 */
const PACE_MS = { note: 650, cmd: 900, out: 70, exit: 500, scene: 1800 } as const;

const active = ref(0);
/** Lines shown of the active scene; Infinity shows the whole scene. */
const shown = ref(Number.POSITIVE_INFINITY);
const playing = ref(false);
const mounted = ref(false);
const reduced = useReducedMotion();
const root = ref<HTMLElement | null>(null);
const frame = ref<HTMLElement | null>(null);
const { visible } = useSceneVisibility(root);
let timer: ReturnType<typeof setTimeout> | null = null;

const scene = computed(() => scenes[active.value] ?? scenes[0]);
const finished = computed(() => active.value === scenes.length - 1 && shown.value >= (scene.value?.lines.length ?? 0));
const mode = computed(() =>
  playing.value ? "Playing" : !started.value ? "Ready" : finished.value ? "Complete" : "Paused",
);
const started = ref(false);
const status = computed(() => `Scene ${active.value + 1} of ${scenes.length}: ${scene.value?.label}, ${scene.value?.outcome}`);

function clearTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}
function stop() {
  playing.value = false;
  clearTimer();
}
function tick() {
  const lines = scene.value?.lines ?? [];
  if (shown.value < lines.length) {
    const next = lines[shown.value];
    shown.value++;
    nextTick(() => frame.value?.scrollTo({ top: frame.value.scrollHeight }));
    timer = setTimeout(tick, next ? PACE_MS[next.kind] : PACE_MS.out);
    return;
  }
  if (active.value >= scenes.length - 1) {
    stop();
    return;
  }
  timer = setTimeout(() => {
    active.value++;
    shown.value = 0;
    frame.value?.scrollTo({ top: 0 });
    tick();
  }, PACE_MS.scene);
}
function play() {
  started.value = true;
  if (reduced.value) {
    // Reduced motion: no printing, the run settles on its last scene.
    active.value = scenes.length - 1;
    shown.value = Number.POSITIVE_INFINITY;
    return;
  }
  if (finished.value) {
    active.value = 0;
    shown.value = 0;
  } else if (shown.value >= (scene.value?.lines.length ?? 0)) {
    shown.value = 0;
  }
  playing.value = true;
  frame.value?.scrollTo({ top: 0 });
  tick();
}
function toggle() {
  if (playing.value) stop();
  else play();
}
function choose(i: number) {
  stop();
  active.value = i;
  shown.value = Number.POSITIVE_INFINITY;
  frame.value?.scrollTo({ top: 0 });
}
function onTabKey(e: KeyboardEvent, i: number) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const n = (i + d + scenes.length) % scenes.length;
  choose(n);
  (root.value?.querySelector(`#session-tab-${n}`) as HTMLElement | null)?.focus();
}
watch(visible, (v) => {
  if (!v) stop();
});
watch(reduced, (r) => {
  if (r && playing.value) {
    stop();
    shown.value = Number.POSITIVE_INFINITY;
  }
});
onMounted(() => {
  mounted.value = true;
});
onBeforeUnmount(clearTimer);

const tone: Record<string, string> = { denied: "session-denied", passed: "session-passed", neutral: "" };
const lineClass: Record<Line["kind"], string> = {
  note: "session-note",
  cmd: "session-cmd",
  out: "",
  exit: "session-exit",
};
/** What was run in a scene, without what it printed. */
const commands = (s: { lines: Line[] }) => s.lines.filter((l) => l.kind === "cmd").map((l) => l.text).join("\n");
</script>

<template>
  <div ref="root" class="session" data-testid="session-replay" :data-playing="playing" :data-scene="active">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" aria-label="Scenes of the recorded session" class="session-tabs grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 sm:grid-cols-4 lg:w-auto lg:flex-1">
        <button
          v-for="(s, i) in scenes"
          :id="`session-tab-${i}`"
          :key="s.id"
          type="button"
          role="tab"
          class="session-tab"
          :aria-selected="i === active"
          aria-controls="session-frame"
          :tabindex="i === active ? 0 : -1"
          :disabled="!mounted"
          :data-testid="`session-tab-${s.id}`"
          @click="choose(i)"
          @keydown="onTabKey($event, i)"
        >
          <span class="font-mono text-xs">0{{ i + 1 }}</span>
          <span class="font-semibold">{{ s.label }}</span>
          <span class="block text-xs" :class="tone[s.tone]">{{ s.outcome }}</span>
        </button>
      </div>
      <UButton
        :disabled="!mounted"
        size="lg"
        color="neutral"
        variant="outline"
        class="session-play min-h-11"
        :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
        data-testid="session-play"
        @click="toggle"
      >
        {{ playing ? "Pause" : finished && started ? "Replay" : "Play the session" }}
      </UButton>
    </div>

    <div class="session-window mt-4">
      <p class="session-bar">
        <span class="font-mono">{{ mounted ? scene?.demo : "recorded session" }}</span>
        <span aria-hidden="true">·</span>
        <span>{{ mode }}</span>
      </p>
      <div id="session-frame" ref="frame" class="session-frame" role="tabpanel" :aria-labelledby="`session-tab-${active}`" tabindex="0" data-testid="session-frame">
        <template v-if="mounted && scene">
          <!-- One <pre> per scene: copied and read by assistive technology as the transcript has it. -->
          <pre class="session-pre"><template v-for="(l, i) in scene.lines" :key="i"><span v-if="i < shown" :class="lineClass[l.kind]"><template v-for="(p, k) in parts(l.text)" :key="k"><mark v-if="p.hit" class="session-hit">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
</span></template></pre>
        </template>
        <template v-else>
          <section v-for="(s, i) in scenes" :key="s.id" :aria-label="`Scene ${i + 1}: ${s.label}`" class="mb-6">
            <p class="session-note font-mono text-xs">0{{ i + 1 }} {{ s.label }} — {{ s.outcome }}</p>
            <!-- Before it is live, and without JavaScript: what was run in each scene, with the page that has
                 all it printed. Four scenes in full were a twelfth of the homepage document (#239). -->
            <pre class="session-pre">{{ commands(s) }}</pre>
            <p class="session-source text-sm"><NuxtLink :to="s.page" no-prefetch class="underline underline-offset-2">What it printed</NuxtLink></p>
          </section>
        </template>
      </div>
    </div>
    <p class="sr-only" aria-live="polite" data-testid="session-status">{{ mounted ? status : "" }}</p>
    <p class="mt-3 text-sm session-source">
      Recorded output, not a simulation, from three runs (scenes 2 and 3 are one).
      <template v-if="mounted && scene"><NuxtLink :to="scene.page" class="underline underline-offset-2">This scene's full transcript</NuxtLink>.</template>
      <template v-else><NuxtLink to="/docs/demos" class="underline underline-offset-2">The transcripts</NuxtLink>.</template>
    </p>
  </div>
</template>

<style scoped>
.session-tab {
  display: flex;
  min-height: 2.75rem;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  border: 1px solid var(--site-code-border);
  border-radius: var(--ui-radius);
  padding: 0.625rem 0.875rem;
  text-align: left;
  color: var(--site-code-muted);
  transition: border-color var(--motion-fast) var(--motion-ease-standard), color var(--motion-fast) var(--motion-ease-standard);
}
.session-tab[aria-selected="true"] {
  border-color: var(--site-code-fg);
  color: var(--site-code-fg);
}
.session-tab:focus-visible {
  outline: 2px solid var(--site-code-fg);
  outline-offset: 2px;
}
.session-denied { color: var(--site-code-error); }
.session-passed { color: var(--site-code-success); }
.session-window {
  border: 1px solid var(--site-code-border);
  border-radius: calc(var(--ui-radius) * 2);
  background: var(--site-code-bg);
  overflow: hidden;
}
.session-bar {
  display: flex;
  gap: 0.5rem;
  border-bottom: 1px solid var(--site-code-border);
  padding: 0.625rem 1rem;
  font-size: 0.75rem;
  color: var(--site-code-muted);
}
/* A fixed frame: the server's four scenes and the client's one take the same height, so nothing below moves. */
.session-frame {
  height: 24rem;
  overflow: auto;
  padding: 1rem 1.25rem;
  scroll-behavior: auto;
}
@media (min-width: 1024px) {
  .session-frame { height: 26rem; }
}
.session-frame:focus-visible {
  outline: 2px solid var(--site-code-fg);
  outline-offset: -2px;
}
.session-pre {
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--site-code-fg);
}
.session-note { color: var(--site-code-muted); }
.session-hit { background: transparent; color: var(--site-code-fg); font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
.session-cmd { color: var(--site-code-fg); font-weight: 600; }
.session-exit { color: var(--site-code-error); }
.session-source { color: var(--site-code-muted); }
</style>
