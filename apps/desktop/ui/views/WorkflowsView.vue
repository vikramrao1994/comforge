<script setup lang="ts">
/**
 * Workflows (issue #201): the lifecycle every job follows, one repository at a time. Each stage
 * says what happens in it, who or what decides it, what this repository's configuration says
 * about it (names only), and which executions are at it now. Read-only: the stages are the
 * dispatcher's, not drawn or rearranged here; a repository's settings change under Repositories,
 * through their own review and native confirmation.
 */
import { computed, ref, watch } from "vue";
import ChoiceControl from "../components/ChoiceControl.vue";
import EmptyState from "../components/EmptyState.vue";
import StatusTag from "../components/StatusTag.vue";
import { workflowView } from "../execution.ts";
import { jobStatus } from "../presentation.ts";
import { useDispatcher } from "../store.ts";

const store = useDispatcher();
const keys = computed(() => Object.entries(store.config?.config?.repositories ?? {}).map(([key, r]) => ({ label: r.repository, value: key })));
const selected = ref<string>(keys.value[0]?.value ?? "");
watch(keys, (now) => {
  if (!now.some((k) => k.value === selected.value)) selected.value = now[0]?.value ?? "";
});
const stages = computed(() => (store.config?.config && selected.value ? workflowView(selected.value, store.config.config, store.jobs, store.events) : []));
const open = (jobId: string) => store.go({ name: "job", jobId });
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Workflows</h1>
      <p class="lead">The lifecycle every job follows, what decides each stage, and which executions are at it now.</p>
    </div>
  </div>

  <div v-if="keys.length === 0" class="rows">
    <EmptyState title="No repository yet" body="Add one under Repositories; its workflow is shown here." icon="i-lucide-folder-git-2" />
  </div>
  <template v-else>
    <div class="row workflow-pick">
      <span id="workflow-repository" class="label">Repository</span>
      <ChoiceControl v-if="keys.length <= 4" v-model="selected" :items="keys" labelledby="workflow-repository" />
      <USelect v-else v-model="selected" :items="keys" aria-labelledby="workflow-repository" class="min-w-64" />
    </div>

    <ol class="flow" aria-label="Stages">
      <li v-for="(s, i) in stages" :key="s.id" class="flow-stage" :data-busy="s.jobs.length > 0 || undefined" :data-stopped="s.stopped > 0 || undefined">
        <div class="flow-head">
          <span class="exec-step" aria-hidden="true">{{ i + 1 }}</span>
          <h2 class="flow-name">{{ s.name }}</h2>
          <span class="flow-count">{{ s.jobs.length === 0 ? "none here" : `${s.jobs.length} here` }}<template v-if="s.stopped"> · {{ s.stopped }} stopped</template></span>
        </div>
        <p class="flow-does">{{ s.does }}</p>
        <p class="flow-decided"><span class="label-inline">Decided by</span> {{ s.decidedBy }}</p>
        <ul class="flow-facts">
          <li v-for="f in s.facts" :key="f">{{ f }}</li>
        </ul>
        <ul v-if="s.jobs.length" class="flow-jobs" :aria-label="`Executions at ${s.name}`">
          <li v-for="j in s.jobs.slice(0, 5)" :key="j.jobId">
            <button type="button" class="flow-job" @click="open(j.jobId)">
              <span class="ref">#{{ j.issue ?? "?" }} {{ j.ticket ?? "" }}</span>
              <StatusTag :label="jobStatus(j).label" />
            </button>
          </li>
          <li v-if="s.jobs.length > 5" class="muted">and {{ s.jobs.length - 5 }} more under Executions</li>
        </ul>
      </li>
    </ol>
    <p class="pref-note">These stages are the dispatcher's own and are not edited here. A repository's agent, permissions and follow-up are changed under Repositories, each through its own review and a system dialog.</p>
  </template>
</template>
