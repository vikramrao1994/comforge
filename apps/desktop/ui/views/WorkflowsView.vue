<script setup lang="ts">
/**
 * Workflows (issue #201, R5): the lifecycle every job follows for one repository, as a compact
 * connected lane (one short label per stage and what is at it now) over one inspector (who decides
 * the stage, the repository's configured facts, the executions at it with their agents). The lane
 * is one ordered list of tabs, so it is its own linear view for assistive technology and stacks
 * in a narrow window. Read-only: the stages are the dispatcher's; nothing is drawn, dragged or
 * edited here.
 */
import { computed, nextTick, ref, useId, watch } from "vue";
import { presence } from "../agents.ts";
import AgentIdentity from "../components/AgentIdentity.vue";
import ChoiceControl from "../components/ChoiceControl.vue";
import EmptyState from "../components/EmptyState.vue";
import StatusTag from "../components/StatusTag.vue";
import { type StageId, workflowView } from "../execution.ts";
import { isActive } from "../model.ts";
import { inbox, jobStatus } from "../presentation.ts";
import { useDispatcher } from "../store.ts";

const store = useDispatcher();
const uid = useId();
const keys = computed(() => Object.entries(store.config?.config?.repositories ?? {}).map(([key, r]) => ({ label: r.repository, value: key })));
const selected = ref<string>(keys.value[0]?.value ?? "");
watch(keys, (now) => {
  if (!now.some((k) => k.value === selected.value)) selected.value = now[0]?.value ?? "";
});
const entry = computed(() => store.config?.config?.repositories[selected.value] ?? null);
const stages = computed(() => (store.config?.config && selected.value ? workflowView(selected.value, store.config.config, store.jobs, store.events) : []));
const mine = computed(() => store.jobs.filter((j) => j.repository === entry.value?.repository));
const attention = computed(() => inbox(mine.value).length);
const running = computed(() => mine.value.filter((j) => isActive(j)).length);
const configured = computed(() => entry.value?.agent ?? (store.config?.config?.agents?.default as string | undefined) ?? null);

const stage = ref<StageId>("agent");
const current = computed(() => stages.value.find((s) => s.id === stage.value) ?? stages.value[0]);
async function onKey(event: KeyboardEvent) {
  const ids = stages.value.map((s) => s.id);
  const at = ids.indexOf(stage.value);
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: ids.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  stage.value = ids[(to + ids.length) % ids.length] as StageId;
  await nextTick();
  document.getElementById(`${uid}-wf-${stage.value}`)?.focus();
}
const count = (s: { jobs: unknown[]; stopped: number }) => (s.jobs.length === 0 ? "none" : s.stopped ? `${s.jobs.length} · ${s.stopped} stopped` : `${s.jobs.length} here`);
const open = (jobId: string) => store.go({ name: "job", jobId });
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Workflows</h1>
      <p class="lead">The lifecycle your jobs follow, and which are at each stage now.</p>
    </div>
  </div>

  <div v-if="keys.length === 0" class="rows">
    <EmptyState title="No repository yet" body="Add one under Repositories; its workflow is shown here." icon="i-lucide-folder-git-2" />
  </div>
  <template v-else>
    <div class="row workflow-pick">
      <span :id="`${uid}-repo`" class="label">Repository</span>
      <ChoiceControl v-if="keys.length <= 4" v-model="selected" :items="keys" :labelledby="`${uid}-repo`" />
      <USelect v-else v-model="selected" :items="keys" :aria-labelledby="`${uid}-repo`" class="min-w-64" />
      <span class="muted workflow-summary">{{ attention }} need{{ attention === 1 ? "s" : "" }} attention · {{ running }} running</span>
    </div>

    <section class="pref-section" aria-labelledby="lifecycle-heading">
      <h2 id="lifecycle-heading" class="pref-heading">Lifecycle</h2>
      <div class="exec">
      <ol class="exec-stages flow-lane" role="tablist" aria-label="Stages of the workflow" @keydown="onKey">
        <li v-for="(s, i) in stages" :key="s.id" role="presentation" class="exec-item" :data-state="s.stopped ? 'failed' : s.jobs.length ? 'current' : 'not-reached'">
          <button
            :id="`${uid}-wf-${s.id}`"
            type="button"
            role="tab"
            class="exec-node"
            :aria-selected="stage === s.id"
            :aria-controls="`${uid}-wf-panel`"
            :tabindex="stage === s.id ? 0 : -1"
            @click="stage = s.id"
          >
            <span class="exec-step" aria-hidden="true">{{ i + 1 }}</span>
            <span class="exec-name">{{ s.name }}</span>
            <span class="exec-state">{{ s.brief }}</span>
            <span class="flow-count" :data-busy="s.jobs.length > 0 || undefined">{{ count(s) }}</span>
          </button>
        </li>
      </ol>

      <section v-if="current" :id="`${uid}-wf-panel`" class="exec-inspector" role="tabpanel" :aria-labelledby="`${uid}-wf-${current.id}`">
        <div class="row">
          <h3>{{ current.name }}</h3>
          <span class="muted">{{ count(current) }}</span>
        </div>
        <dl class="facts">
          <dt>Decided by</dt>
          <dd>{{ current.decidedBy }}</dd>
          <dt>Configured</dt>
          <dd>{{ current.facts.join(" · ") }}</dd>
        </dl>
        <h4 class="label">Executions at this stage</h4>
        <p v-if="current.jobs.length === 0" class="muted">None now.</p>
        <ul v-else class="flow-jobs" :aria-label="`Executions at ${current.name}`">
          <li v-for="j in current.jobs.slice(0, 8)" :key="j.jobId" class="flow-job-row">
            <AgentIdentity :presence="presence(j, [], { configured, stale: store.stale })" :size="24" />
            <span class="ref">#{{ j.issue ?? "?" }} {{ j.ticket ?? "" }}</span>
            <StatusTag :label="jobStatus(j).label" />
            <UButton size="xs" color="neutral" variant="outline" :aria-label="`Open execution #${j.issue ?? '?'} ${j.ticket ?? ''}`" @click="open(j.jobId)">Open execution</UButton>
          </li>
          <li v-if="current.jobs.length > 8" class="muted">and {{ current.jobs.length - 8 }} more under Executions</li>
        </ul>
        <details>
          <summary>About this stage</summary>
          <p>{{ current.does }}</p>
          <p class="muted">These stages are the dispatcher's own and are not edited here. A repository's agent, permissions and follow-up are changed under Repositories, each through its own review and a system dialog.</p>
        </details>
      </section>
      </div>
    </section>
  </template>
</template>
