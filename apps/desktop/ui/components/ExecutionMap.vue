<script setup lang="ts">
/**
 * One execution as stages beside an inspector (issue #201). The stages are one ordered list, so
 * the map is its own linear fallback: assistive technology reads it in order, and a narrow window
 * stacks it. The stages are tabs (one tab stop; arrows, Home and End) and the inspector is their
 * panel: selecting a stage only shows what the record says about it. Nothing here acts: the job's
 * one primary action stays on its banner, and an authority change still goes through the native
 * confirmation. A stage's colour always comes with its words.
 */
import { computed, nextTick, ref, useId, watch } from "vue";
import type { Execution, ExecutionStage, StageId } from "../execution.ts";
import { shortTime } from "../model.ts";
import { identity } from "../agents.ts";
import AgentAvatar from "./AgentAvatar.vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ execution: Execution; pullRequest?: number | null }>();
// Ids of this map's own: a page may show more than one (the gallery).
const uid = useId();
const emit = defineEmits<{ openPullRequest: [] }>();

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

function select(id: StageId) {
  chosen = true;
  selected.value = id;
}
async function onKey(event: KeyboardEvent) {
  const ids = props.execution.stages.map((s) => s.id);
  const at = ids.indexOf(selected.value);
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: ids.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  select(ids[(to + ids.length) % ids.length] as StageId);
  await nextTick();
  document.getElementById(`${uid}-stage-${selected.value}`)?.focus();
}
const SOURCE = { event: "Recorded event", queue: "The queue's summary", record: "The job record", none: "Nothing recorded" } as const;
const canOpenPullRequest = computed(() => Boolean(props.pullRequest) && ["delivery", "checks", "review"].includes(stage.value.id));
</script>

<template>
  <div class="exec" :data-layout="execution.layout">
    <ol class="exec-stages" role="tablist" aria-label="Stages of this execution" aria-orientation="horizontal" @keydown="onKey">
      <li v-for="(s, i) in execution.stages" :key="s.id" role="presentation" class="exec-item" :data-state="s.state" :data-at="s.id === execution.at || undefined">
        <button
          :id="`${uid}-stage-${s.id}`"
          type="button"
          role="tab"
          class="exec-node"
          :aria-selected="selected === s.id"
          :aria-controls="`${uid}-inspector`"
          :tabindex="selected === s.id ? 0 : -1"
          @click="select(s.id)"
        >
          <span class="exec-step" aria-hidden="true">{{ i + 1 }}</span>
          <span class="exec-name">{{ s.name }}</span>
          <span class="exec-state">{{ s.label.text }}<span v-if="s.id === execution.at" class="sr-only">, where the job is</span></span>
        </button>
      </li>
    </ol>
    <!-- Drawn for the eye; assistive technology reads the attempts once, in the Agent stage's inspector. -->
    <ul v-if="execution.layout === 'map' && branches.length" class="exec-branches" aria-hidden="true">
      <li v-for="b in branches" :key="b.id" :data-state="b.state">
        <span class="exec-name">{{ b.name }}</span>
        <span class="exec-state">{{ b.label.text }}<template v-if="b.agent"> · {{ b.agent }}</template></span>
      </li>
    </ul>

    <section :id="`${uid}-inspector`" class="exec-inspector" role="tabpanel" :aria-labelledby="`${uid}-stage-${stage.id}`">
      <div class="row">
        <h3>{{ stage.name }}</h3>
        <StatusTag :label="stage.label" />
      </div>
      <p>{{ stage.summary }}</p>
      <dl class="facts">
        <template v-if="stage.code">
          <dt>Reason</dt>
          <dd><code>{{ stage.code }}</code></dd>
        </template>
        <template v-if="stage.next">
          <dt>Next</dt>
          <dd>{{ stage.next }}</dd>
        </template>
        <dt>Source</dt>
        <dd>{{ SOURCE[stage.source.kind] }} · {{ stage.source.text }}<template v-if="stage.source.at"> · <time :datetime="stage.source.at">{{ shortTime(stage.source.at) }}</time></template></dd>
      </dl>
      <template v-if="stage.id === 'agent'">
        <h4 class="label">Attempt history</h4>
        <p v-if="!stage.branches.length" class="muted">No attempt is recorded: no agent process was launched.</p>
        <ol v-else class="exec-attempts">
          <li v-for="(b, i) in stage.branches" :key="b.id">
            <p v-if="i > 0 && b.runner && stage.branches[i - 1]?.runner && b.runner !== stage.branches[i - 1]?.runner" class="exec-handoff">
              Handed over from {{ identity(stage.branches[i - 1]?.runner).name }} to {{ identity(b.runner).name }} (recorded)
            </p>
            <div class="exec-attempt">
              <AgentAvatar :identity="identity(b.runner)" :size="24" :tone="b.label.tone" :active="b.state === 'current'" />
              <span>
                <strong>{{ b.name }}</strong> · {{ identity(b.runner).name }}<template v-if="b.agent && b.agent !== b.runner"> ({{ b.agent.slice((b.runner ?? '').length).trim() }})</template> · {{ b.label.text }}
                <br /><small>{{ b.detail }}<template v-if="b.at"> · <time :datetime="b.at">{{ shortTime(b.at) }}</time></template></small>
              </span>
            </div>
          </li>
        </ol>
      </template>
      <div v-if="canOpenPullRequest" class="bar">
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-git-pull-request" @click="emit('openPullRequest')">Open pull request #{{ pullRequest }}</UButton>
      </div>
    </section>
  </div>
</template>
