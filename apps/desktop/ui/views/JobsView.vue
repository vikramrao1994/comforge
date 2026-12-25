<script setup lang="ts">
/**
 * Every job the dispatcher knows. Open by default (blocked, uncertain and awaiting included);
 * finished and all on request. The filter and the search are kept when a job is opened and the
 * person comes back (the store holds them), and so is the scroll position (App.vue).
 */
import { arrivals, leaveAtOnce } from "../motion.ts";
import { computed, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import { PHASE_LABELS } from "../overview.ts";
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
// Issue #208: a long list shows a page at a time (the store keeps how many, with the filter).
const PAGE = 50;
/** Only a job the queue did not have comes in; what was typed, chosen or asked for is there at once. */
const { fresh: arrived, settle } = arrivals(() => (store.status ? store.jobs.map((j) => j.jobId) : null));
watch(() => store.jobFilter, settle, { flush: "sync", deep: true });
const page = computed(() => shown.value.slice(0, store.jobFilter.limit ?? PAGE));
const narrowed = computed(() => [store.jobFilter.repository, store.jobFilter.phase ? PHASE_LABELS[store.jobFilter.phase] : null].filter(Boolean).join(" · "));
const clearNarrowing = () => {
  store.jobFilter = { ...store.jobFilter, repository: null, phase: null };
};
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Executions</h1>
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
  <p v-if="narrowed" class="filter-chip">
    <span class="muted">Showing</span> <b>{{ narrowed }}</b>
    <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="`Stop showing only ${narrowed}`" @click="clearNarrowing" />
  </p>
  <section aria-label="Executions">
    <SkeletonRows v-if="fresh === 'loading' && store.configured" :rows="4" label="Reading the queue…" />
    <div v-else-if="!store.configured" class="rows"><EmptyState title="No jobs yet" body="Finish the setup to see jobs." /></div>
    <div v-else-if="shown.length === 0" class="rows">
      <EmptyState
        :title="store.jobs.length === 0 ? 'No jobs yet' : 'No job matches'"
        :body="store.jobs.length === 0 ? 'Jobs appear when the dispatcher finds an issue it may work on.' : 'Change the search, or show finished or all jobs.'"
        icon="i-lucide-search"
      >
        <UButton v-if="store.jobs.length && (store.jobFilter.query || store.jobFilter.scope !== 'all' || narrowed)" color="neutral" variant="outline" @click="store.jobFilter = { scope: 'all', query: '' }">Show all jobs</UButton>
      </EmptyState>
    </div>
    <TransitionGroup v-else tag="div" name="list" class="rows" @leave="leaveAtOnce">
      <JobRow v-for="job in page" :key="job.jobId" :job="job" :selected="store.returnTo === job.jobId" :arrived="arrived.has(job.jobId)" />
    </TransitionGroup>
    <UButton v-if="shown.length > page.length" color="neutral" variant="outline" size="sm" class="mt-2" icon="i-lucide-chevrons-down" @click="store.jobFilter = { ...store.jobFilter, limit: page.length + PAGE }">Show {{ Math.min(PAGE, shown.length - page.length) }} more of {{ shown.length - page.length }}</UButton>
    <p v-if="fresh === 'stale'" class="muted">The last refresh failed: this list is what was read at the last successful refresh.</p>
  </section>
</template>
