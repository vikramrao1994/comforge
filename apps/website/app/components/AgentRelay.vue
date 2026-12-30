<script setup lang="ts">
/**
 * The cross-agent handoff (#165, revision 1): one recorded run, told as a picture first. A planning
 * client (MCP), a coding agent (CLI) and a review client (MCP) sit around the repository's
 * records; in each of the five stages one tangible packet (the specification, its digest, the
 * verified commit, the pull request, the review) travels the path that stage actually used, and the
 * repository's records fill in as they are created. The clients never touch each other: every
 * path ends at the repository. Who acted, how, under which principal, the value the stage is
 * bound to and the permission decision are read under the picture; the recorded commands and
 * output, the refused write and the fixture's limits are behind "Recorded evidence", a native
 * disclosure that works without JavaScript: it holds the refusal, the fixture's limits and the
 * transcript's link, and, once hydrated, every stage's commands and output. Facts come from
 * lib/connected.ts, which checks every join at build time; nothing is typed here.
 *
 * Playback is user-started only: Play moves through the stages at a reading pace; it stops on
 * pause, a stage chosen by hand, leaving the viewport, a hidden page and unmount, and a finished
 * run never restarts itself. With reduced motion, Play settles on the last stage and no packet
 * travels. The server HTML is the first stage, complete, so hydrating moves nothing. Motion, one
 * named state change ("handoff"): the packet travels its path once when a stage is chosen and the
 * rail fills to it (`--motion-slow`).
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
const sw = connected.switched;
const short = (sha: string) => sha.slice(0, 7);
/** How each recorded line reads: a command in weight, output muted, a failure in the denial colour. */
const lineClass: Record<Line["kind"], string> = {
  cmd: "font-semibold",
  out: "text-(--site-code-muted)",
  exit: "text-(--site-code-error)",
};
const pre = "mt-2 whitespace-pre-wrap font-mono text-[0.8125rem] leading-relaxed text-(--site-code-fg) [overflow-wrap:anywhere]";
/**
 * Where each stage's packet travels: the link it uses (a: planning client and repository, b:
 * coding agent and repository, c: review client and repository), its direction (towards the
 * repository, away from it, or held where it was made) and what the packet is, in a word.
 */
const ROUTE = {
  plan: { link: "a", dir: "in", packet: "specification", at: ["planner", "repo"] },
  build: { link: "b", dir: "out", packet: "digest", at: ["repo", "coder"] },
  verify: { link: "b", dir: "hold", packet: "commit", at: ["coder"] },
  deliver: { link: "b", dir: "in", packet: "pull request", at: ["coder", "repo"] },
  review: { link: "c", dir: "in", packet: "review", at: ["reviewer", "repo"] },
} as const;
/** The repository's records, in the order the run creates them; each is a stage's packet. */
const RECORDS = (["plan", "verify", "deliver", "review"] as const).map((id) => {
  const i = stages.findIndex((s) => s.id === id);
  return { id, i, ...(stages[i]?.packet ?? { label: "", value: "" }) };
});
const seat = (id: "planner" | "reviewer") => principals[id];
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
const route = computed(() => ROUTE[(stage.value?.id ?? "plan") as keyof typeof ROUTE]);
const on = (station: string) => ((route.value.at as readonly string[]).includes(station) ? "" : undefined);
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
    <!-- The stage: three clients around the repository's records; one packet on one path. -->
    <div class="handoff" :data-link="route.link" :data-dir="route.dir" data-testid="relay-stage">
      <div class="station [grid-area:planner]" :data-on="on('planner')">
        <p class="station-role">Planning client</p>
        <p class="station-how">MCP · principal {{ seat("planner")?.id }}</p>
      </div>
      <div class="link [grid-area:a]" data-link-id="a" :data-live="route.link === 'a' ? '' : undefined" aria-hidden="true">
        <span v-if="route.link === 'a'" :key="stage?.id" class="parcel">{{ route.packet }}</span>
      </div>
      <div class="station station-repo [grid-area:repo]" :data-on="on('repo')">
        <p class="flex items-center gap-2.5">
          <span class="grid size-9 flex-none place-items-center rounded-lg bg-(--ui-primary) font-mono text-sm font-bold text-(--ui-bg)" aria-hidden="true">&gt;_</span>
          <span class="station-role">Your repository on GitHub</span>
        </p>
        <ul class="mt-3 grid gap-1.5" aria-label="Records the run created">
          <li v-for="r in RECORDS" :key="r.id" class="packet" :data-bound="r.i <= active ? '' : undefined" :data-pending="r.i <= active ? undefined : ''">
            {{ r.label }} <b>{{ r.value }}</b>
          </li>
        </ul>
      </div>
      <div class="link [grid-area:b]" data-link-id="b" :data-live="route.link === 'b' ? '' : undefined" aria-hidden="true">
        <span v-if="route.link === 'b'" :key="stage?.id" class="parcel">{{ route.packet }}</span>
      </div>
      <div class="station [grid-area:coder]" :data-on="on('coder')">
        <p class="station-role">Coding agent</p>
        <p class="station-how">CLI · its own checkout · your checks</p>
      </div>
      <div class="link [grid-area:c]" data-link-id="c" :data-live="route.link === 'c' ? '' : undefined" aria-hidden="true">
        <span v-if="route.link === 'c'" :key="stage?.id" class="parcel">{{ route.packet }}</span>
      </div>
      <div class="station [grid-area:reviewer]" :data-on="on('reviewer')">
        <p class="station-role">Review client</p>
        <p class="station-how">MCP · principal {{ seat("reviewer")?.id }}</p>
      </div>
    </div>

    <!-- Step, play, and what the chosen stage did. -->
    <div class="mt-8 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div role="tablist" aria-label="Stages of the recorded run" class="relative grid min-w-0 basis-full grid-cols-5 gap-1 sm:basis-0 sm:flex-1">
        <span class="absolute left-[0.3125rem] right-[calc(20%-0.3125rem)] top-[0.3125rem] h-px bg-(--site-connector)" aria-hidden="true">
          <span
            class="absolute inset-x-0 -top-px h-0.5 origin-left bg-(--site-signal) transition-transform duration-(--motion-slow) ease-(--motion-ease-entrance) motion-reduce:transition-none"
            :style="{ transform: `scaleX(${active / last})` }"
          />
        </span>
        <button
          v-for="(s, i) in stages"
          :id="`relay-tab-${i}`"
          :key="s.id"
          type="button"
          role="tab"
          class="group relative flex min-h-11 min-w-0 flex-col items-start pb-1 pr-1 pt-[1.125rem] text-left text-xs text-muted aria-selected:text-highlighted focus-visible:rounded-(--ui-radius) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-primary) sm:text-sm"
          :aria-selected="i === active"
          :data-reached="i <= active ? '' : undefined"
          aria-controls="relay-frame"
          :tabindex="i === active ? 0 : -1"
          :disabled="!mounted"
          :data-testid="`relay-tab-${s.id}`"
          @click="choose(i)"
          @keydown="onKey($event, i)"
        >
          <!-- A stage reached: the node filled with the signal; the chosen one is also underlined. -->
          <span class="absolute left-0 top-0 size-2.5 rounded-full border-[1.5px] border-(--site-connector) bg-default group-data-[reached]:border-(--site-signal) group-data-[reached]:bg-(--site-signal)" aria-hidden="true" />
          <span class="font-semibold underline-offset-4 group-aria-selected:underline">{{ s.label }}</span>
        </button>
      </div>
      <UButton
        :disabled="!mounted"
        size="lg"
        color="neutral"
        variant="outline"
        class="min-h-11"
        :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
        data-testid="relay-play"
        @click="toggle"
      >
        {{ playing ? "Pause" : active === last && started ? "Replay" : "Play the handoff" }}
      </UButton>
    </div>

    <div id="relay-frame" role="tabpanel" :aria-labelledby="`relay-tab-${active}`" class="mt-5 min-h-[7.5rem] max-w-[80ch]" data-testid="relay-frame">
      <p class="font-mono text-xs text-muted"><span class="font-bold text-highlighted">0{{ stage?.n }}</span> {{ stage?.actor }} · {{ stage?.transport }} · {{ stage?.who }}</p>
      <p class="mt-1 text-lg font-semibold text-highlighted">{{ stage?.action[0]?.toUpperCase() }}{{ stage?.action.slice(1) }}</p>
      <p class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span class="packet" data-bound data-testid="relay-packet">{{ stage?.packet.label }} <b>{{ stage?.packet.value }}</b></span>
        <span class="text-muted" data-testid="relay-decision">{{ stage?.decision }}</span>
      </p>
      <p v-if="stage?.id === 'review'" class="mt-2 text-sm text-muted" data-testid="relay-refused">
        Refused on the same host: <span class="font-mono">{{ refused.line }}</span>
      </p>
    </div>
    <p class="sr-only" aria-live="polite" data-testid="relay-status">{{ touched ? status : "" }}</p>

    <!-- The recorded commands and output of every stage, and the fixture's limits: one disclosure. -->
    <details class="mt-4 border-t border-default pt-2" data-testid="relay-evidence">
      <summary class="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-highlighted">
        Recorded evidence <span class="font-normal text-muted">{{ mode }}</span>
      </summary>
      <div class="code-surface mt-2 rounded-[calc(var(--ui-radius)*2)] p-4 sm:p-6">
        <!-- Every stage's actor, commands, output, packet and decision, added once hydrated.
             Without JavaScript the picture above, the repository's records and the transcript
             page carry the run, so the server's document stays small
             (docs/reports/homepage-006.md#measurements-after-the-revisions). -->
        <template v-if="mounted">
          <section v-for="s in stages" :key="s.id" :aria-label="`Stage ${s.n}: ${s.label}`" class="mb-5">
            <p class="font-mono text-xs text-(--site-code-muted)">0{{ s.n }} {{ s.label }} — {{ s.actor }} · {{ s.transport }} · {{ s.who }}</p>
            <pre :class="pre"><span v-for="(l, j) in s.lines" :key="j" :class="lineClass[l.kind]">{{ l.text }}
</span></pre>
            <p class="mt-1 text-sm">{{ s.packet.label }} <b class="font-mono font-semibold">{{ s.packet.value }}</b>. {{ s.decision }}</p>
          </section>
        </template>
        <p class="text-sm">Refused on the same host: <span class="font-mono">{{ refused.line }}</span></p>
        <p class="mt-4 border-t border-(--site-code-border) pt-3 text-xs text-(--site-code-muted)">
          Recorded by CI with the published CLI {{ cli }} and MCP server {{ mcp }} on a synthetic GitHub. The clients are the MCP SDK, not hosted models.
          <NuxtLink :to="connected.page" class="underline underline-offset-2">The transcript</NuxtLink>, every command and its output.
        </p>
      </div>
    </details>

    <div class="mt-8 grid gap-x-10 gap-y-4 md:grid-cols-3">
      <div>
        <h3 class="text-lg font-semibold text-highlighted">Switched mid-task</h3>
        <p class="mt-1 text-sm text-muted" data-testid="switched">
          {{ sw.agents[0] }} started; {{ sw.agents[1] }} continued from “{{ sw.prompt }}” alone; {{ sw.agents[2] }} reviewed and opened #{{ sw.pullRequest }}.
          <template v-if="sw.synthetic">Synthetic GitHub.{{ " " }}</template>
          <template v-if="sw.contaminated">{{ sw.agents[1] }} also read a stray local draft.</template>
        </p>
      </div>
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
          <template v-if="!rc.reviewRecorded">No connected review was recorded.</template>
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The stage's layout. Narrow: the planning client above the repository, the coding agent and the
   review client side by side below it, each on its own path. Wide: the planning client on the
   left, the repository in the middle, the other two on the right, one above the other. Every path
   ends at the repository; none joins two clients. */
.handoff {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-areas: "planner planner" "a a" "repo repo" "b c" "coder reviewer";
  column-gap: 0.75rem;
}
@media (min-width: 1024px) {
  .handoff {
    grid-template-columns: minmax(0, 1fr) minmax(7rem, 0.7fr) minmax(0, 1.25fr) minmax(7rem, 0.7fr) minmax(0, 1fr);
    grid-template-areas: "planner a repo b coder" "planner a repo c reviewer";
    align-items: center;
    row-gap: 3rem;
    column-gap: 0;
  }
}
.station {
  border-top: 2px solid var(--site-connector);
  padding: 1rem 0 0.5rem;
  transition: border-color var(--motion-base) var(--motion-ease-standard);
}
/* A station taking part in the chosen stage: the signal on its edge, and its role in full weight. */
.station[data-on] { border-top-color: var(--site-signal); }
.station-role { overflow-wrap: anywhere; font-size: 1.375rem; line-height: 1.2; font-weight: 650; letter-spacing: -0.01em; color: var(--ui-text-toned); }
.station[data-on] .station-role { color: var(--ui-text-highlighted); }
.station-how { margin-top: 0.125rem; font-family: var(--font-mono); font-size: 0.75rem; color: var(--ui-text-toned); }
.station-repo {
  border: 1px solid var(--site-connector);
  border-top-width: 2px;
  border-radius: calc(var(--ui-radius) * 2);
  background: var(--ui-bg);
  padding: 1.25rem 1.375rem 1.375rem;
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--site-signal) 8%, transparent);
}
.station-repo .packet { display: flex; font-size: 0.8125rem; padding-block: 0.45rem; }
/* A record not yet created in the run: a dashed outline and lighter weight, at full contrast. */
.packet[data-pending] { border-style: dashed; }
.packet[data-pending] b { font-weight: 400; color: var(--ui-text-muted); }

/* A path: a hairline between a client and the repository, and on the chosen stage's path the
   packet, resting at the end it was delivered to. Vertical when narrow, horizontal when wide.
   Link a joins the repository from before it (above, or the left); b and c from after it. */
.link {
  position: relative;
  display: flex;
  height: 4.5rem;
  flex-direction: column;
  align-items: center;
  container-type: size;
}
.link::before {
  content: "";
  position: absolute;
  inset: 0 auto 0 50%;
  border: 0 dashed var(--site-connector);
  border-left-width: 1px;
}
.link[data-live]::before { border-style: solid; border-color: var(--site-signal); border-left-width: 2px; }
/* The packet rests at the far end when it travels away from the link's start. */
.handoff[data-dir="in"] .link[data-link-id="a"],
.handoff[data-dir="out"] .link[data-link-id="b"],
.handoff[data-dir="hold"] .link { justify-content: flex-end; }
.parcel {
  position: relative;
  z-index: 1;
  border: 1px solid var(--site-signal);
  border-radius: var(--ui-radius);
  background: var(--ui-bg);
  padding: 0.25rem 0.625rem;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
  color: var(--ui-text-highlighted);
  box-shadow: 3px 3px 0 color-mix(in srgb, var(--site-signal) 35%, transparent);
  /* The handoff: from the other end of its path (--from: -1 from the start, 1 from the far end). */
  --from: -1;
  --travel-y: calc(var(--from) * (100cqh - 100%));
  animation: handoff var(--motion-slow) var(--motion-ease-entrance) 1 both;
}
.handoff[data-dir="in"] .link:not([data-link-id="a"]) .parcel { --from: 1; }
.handoff[data-dir="hold"] .parcel { animation: none; }
@keyframes handoff { from { transform: translate(var(--travel-x, 0), var(--travel-y, 0)); } }
@media (min-width: 1024px) {
  .link { height: 2.25rem; flex-direction: row; }
  .link::before { inset: 50% 0 auto 0; border-left-width: 0; border-top-width: 1px; }
  .link[data-live]::before { border-left-width: 0; border-top-width: 2px; }
  .parcel { --travel-x: calc(var(--from) * (100cqw - 100%)); --travel-y: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .parcel { animation: none !important; }
}
</style>
