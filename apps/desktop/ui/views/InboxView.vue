<script setup lang="ts">
/**
 * The inbox: what needs the person, one row per job, most urgent first, the action on the row.
 * The dispatcher's state and counts are in the status strip, once; this screen does not repeat
 * them. An empty list says "nothing needs you" only when the queue was read; otherwise it says it
 * does not know.
 */
import { computed, ref } from "vue";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import { identity } from "../agents.ts";
import EmptyState from "../components/EmptyState.vue";
import { CATEGORY_LABELS, inboxGroups, PHASE_LABELS, PHASES, type RepositoryCard, repositoryCards } from "../overview.ts";
import { jobStatus, type Phase } from "../presentation.ts";
import JobRow from "../components/JobRow.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { emptyInbox, freshness, isFinished } from "../presentation.ts";
import { isActive, runtimeLabel } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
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
// Issue #208: each repository at a glance, and what needs you grouped by kind, five rows each.
const cards = computed(() => repositoryCards(store.jobs, store.config?.config ?? null, { stale: store.stale }));
const showCards = computed(() => cards.value.length > 0 && store.jobs.length > 0);
const GROUP = 5;
const expanded = ref<Record<string, boolean>>({});
const groups = computed(() => inboxGroups(store.inbox, Number.POSITIVE_INFINITY).map((g) => ({ ...g, shown: expanded.value[g.category] ? g.items : g.items.slice(0, GROUP) })));
const presenceText = (c: RepositoryCard) => {
  if (c.stale) return "Out of date: no one shown as working";
  if (c.working.length) return `${c.working.map((a) => identity(a).name).join(", ")} working`;
  if (c.counts.active) return `${c.counts.active} working · agent not recorded`;
  return c.configuredAgent ? `${identity(c.configuredAgent).name} configured · idle` : "No agent configured";
};
const PROGRESS = 5;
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
    <div class="bar">
      <UButton v-if="state === 'listening'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause listening</UButton>
      <UButton v-else-if="state === 'paused'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume listening</UButton>
      <UButton v-else-if="state === 'stopped' || state === 'crashed'" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening</UButton>
    </div>
  </div>

  <p v-if="state === 'crashed'" class="muted">The dispatcher {{ runtimeLabel(store.runtime).text.toLowerCase() }}. It is not restarted automatically: check the jobs below, then start it again.</p>
  <p v-else-if="state === 'external'" class="muted">A dispatcher started elsewhere (for example from a terminal) is running. This app observes it and can pause it; it does not stop or replace it.</p>

  <section v-if="showCards" aria-labelledby="at-a-glance">
    <h2 id="at-a-glance" class="sr-only">Repositories at a glance</h2>
    <!-- One row per repository: who is recorded at work (never the configured runner), on what,
         and how many jobs stand where. A count opens Executions on exactly those jobs. -->
    <ul class="rows repo-rows">
      <li v-for="c in cards" :key="c.repository" class="repo-row" :data-stale="c.stale || undefined">
        <span class="repo-faces">
          <AgentAvatar v-for="a in c.working.length ? c.working : [null]" :key="a ?? 'none'" :identity="identity(a)" :size="32" :active="!!a" :expression="a ? 'working' : c.counts['needs-you'] && !c.stale ? 'attentive' : 'idle'" />
        </span>
        <div class="repo-who">
          <UButton v-if="c.key" variant="link" color="neutral" class="px-0 repo-name" @click="store.go({ name: 'repository', repositoryKey: c.key ?? undefined })">{{ c.repository }}</UButton>
          <span v-else class="repo-name">{{ c.repository }} <small class="muted">not configured</small></span>
          <small class="muted" :title="c.configuredAgent ? `Configured runner: ${identity(c.configuredAgent).name}. A configuration, not a record of activity.` : undefined">{{ presenceText(c) }}</small>
        </div>
        <div class="repo-now">
          <template v-if="c.current">
            <UButton variant="link" color="neutral" class="px-0 repo-task" :aria-label="`Open #${c.current.job.issue} ${c.current.job.ticket ?? ''}`" @click="store.go({ name: 'job', jobId: c.current.job.jobId })">#{{ c.current.job.issue }} {{ c.current.job.ticket }}</UButton>
            <small class="muted">{{ jobStatus(c.current.job).label.text }}<template v-if="c.current.job.attempts"> · attempt {{ c.current.job.attempts }}</template></small>
          </template>
          <small v-else class="muted">Nothing running or waiting for you</small>
        </div>
        <div class="repo-counts">
          <template v-for="p in PHASES" :key="p">
            <UButton v-if="c.counts[p]" size="xs" color="neutral" variant="ghost" class="count-chip" :data-phase="p" :aria-label="`${c.counts[p]} ${PHASE_LABELS[p].toLowerCase()} in ${c.repository}: show them`" @click="filtered(c.repository, p)"><b>{{ c.counts[p] }}</b> {{ PHASE_LABELS[p] }}</UButton>
          </template>
        </div>
      </li>
    </ul>
  </section>

  <section aria-labelledby="needs-you">
    <div class="section-head">
      <h2 id="needs-you">Needs you</h2>
      <small v-if="store.inbox.length" class="eyebrow">{{ store.inbox.length }} job{{ store.inbox.length === 1 ? "" : "s" }}</small>
    </div>
    <SkeletonRows v-if="fresh === 'loading' && store.configured" :rows="2" label="Reading the queue…" />
    <div v-else-if="store.inbox.length === 0" class="rows">
      <EmptyState :title="empty.title" :body="empty.body" :icon="fresh === 'stale' ? 'i-lucide-triangle-alert' : 'i-lucide-inbox'">
        <UButton v-if="!store.configured" @click="store.go({ name: 'setup' })" icon="i-lucide-folder-open">Open a repository</UButton>
      </EmptyState>
    </div>
    <template v-else>
      <div v-for="g in groups" :key="g.category" class="inbox-group">
        <h3 class="inbox-group-head">{{ CATEGORY_LABELS[g.category] }} <span class="tab-count">{{ g.total }}</span></h3>
        <TransitionGroup tag="div" name="list" class="rows">
          <JobRow v-for="item in g.shown" :key="item.job.jobId" :job="item.job" :category="item.category" :selected="store.returnTo === item.job.jobId" />
        </TransitionGroup>
        <UButton v-if="g.total > GROUP" variant="link" color="neutral" size="sm" class="px-0" @click="expanded[g.category] = !expanded[g.category]">{{ expanded[g.category] ? "Show fewer" : `Show all ${g.total}` }}</UButton>
      </div>
    </template>
  </section>

  <section v-if="inProgress.length" aria-labelledby="in-progress">
    <div class="section-head">
      <h2 id="in-progress">In progress</h2>
      <UButton variant="link" color="neutral" class="px-0" @click="store.jobFilter = { scope: 'open', query: '' }; store.go({ name: 'jobs' })">{{ inProgress.length > PROGRESS ? `All ${inProgress.length} in progress` : "All jobs" }}</UButton>
    </div>
    <TransitionGroup tag="div" name="list" class="rows">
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
