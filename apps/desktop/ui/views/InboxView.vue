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
import { CATEGORY_LABELS, inboxGroups, PHASE_LABELS, PHASES, repositoryCards } from "../overview.ts";
import type { Phase } from "../presentation.ts";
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
    <ul class="repo-cards">
      <li v-for="c in cards" :key="c.repository" class="repo-card" :data-stale="c.stale || undefined">
        <div class="repo-card-head">
          <UButton v-if="c.key" variant="link" color="neutral" class="px-0 repo-card-name" @click="store.go({ name: 'repository', repositoryKey: c.key ?? undefined })">{{ c.repository }}</UButton>
          <span v-else class="repo-card-name">{{ c.repository }} <small class="muted">not configured</small></span>
        </div>
        <div class="repo-card-agents">
          <span v-if="c.working.length" class="repo-card-working" :aria-label="`Working now: ${c.working.map((a) => identity(a).name).join(', ')}`">
            <AgentAvatar v-for="a in c.working" :key="a" :identity="identity(a)" :size="24" :active="true" expression="working" />
            <span>{{ c.working.map((a) => identity(a).name).join(", ") }} working</span>
          </span>
          <span v-else-if="c.stale" class="muted">Out of date: no one shown as working</span>
          <span v-else-if="c.counts.active" class="muted">{{ c.counts.active }} job{{ c.counts.active === 1 ? "" : "s" }} working · agent not recorded</span>
          <span v-else class="muted">No agent working</span>
          <small v-if="c.configuredAgent" class="muted" title="The runner the configuration names; not a record of activity">Configured: {{ identity(c.configuredAgent).name }}</small>
        </div>
        <div class="repo-card-counts">
          <template v-for="p in PHASES" :key="p">
            <UButton v-if="c.counts[p]" size="xs" color="neutral" variant="ghost" class="count-chip" :data-phase="p" :aria-label="`${c.counts[p]} ${PHASE_LABELS[p].toLowerCase()} in ${c.repository}: show them`" @click="filtered(c.repository, p)"><b>{{ c.counts[p] }}</b> {{ PHASE_LABELS[p] }}</UButton>
          </template>
          <span v-if="PHASES.every((p) => !c.counts[p])" class="muted">No jobs</span>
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
        <UButton v-if="!store.configured" @click="store.go({ name: 'setup' })" icon="i-lucide-wrench">Open setup</UButton>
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
