<script setup lang="ts">
/**
 * The inbox: what needs the person, one row per job, most urgent first, the action on the row.
 * The dispatcher's state and counts are in the status strip, once; this screen does not repeat
 * them. An empty list says "nothing needs you" only when the queue was read; otherwise it says it
 * does not know.
 */
import { computed } from "vue";
import EmptyState from "../components/EmptyState.vue";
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
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Overview</h1>
      <p class="lead">What needs you, most urgent first: approvals, questions, stopped jobs and pull requests to review.</p>
    </div>
    <div class="bar">
      <UButton v-if="state === 'listening'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause listening</UButton>
      <UButton v-else-if="state === 'paused'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume listening</UButton>
      <UButton v-else-if="state === 'stopped' || state === 'crashed'" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening</UButton>
    </div>
  </div>

  <p v-if="state === 'crashed'" class="muted">The dispatcher {{ runtimeLabel(store.runtime).text.toLowerCase() }}. It is not restarted automatically: check the jobs below, then start it again.</p>
  <p v-else-if="state === 'external'" class="muted">A dispatcher started elsewhere (for example from a terminal) is running. This app observes it and can pause it; it does not stop or replace it.</p>

  <section aria-labelledby="needs-you">
    <div class="section-head">
      <h2 id="needs-you">Needs you</h2>
      <small v-if="store.inbox.length" class="eyebrow">{{ store.inbox.length }} job{{ store.inbox.length === 1 ? "" : "s" }}</small>
    </div>
    <SkeletonRows v-if="fresh === 'loading' && store.configured" :rows="2" label="Reading the queue…" />
    <div v-else-if="store.inbox.length === 0" class="rows">
      <EmptyState :title="empty.title" :body="empty.body" :icon="fresh === 'stale' ? 'i-lucide-triangle-alert' : 'i-lucide-inbox'">
        <UButton v-if="!store.configured" @click="store.go({ name: 'setup' })">Open setup</UButton>
      </EmptyState>
    </div>
    <TransitionGroup v-else tag="div" name="list" class="rows">
      <JobRow v-for="item in store.inbox" :key="item.job.jobId" :job="item.job" :category="item.category" :selected="store.returnTo === item.job.jobId" />
    </TransitionGroup>
  </section>

  <section v-if="inProgress.length" aria-labelledby="in-progress">
    <div class="section-head">
      <h2 id="in-progress">In progress</h2>
      <UButton variant="link" color="neutral" class="px-0" @click="store.go({ name: 'jobs' })">All jobs</UButton>
    </div>
    <TransitionGroup tag="div" name="list" class="rows">
      <JobRow v-for="job in inProgress" :key="job.jobId" :job="job" :selected="store.returnTo === job.jobId" />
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
