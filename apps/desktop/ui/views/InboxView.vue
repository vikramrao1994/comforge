<script setup lang="ts">
import { computed } from "vue";
import JobRow from "../components/JobRow.vue";
import StatusTag from "../components/StatusTag.vue";
import { isActive, runtimeLabel, shortTime } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
const recent = computed(() =>
  [...store.jobs]
    .filter((j) => !store.attention.some((a) => a.job.jobId === j.jobId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8),
);
const running = computed(() => store.jobs.filter(isActive).length);
const lastScan = computed(() => {
  const times = Object.values(store.status?.polls ?? {}).map((p) => p.lastOkAt ?? "");
  return times.sort().at(-1) || null;
});
const state = computed(() => store.runtime?.state ?? "unknown");
</script>

<template>
  <div class="row">
    <div>
      <h1 tabindex="-1">Inbox</h1>
      <p>Work that needs your attention.</p>
    </div>
    <div class="bar">
      <UButton color="neutral" variant="outline" v-if="state === 'listening'" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause listening</UButton>
      <UButton color="neutral" variant="outline" v-else-if="state === 'paused'" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume listening</UButton>
      <UButton v-else-if="state === 'stopped' || state === 'crashed'" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening</UButton>
    </div>
  </div>

  <section class="grid" aria-label="Summary">
    <div class="panel">
      <small>Dispatcher</small>
      <h2><StatusTag :label="runtimeLabel(store.runtime)" /></h2>
      <small>Last successful scan: {{ shortTime(lastScan) }}</small>
      <p v-if="state === 'crashed'" class="muted">It is not restarted automatically. Check the jobs below, then start it again.</p>
      <p v-if="state === 'external'" class="muted">A dispatcher started elsewhere (for example from a terminal) is running. This app observes it and can pause it; it does not stop or replace it.</p>
    </div>
    <div class="panel">
      <small>Jobs</small>
      <h2>{{ running }} running · {{ store.attention.length }} need attention</h2>
      <UButton variant="link" class="px-0" @click="store.go({ name: 'jobs' })">View all jobs</UButton>
    </div>
  </section>

  <section aria-labelledby="attention">
    <h2 id="attention">Needs attention</h2>
    <p v-if="!store.status" class="muted">{{ store.configured ? "Reading the queue…" : "Nothing yet: finish the setup first." }}</p>
    <p v-else-if="store.attention.length === 0" class="muted">Nothing needs you right now.</p>
    <div v-for="item in store.attention" :key="item.job.jobId" class="panel">
      <JobRow :job="item.job" :action="item.action" />
      <small v-if="item.job.intervention?.state === 'pending'">The agent is waiting for your answer.</small>
      <small v-else-if="item.job.nextAction?.detail">{{ item.job.nextAction.detail }}</small>
    </div>
  </section>

  <section aria-labelledby="recent">
    <h2 id="recent">Recent jobs</h2>
    <p v-if="recent.length === 0" class="muted">No other jobs.</p>
    <div class="list">
      <JobRow v-for="job in recent" :key="job.jobId" :job="job" />
    </div>
  </section>
</template>
