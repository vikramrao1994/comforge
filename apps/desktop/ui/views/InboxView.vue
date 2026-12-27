<script setup lang="ts">
/**
 * The inbox: what needs the person, one row per job, most urgent first, the action on the row.
 * The dispatcher's state and counts are in the status strip, once; this screen does not repeat
 * them. Above the list, the one next step: the first of what waits, else the person's own unfinished
 * work; "one at a time" shows the same list item by item. An empty list says "nothing needs you" only when the queue was read; otherwise it says it
 * does not know.
 */
import { arrivals, leaveAtOnce } from "../motion.ts";
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from "vue";
import { type ActorPresentation, jobActor, restingActor, summarize } from "../actors.ts";
import { identity } from "../agents.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import ActorSummary from "../components/ActorSummary.vue";
import { openDraft } from "../auditSession.ts";
import EmptyState from "../components/EmptyState.vue";
import NextStep from "../components/NextStep.vue";
import { CATEGORY_LABELS, inboxGroups, overviewStep, PHASE_LABELS, PHASES, type RepositoryCard, repositoryCards, without } from "../overview.ts";
import { jobStatus, type Phase, phaseOf } from "../presentation.ts";
import JobRow from "../components/JobRow.vue";
import StageTicks from "../components/StageTicks.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { emptyInbox, freshness, isFinished } from "../presentation.ts";
import { isActive, runtimeLabel } from "../model.ts";
import { isDirty, loadDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";

// Read when it is first opened: it is no part of the first screen.
const InboxFocus = defineAsyncComponent(() => import("../components/InboxFocus.vue"));
const store = useDispatcher();
const bridge = useBridge();
const workspace = useWorkspace();
const fresh = computed(() => freshness(store));
const empty = computed(() => emptyInbox(fresh.value, store.configured));
const inProgress = computed(() =>
  [...store.jobs]
    .filter((j) => (isActive(j) || j.state === "ready") && !store.inbox.some((a) => a.job.jobId === j.jobId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
);
const recent = computed(() =>
  [...store.jobs]
    .filter(isFinished)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5),
);
const state = computed(() => store.runtime?.state ?? "unknown");
// Issue #208: each repository at a glance, and what needs you grouped by kind, three rows each.
const cards = computed(() => repositoryCards(store.jobs, store.config?.config ?? null, { stale: store.stale }));
const showCards = computed(() => cards.value.length > 0 && store.jobs.length > 0);
const GROUP = 3;
const expanded = ref<Record<string, boolean>>({});
/** Only what did not need the person before comes in; what "Show all" adds is there at once. */
const { fresh: arrived, settle } = arrivals(() => (store.status ? store.inbox.map((i) => i.job.jobId) : null));
watch(expanded, settle, { flush: "sync", deep: true });
const groups = computed(() => inboxGroups(rest.value, Number.POSITIVE_INFINITY).map((g) => ({ ...g, shown: expanded.value[g.category] ? g.items : g.items.slice(0, GROUP) })));
const presenceText = (c: RepositoryCard) => {
  if (c.stale) return "Out of date: no one shown as working";
  // Who is at work, as the tiles beside it draw it (#227, R1): a recorded runner by its name,
  // validation and the dispatcher as what they are.
  const at = (faces.value.get(c.repository) ?? []).filter((a) => ["preparing", "active", "verifying", "delivering"].includes(a.state));
  if (at.length) return `${[...new Set(at.map((a) => (a.kind === "agent" ? (a.clientSource === "recorded" ? identity(a.actualClient).name : "an agent") : a.kind === "local-engine" ? "validation" : "the dispatcher")))].join(", ")} at work`;
  if (c.counts.active) return `${c.counts.active} in progress · no one recorded at work`;
  return c.configuredAgent ? `${identity(c.configuredAgent).name} configured · idle` : "No agent configured";
};
const PROGRESS = 5;
// Who acts (#227): every job's actor from its own record, the configured runner only named as configured.
const actorOf = (j: (typeof store.jobs)[number]): ActorPresentation => {
  const config = store.config?.config;
  const entry = Object.values(config?.repositories ?? {}).find((r) => r.repository === j.repository);
  return jobActor(j, [], { configured: entry?.agent ?? (config?.agents?.default as string | undefined) ?? null, stale: store.stale });
};
/** All jobs by the queue's own phase, with who is in each: shown across repositories, where one row cannot say it. */
const summary = computed(() =>
  summarize(store.jobs.map((j) => ({ group: phaseOf(j, store.jobs), actor: actorOf(j) })), PHASES).map((g) => ({ ...g, label: PHASE_LABELS[g.group] })),
);
/** The faces of a repository's row: who is recorded at work there now, one of each; else who it waits for; else at rest. */
const facesFor = (c: RepositoryCard): ActorPresentation[] => {
  if (c.stale) return [restingActor(`repository:${c.repository}`, "Out of date")];
  const working = store.jobs.filter((j) => j.repository === c.repository && isActive(j)).map(actorOf);
  // One of each kind, in one order on every row: agents, then validation, then the dispatcher.
  const ORDER = ["agent", "local-engine", "dispatcher", "human", "guide", "unknown"];
  const one = [...new Map(working.map((a) => [`${a.kind}:${a.role}:${a.clientSource === "recorded" ? a.actualClient : ""}`, a])).values()].sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind)).slice(0, 3);
  if (one.length) return one;
  return [c.current && c.counts["needs-you"] ? actorOf(c.current.job) : restingActor(`repository:${c.repository}`)];
};
/** Worked out once for the cards, not at every drawing of a row. */
const faces = computed(() => new Map(cards.value.map((c) => [c.repository, facesFor(c)])));
function allIn(phase: string) {
  store.jobFilter = { scope: "all", query: "", phase: phase as Phase };
  store.go({ name: "jobs" });
}

// ── The next step, and one at a time (issue #223, R1) ──────────────────────────────────────────
/** Unfinished work, read when the screen opens: nothing here changes it. */
const drafts = (() => {
  const spec = loadDraft();
  const beside = openDraft();
  return [
    ...(spec && isDirty(spec) ? [{ id: "spec", label: `Continue your draft${spec.title ? ` “${spec.title}”` : ""}`, detail: "Not published. It is as you left it, on this computer.", route: { name: "new" as const, query: "written" } }] : []),
    ...(beside ? [{ id: "beside", label: `Continue your draft “${beside.title}”`, detail: "Not published. It is kept until you close Studio.", route: { name: "health" as const, ...(beside.repositoryKey ? { repositoryKey: beside.repositoryKey } : { handle: beside.handle }) } }] : []),
  ];
})();
const last = computed(() => {
  const key = workspace.last;
  const entry = key ? store.config?.config?.repositories?.[key] : null;
  if (key && entry) return { name: entry.repository, route: { name: "repository" as const, repositoryKey: key } };
  const folder = workspace.unrouted[0];
  return folder ? { name: localName(folder), route: { name: "repository" as const, handle: folder.handle } } : null;
});
const newest = computed(() =>
  fresh.value === "loading" && store.configured
    ? null
    : overviewStep({ inbox: store.inbox, configured: store.configured, stale: store.stale, runtime: state.value, drafts, jobs: store.jobs.length > 0, last: last.value }),
);
/** The queue was read and drawn: what comes now is new. What the first read brings is only there. */
const drawn = ref(false);
watch(
  fresh,
  async (now) => {
    if (now === "loading") return;
    await nextTick();
    drawn.value = true;
  },
  { immediate: true },
);
/** Held while the person is at it: a refresh never puts another action under their finger, or takes theirs. */
const held = shallowRef<typeof newest.value>(null);
const step = computed(() => held.value ?? newest.value);
const stepJob = computed(() => (step.value?.block.role === "attention" ? step.value.block.source?.recordId : null));
const rest = computed(() => without(store.inbox, stepJob.value));
const moved = computed(() => {
  const [was, now] = [held.value?.block, newest.value?.block];
  if (!was || (was.id === now?.id && was.label === now.label) || (was.source?.recordId && was.source.recordId === now?.source?.recordId)) return null;
  if (was.role !== "attention") return now?.role === "attention" ? "Something needs you. It is in the list below." : null;
  return store.inbox.some((i) => i.job.jobId === stepJob.value) ? "Something more urgent arrived. It is in the list below." : "This one does not need you any more.";
});
function hold() {
  held.value ??= newest.value;
}
function release(event: Event) {
  const at = event.currentTarget as HTMLElement;
  const next = (event as FocusEvent).relatedTarget as Node | null;
  // Still there: the pointer left and the focus did not, the reverse, or only the window lost it.
  if (at.contains(document.activeElement) || (event.type === "focusout" && (at.contains(next) || at.matches(":hover")))) return;
  held.value = null;
}
const stepActor = computed(() => {
  const j = stepJob.value ? store.job(stepJob.value) : null;
  return j ? actorOf(j) : null;
});
const starting = computed(() => step.value?.block.primaryAction?.commandId === "start");
const block = computed(() => {
  const b = moved.value && step.value ? { ...step.value.block, staleReason: moved.value } : step.value?.block;
  if (!b?.primaryAction || !starting.value) return b;
  return { ...b, primaryAction: { ...b.primaryAction, pending: store.busy === "start", availability: store.busy !== null && store.busy !== "start" ? ("unavailable" as const) : ("available" as const) } };
});
async function listen() {
  await store.run("start", () => bridge.runtimeStart());
  // It was done: what is next now is not held back.
  held.value = null;
  await nextTick();
  // The button went with the state it was for.
  if (document.activeElement === document.body) document.querySelector<HTMLElement>("#main h1")?.focus();
}
function act(id: string) {
  const to = step.value?.go[id];
  // The job the step names, not whichever is first by now.
  const first = store.job(step.value?.block.source?.recordId ?? "");
  if (to === "start") void listen();
  else if (to === "focus") store.focusJob = first?.jobId ?? null;
  else if (to === "pull" && first) void bridge.openLink("pull", first.repository, first.pullRequest as number).catch(store.fail);
  else if (to && typeof to === "object") store.go(to);
}
// From the palette, as often as it is asked: the first one, unless the person is already at one.
watch(
  () => store.route,
  (route) => {
    if (route.name === "inbox" && route.query === "focus" && !store.focusJob) store.focusJob = store.inbox[0]?.job.jobId ?? null;
  },
  { immediate: true },
);
/** Back from one at a time: the row is there, also in a group that shows only its first ones. */
async function back(jobId: string | null) {
  const group = groups.value.find((g) => g.items.some((i) => i.job.jobId === jobId));
  if (group && !group.shown.some((i) => i.job.jobId === jobId)) expanded.value[group.category] = true;
  await nextTick();
  await nextTick();
  const row = jobId ? document.querySelector<HTMLElement>(`[data-job="${CSS.escape(jobId)}"] [data-open]`) : null;
  (row ?? document.querySelector<HTMLElement>("#main h1"))?.focus();
}
function filtered(repository: string, phase: Phase) {
  store.jobFilter = { scope: "all", query: "", repository, phase };
  store.go({ name: "jobs" });
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Overview</h1>
    </div>
    <div v-if="!store.focusJob" class="bar">
      <UButton v-if="state === 'listening'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause listening</UButton>
      <UButton v-else-if="state === 'paused'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume listening</UButton>
      <UButton v-else-if="(state === 'stopped' || state === 'crashed') && !starting" color="neutral" variant="outline" :disabled="store.busy !== null" @click="listen">Start listening</UButton>
    </div>
  </div>

  <p class="sr-only" role="status">{{ store.focusJob ? "" : moved }}</p>
  <InboxFocus v-if="store.focusJob" @leave="back" />
  <template v-else>
  <Transition name="panel" :css="drawn" @leave="leaveAtOnce">
    <NextStep v-if="block" :key="stepJob ?? block.label" :block="block" :actor="stepActor" :data-job="stepJob" @focusin="hold" @pointerenter="hold" @focusout="release" @pointerleave="release" :count="block.role === 'attention' && !moved && store.inbox.length > 1 ? `the first of ${store.inbox.length}` : undefined" class="mb-5" @act="act" />
  </Transition>
  <p v-if="state === 'crashed' && !starting && store.jobs.length" class="muted">The dispatcher {{ runtimeLabel(store.runtime).text.toLowerCase() }}. It is not restarted automatically: check the jobs below, then start it again.</p>
  <p v-else-if="state === 'external'" class="muted">A dispatcher started elsewhere (for example from a terminal) is running. This app observes it and can pause it; it does not stop or replace it.</p>

  <section v-if="showCards" aria-labelledby="at-a-glance">
    <h2 id="at-a-glance" class="sr-only">Repositories at a glance</h2>
    <!-- Not from a read that failed: counts of what "is working" would be of the past. The rows say so. -->
    <ActorSummary v-if="cards.length > 1 && !store.stale" :groups="summary" @open="allIn" />
    <!-- One row per repository: who is recorded at work (never the configured runner), on what,
         and how many jobs stand where. A count opens Executions on exactly those jobs. -->
    <ul class="rows repo-rows">
      <li v-for="c in cards" :key="c.repository" class="repo-row" :data-stale="c.stale || undefined">
        <span class="repo-faces">
          <ActorAvatar v-for="a in faces.get(c.repository) ?? []" :key="a.stableId" :actor="a" :size="32" still :label="`${a.who}: ${a.activityLabel}`" />
        </span>
        <div class="repo-who">
          <UButton v-if="c.key" variant="link" color="neutral" class="px-0 repo-name" @click="store.go({ name: 'repository', repositoryKey: c.key ?? undefined })">{{ c.repository }}</UButton>
          <span v-else class="repo-name">{{ c.repository }} <small class="muted">not configured</small></span>
          <small class="muted" :title="c.configuredAgent ? `Configured runner: ${identity(c.configuredAgent).name}. A configuration, not a record of activity.` : undefined">{{ presenceText(c) }}</small>
        </div>
        <div class="repo-now">
          <template v-if="c.current">
            <span class="repo-place"><UButton variant="link" color="neutral" class="px-0 repo-task" :aria-label="`Open #${c.current.job.issue} ${c.current.job.ticket ?? ''}`" @click="store.go({ name: 'job', jobId: c.current.job.jobId })">#{{ c.current.job.issue }} {{ c.current.job.ticket }}</UButton><StageTicks :job="c.current.job" :stale="c.stale" part="marks" /></span>
            <small class="muted">{{ jobStatus(c.current.job).label.text }}<template v-if="c.current.job.attempts"> · attempt {{ c.current.job.attempts }}</template><StageTicks :job="c.current.job" :stale="c.stale" part="next" /></small>
          </template>
          <small v-else class="muted">Nothing running or waiting for you</small>
        </div>
        <div class="repo-counts">
          <template v-for="p in PHASES" :key="p">
            <UButton v-if="c.counts[p]" size="xs" color="neutral" variant="ghost" class="count-chip" :data-phase="p" :aria-label="`${c.counts[p]} ${PHASE_LABELS[p].toLowerCase()} in ${c.repository}${store.stale ? ', as last read' : ''}: show them`" @click="filtered(c.repository, p)"><b>{{ c.counts[p] }}</b> {{ PHASE_LABELS[p] }}</UButton>
          </template>
        </div>
      </li>
    </ul>
  </section>

  <section v-if="!stepJob || rest.length" aria-labelledby="needs-you">
    <div class="section-head">
      <h2 id="needs-you">{{ stepJob ? "Also waiting" : "Needs you" }}</h2>
      <small v-if="rest.length" class="eyebrow">{{ rest.length }} job{{ rest.length === 1 ? "" : "s" }}</small>
    </div>
    <SkeletonRows v-if="fresh === 'loading' && store.configured" :rows="2" label="Reading the queue…" />
    <div v-else-if="store.inbox.length === 0" class="rows">
      <EmptyState :title="empty.title" :body="empty.body" :icon="fresh === 'stale' ? 'i-lucide-triangle-alert' : 'i-lucide-inbox'">
        <UButton v-if="!store.configured" :color="block ? 'neutral' : 'primary'" :variant="block ? 'outline' : 'solid'" @click="store.go({ name: 'setup' })" icon="i-lucide-folder-open">{{ block ? "Open another repository" : "Open a repository" }}</UButton>
        <UButton v-else-if="last && fresh !== 'stale'" color="neutral" variant="outline" icon="i-lucide-folder-git-2" @click="store.go(last.route)">Open {{ last.name }}</UButton>
      </EmptyState>
    </div>
    <template v-else>
      <div v-for="g in groups" :key="g.category" class="inbox-group">
        <h3 class="inbox-group-head">{{ CATEGORY_LABELS[g.category] }} <span class="tab-count">{{ g.total }}</span></h3>
        <TransitionGroup tag="div" name="list" class="rows" @leave="leaveAtOnce">
          <JobRow v-for="item in g.shown" :key="item.job.jobId" :job="item.job" :category="item.category" :selected="store.returnTo === item.job.jobId" :arrived="arrived.has(item.job.jobId)" />
        </TransitionGroup>
        <UButton v-if="g.total > GROUP" variant="link" color="neutral" size="sm" class="px-0" @click="expanded[g.category] = !expanded[g.category]">{{ expanded[g.category] ? "Show fewer" : `Show all ${g.total}` }}</UButton>
      </div>
    </template>
  </section>

  <section v-if="inProgress.length" aria-labelledby="in-progress">
    <div class="section-head">
      <h2 id="in-progress">{{ store.stale ? "In progress, as last read" : "In progress" }}</h2>
      <UButton variant="link" color="neutral" class="px-0" @click="store.jobFilter = { scope: 'open', query: '' }; store.go({ name: 'jobs' })">{{ inProgress.length > PROGRESS ? `All ${inProgress.length} in progress` : "All jobs" }}</UButton>
    </div>
    <TransitionGroup tag="div" name="list" class="rows" @leave="leaveAtOnce">
      <JobRow v-for="job in inProgress.slice(0, PROGRESS)" :key="job.jobId" :job="job" :selected="store.returnTo === job.jobId" />
    </TransitionGroup>
  </section>

  <section v-if="recent.length" aria-labelledby="recent">
    <div class="section-head">
      <h2 id="recent">Recently finished</h2>
    </div>
    <div class="rows">
      <JobRow v-for="job in recent" :key="job.jobId" :job="job" :selected="store.returnTo === job.jobId" />
    </div>
  </section>
  </template>
</template>
