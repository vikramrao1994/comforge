<script setup lang="ts">
/**
 * Workflows (issue #201, R5, R11): one repository's lifecycle as a lane of equal boxes (glyph,
 * short name, what is at the stage now) over one inspector (the executions at the stage with
 * their agents, the configured facts, who decides; the explanation under disclosure). Read-only:
 * the stages are the dispatcher's; nothing is drawn, dragged or edited here.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, ref, useId, watch } from "vue";
import { jobActor, ROLES, shownStatus } from "../actors.ts";
import { handoffOf, STAGE_ACTORS, stageActorText } from "../actorSources.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import ChoiceControl from "../components/ChoiceControl.vue";
import EmptyState from "../components/EmptyState.vue";
import FactGroup from "../components/FactGroup.vue";
import FlowMini from "../components/FlowMini.vue";
import StageLane, { type LaneItem } from "../components/StageLane.vue";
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

// What is at a stage, in a word or two.
const NOUN: Partial<Record<StageId, string>> = { authorization: "waiting", agent: "active", verification: "validating", delivery: "delivering", review: "ready", checks: "checking" };
const count = (s: { id: StageId; jobs: unknown[]; stopped: number }) =>
  s.jobs.length === 0 ? "0" : s.stopped ? `${s.stopped} stopped${s.jobs.length > s.stopped ? ` +${s.jobs.length - s.stopped}` : ""}` : `${s.jobs.length} ${NOUN[s.id] ?? "here"}`;

const stage = ref<StageId>("agent");
const current = computed(() => stages.value.find((s) => s.id === stage.value) ?? stages.value[0]);
const items = computed<LaneItem[]>(() =>
  stages.value.map((s) => ({ id: s.id, short: s.short, icon: s.icon, state: !s.jobs.length ? "idle" : s.stopped ? "failed" : store.stale ? "stale" : ["authorization", "review"].includes(s.id) ? "waiting-you" : "busy", status: count(s) })),
);
/** The first eight at the stage, each with who acts on it: worked out when the stage or the queue changes. */
const shown = computed(() => (current.value?.jobs ?? []).slice(0, 8).map((job) => {
  const actor = jobActor(job, [], { configured: configured.value, stale: store.stale });
  return { job, actor, flow: handoffOf(actor, job) };
}));
const open = (jobId: string) => store.go({ name: "job", jobId });
</script>

<template>
  <div class="page-head">
    <h1 tabindex="-1">Workflows</h1>
  </div>

  <div v-if="keys.length === 0" class="rows">
    <EmptyState title="No repository yet" body="Add one under Repositories; its workflow is shown here." icon="i-lucide-folder-git-2" />
  </div>
  <template v-else>
    <div class="row workflow-pick">
      <span :id="`${uid}-repo`" class="sr-only">Repository</span>
      <ChoiceControl v-if="keys.length <= 4" v-model="selected" :items="keys" :labelledby="`${uid}-repo`" />
      <USelect v-else v-model="selected" :items="keys" :aria-labelledby="`${uid}-repo`" class="min-w-64" />
      <span class="workflow-summary"><strong>{{ attention }}</strong> need{{ attention === 1 ? "s" : "" }} you · <strong>{{ running }}</strong> active</span>
    </div>

    <div class="exec workflow-lane">
      <StageLane :items="items" :selected="stage" label="Stages of the workflow" :id-prefix="`${uid}-wf`" :panel-id="`${uid}-wf-panel`" @select="(id) => (stage = id as StageId)" />

      <Transition name="panel" @leave="leaveAtOnce">
      <section v-if="current" :key="current.id" :id="`${uid}-wf-panel`" class="exec-inspector" role="tabpanel" :aria-labelledby="`${uid}-wf-${current.id}`">
        <div class="row">
          <h3>{{ current.name }}</h3>
          <span class="muted">{{ current.jobs.length }} execution{{ current.jobs.length === 1 ? "" : "s" }}</span>
        </div>
        <ul v-if="current.jobs.length" class="flow-jobs" :aria-label="`Executions at ${current.name}`">
          <li v-for="{ job: j, actor: a, flow } in shown" :key="j.jobId" class="flow-job-row">
            <!-- Who acts on it now (#227): a face only for a recorded agent; before a launch, the dispatcher, the checks or you. -->
            <span class="agent-identity">
              <!-- The handoff it stands at, small; where the record has none, who has it. -->
              <FlowMini v-if="flow" :handoff="flow" />
              <ActorAvatar v-else :actor="a" :size="24" still />
              <span class="agent-words"><span class="agent-name">{{ a.who }}</span><span class="agent-state">{{ a.activityLabel }}</span></span>
            </span>
            <span class="ref">#{{ j.issue ?? "?" }} {{ j.ticket ?? "" }}</span>
            <StatusTag :label="shownStatus(j, jobStatus(j), { stale: store.stale }).label" />
            <span class="flow-job-actions">
              <UButton v-if="jobStatus(j).action?.kind === 'review-approval'" size="xs" icon="i-lucide-shield-check" :aria-label="`Review approval: #${j.issue ?? '?'} ${j.ticket ?? ''}`" @click="store.go({ name: 'approval', jobId: j.jobId })">Review</UButton>
              <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-paperclip" :aria-label="`Files of #${j.issue ?? '?'} ${j.ticket ?? ''}`" title="Files: the specification's and the pull request's" @click="store.go({ name: 'job', jobId: j.jobId, query: 'files' })" />
              <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-eye" :aria-label="`Open execution #${j.issue ?? '?'} ${j.ticket ?? ''}`" @click="open(j.jobId)">Open</UButton>
            </span>
          </li>
          <li v-if="current.jobs.length > 8" class="muted">and {{ current.jobs.length - 8 }} more under Executions</li>
        </ul>
        <FactGroup :facts="[{ icon: STAGE_ACTORS[current.id].kind === 'human' ? 'i-lucide-user' : ROLES[STAGE_ACTORS[current.id].role].icon, label: 'Acts here', value: stageActorText(current.id) }, ...current.chips, { icon: 'i-lucide-user', label: 'Decided by', value: current.decidedBy }]" />
        <details>
          <summary>Stage details</summary>
          <p>{{ current.does }}</p>
          <p class="muted">The stages are the dispatcher's own. A repository's agent, permissions and follow-up change under Repositories, each confirmed in a system dialog.</p>
        </details>
      </section>
      </Transition>
    </div>
  </template>
</template>
