<script setup lang="ts">
/**
 * One execution as a lane of stages over an inspector (issue #201, R6, R11). `StageLane` draws
 * the stages as equal boxes (glyph or the recorded agent's face, short name, state in words);
 * the inspector shows the selected stage as a few facts (reason, next step, source, time) and,
 * for the agent, its recorded attempts. Selecting reads only: the job's one action stays on its
 * card, and an authority change still goes through the native confirmation.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, ref, useId, watch } from "vue";
import { expressionOf, identity } from "../agents.ts";
import { type Execution, type ExecutionStage, type Fact, type StageId, WORKFLOW } from "../execution.ts";
import { shortTime } from "../model.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import FactGroup from "./FactGroup.vue";
import StageLane, { type LaneItem } from "./StageLane.vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ execution: Execution; pullRequest?: number | null }>();
const emit = defineEmits<{ openPullRequest: [] }>();
// Ids of this map's own: a page may show more than one (the gallery).
const uid = useId();

const initial = (): StageId => props.execution.at ?? [...props.execution.stages].reverse().find((s) => s.state === "done")?.id ?? "specification";
const selected = ref<StageId>(initial());
// The job moved to another stage: follow it, unless the person chose another stage to read.
let chosen = false;
watch(
  () => props.execution.at,
  () => {
    if (!chosen) selected.value = initial();
  },
);
const stage = computed<ExecutionStage>(() => props.execution.stages.find((s) => s.id === selected.value) ?? (props.execution.stages[0] as ExecutionStage));
const branches = computed(() => props.execution.stages.find((s) => s.id === "agent")?.branches ?? []);
// The agent box shows the face of the latest recorded attempt's runner; none recorded, the glyph.
const lastRunner = computed(() => [...branches.value].reverse().find((b) => b.runner)?.runner ?? null);

const items = computed<LaneItem[]>(() =>
  props.execution.stages.map((s) => {
    const w = WORKFLOW.find((x) => x.id === s.id);
    return {
      id: s.id,
      short: w?.short ?? s.name,
      icon: w?.icon ?? "i-lucide-circle",
      state: s.state,
      status: s.label.text,
      agent: s.id === "agent" && lastRunner.value ? identity(lastRunner.value) : null,
      agentActive: s.id === "agent" && s.state === "current",
      hint: s.id === props.execution.at ? "where the job is" : undefined,
    };
  }),
);
function select(id: string) {
  chosen = true;
  selected.value = id as StageId;
}
const SOURCE = { event: "Recorded event", queue: "Queue summary", record: "Job record", none: "Nothing recorded" } as const;
const facts = computed<Fact[]>(() => [
  ...(stage.value.code ? [{ icon: "i-lucide-hash", label: "Reason", value: stage.value.code }] : []),
  { icon: "i-lucide-file-text", label: "Source", value: stage.value.source.kind === "none" && stage.value.source.text.startsWith("inferred") ? stage.value.source.text : `${SOURCE[stage.value.source.kind]}${stage.value.source.kind === "none" ? "" : ` · ${stage.value.source.text}`}` },
  ...(stage.value.source.at ? [{ icon: "i-lucide-clock", label: "Recorded", value: shortTime(stage.value.source.at) }] : []),
]);
const canOpenPullRequest = computed(() => Boolean(props.pullRequest) && ["delivery", "checks", "review"].includes(stage.value.id));
</script>

<template>
  <div class="exec" :data-layout="execution.layout">
    <StageLane :items="items" :selected="selected" label="Stages of this execution" :id-prefix="`${uid}-stage`" :panel-id="`${uid}-inspector`" :at="execution.at" @select="select" />

    <!-- What is happening and the one action, right under the stage it is about. -->
    <slot name="now" />

    <section :id="`${uid}-inspector`" class="exec-inspector" role="tabpanel" :aria-labelledby="`${uid}-stage-${stage.id}`">
      <!-- Another stage chosen: its facts rise in; the old ones leave at once. -->
      <Transition name="panel" @leave="leaveAtOnce">
      <div :key="stage.id">
      <div class="row">
        <h3>{{ stage.name }}</h3>
        <StatusTag :label="stage.label" />
      </div>
      <!-- Where the job is, the job's card above already says it: no second sentence here. -->
      <p v-if="stage.id !== execution.at" class="exec-summary">{{ stage.summary }}</p>
      <template v-if="stage.id === 'agent'">
        <p v-if="!stage.branches.length" class="muted">{{ stage.historyNote }}</p>
        <TransitionGroup v-else tag="ol" name="list" @leave="leaveAtOnce" class="exec-attempts" aria-label="Attempts">
          <li v-for="(b, i) in stage.branches" :key="b.id">
            <p v-if="i > 0 && b.runner && stage.branches[i - 1]?.runner && b.runner !== stage.branches[i - 1]?.runner" class="exec-handoff">
              Handed over from {{ identity(stage.branches[i - 1]?.runner).name }} to {{ identity(b.runner).name }} (recorded)
            </p>
            <div class="exec-attempt">
              <AgentAvatar :identity="identity(b.runner)" :size="24" :tone="b.label.tone" :active="b.state === 'current'" :expression="expressionOf(b.state)" />
              <span>
                <strong>{{ b.name }}</strong> · {{ identity(b.runner).name }} · {{ b.label.text }}<template v-if="b.at"> · <time :datetime="b.at">{{ shortTime(b.at) }}</time></template>
                <br /><small>{{ b.detail }}</small>
              </span>
            </div>
          </li>
        </TransitionGroup>
      </template>
      <div v-if="canOpenPullRequest" class="bar">
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-git-pull-request" @click="emit('openPullRequest')">Open PR #{{ pullRequest }}</UButton>
      </div>
      <details class="exec-source">
        <summary>Where this comes from</summary>
        <FactGroup :facts="facts" />
      </details>
      </div>
      </Transition>
    </section>
  </div>
</template>
