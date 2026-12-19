<script setup lang="ts">
import { computed, ref } from "vue";
import JobRow from "../components/JobRow.vue";
import { useDispatcher } from "../store.ts";

const store = useDispatcher();
const query = ref("");
const state = ref("all");
const states = computed(() => [
  { label: "All states", value: "all" },
  ...[...new Set(store.jobs.map((j) => j.state))].sort().map((s) => ({ label: `${s} (${store.status?.counts[s] ?? 0})`, value: s })),
]);
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return [...store.jobs]
    .filter((j) => state.value === "all" || j.state === state.value)
    .filter((j) => !q || `${j.repository} ${j.ticket ?? ""} #${j.issue ?? ""} ${j.reason ?? ""}`.toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
});
</script>

<template>
  <h1 tabindex="-1">Jobs</h1>
  <p>Every job the dispatcher knows, newest first.</p>
  <div class="grid">
    <div>
      <label for="job-search">Search</label>
      <UInput class="w-full" id="job-search" v-model="query" type="search" placeholder="Repository, ticket or issue number" />
    </div>
    <div>
      <label for="job-state">State</label>
      <USelect id="job-state" v-model="state" :items="states" class="w-full" />
    </div>
  </div>
  <section aria-label="Jobs">
    <p v-if="!store.status" class="muted">{{ store.configured ? "Reading the queue…" : "Finish the setup to see jobs." }}</p>
    <p v-else-if="shown.length === 0" class="muted">No job matches.</p>
    <div class="list">
      <JobRow v-for="job in shown" :key="job.jobId" :job="job" />
    </div>
  </section>
</template>
