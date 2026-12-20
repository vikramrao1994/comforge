<script setup lang="ts">
/**
 * Every job the dispatcher knows. Open by default (blocked, uncertain and awaiting included);
 * finished and all on request. The filter and the search are kept when a job is opened and the
 * person comes back (the store holds them), and so is the scroll position (App.vue).
 */
import { computed } from "vue";
import EmptyState from "../components/EmptyState.vue";
import JobRow from "../components/JobRow.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { filterJobs, freshness, type JobScope, scopeCounts } from "../presentation.ts";
import { useDispatcher } from "../store.ts";

const store = useDispatcher();
const counts = computed(() => scopeCounts(store.jobs));
const shown = computed(() => filterJobs(store.jobs, store.jobFilter));
const SCOPES: { value: JobScope; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "finished", label: "Finished" },
  { value: "all", label: "All" },
];
const fresh = computed(() => freshness(store));
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Executions</h1>
      <p class="lead">Every job the dispatcher knows, newest change first. Open one to see its execution stage by stage.</p>
    </div>
  </div>
  <div class="toolbar" role="search">
    <div class="search">
      <label for="job-search">Search</label>
      <UInput id="job-search" v-model="store.jobFilter.query" class="w-full" type="search" icon="i-lucide-search" placeholder="Repository, ticket, issue number or state" />
    </div>
    <div>
      <span id="job-scope" class="label">Show</span>
      <div class="segmented" role="group" aria-labelledby="job-scope">
        <UButton
          v-for="scope in SCOPES"
          :key="scope.value"
          color="neutral"
          size="sm"
          :variant="store.jobFilter.scope === scope.value ? 'soft' : 'ghost'"
          :aria-pressed="store.jobFilter.scope === scope.value"
          @click="store.jobFilter.scope = scope.value"
        >
          {{ scope.label }} <span class="text-muted">{{ counts[scope.value] }}</span>
        </UButton>
      </div>
    </div>
  </div>
  <section aria-label="Executions">
    <SkeletonRows v-if="fresh === 'loading' && store.configured" :rows="4" label="Reading the queue…" />
    <div v-else-if="!store.configured" class="rows"><EmptyState title="No jobs yet" body="Finish the setup to see jobs." /></div>
    <div v-else-if="shown.length === 0" class="rows">
      <EmptyState
        :title="store.jobs.length === 0 ? 'No jobs yet' : 'No job matches'"
        :body="store.jobs.length === 0 ? 'Jobs appear when the dispatcher finds an issue it may work on.' : 'Change the search, or show finished or all jobs.'"
        icon="i-lucide-search"
      >
        <UButton v-if="store.jobs.length && (store.jobFilter.query || store.jobFilter.scope !== 'all')" color="neutral" variant="outline" @click="store.jobFilter = { scope: 'all', query: '' }">Show all jobs</UButton>
      </EmptyState>
    </div>
    <TransitionGroup v-else tag="div" name="list" class="rows">
      <JobRow v-for="job in shown" :key="job.jobId" :job="job" :selected="store.returnTo === job.jobId" />
    </TransitionGroup>
    <p v-if="fresh === 'stale'" class="muted">The last refresh failed: this list is what was read at the last successful refresh.</p>
  </section>
</template>
