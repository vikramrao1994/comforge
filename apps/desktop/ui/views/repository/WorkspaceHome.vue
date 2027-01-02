<script setup lang="ts">
/**
 * A repository's front page (issue #223): the one step that helps most, then six things to do, each with
 * what is known now. It reads the repository's files and records; it starts nothing, writes nothing
 * and asks no network, and works the same whether a dispatcher runs or not.
 */
import { computed, onBeforeUnmount, ref } from "vue";
import { auditActor, guideActor } from "../../actorSources.ts";
import NextStep from "../../components/NextStep.vue";
import StatusTag from "../../components/StatusTag.vue";
import { supportsAudits } from "../../audits.ts";
import { useAudits } from "../../auditStore.ts";
import { runtimeLabel } from "../../model.ts";
import { supportsOnboarding } from "../../onboarding.ts";
import { type Facts, nextStep, stepBlock, type Task, tasks } from "../../workspace.ts";
import { useDispatcher } from "../../store.ts";
import type { RepositoryHandle } from "../../types.ts";
import { type Place, placeId, useWorkspace } from "../../workspaceStore.ts";

const props = defineProps<{ place: Place; handle: RepositoryHandle | null }>();
const emit = defineEmits<{ open: [tab: string, focus?: string] }>();
const store = useDispatcher();
const audits = useAudits();
const workspace = useWorkspace();
const known = computed(() => workspace.of(props.place));
const jobs = computed(() => store.jobs.filter((j) => j.repository === store.config?.config?.repositories?.[props.place.key ?? ""]?.repository));
const waiting = computed(() => store.inbox.filter((i) => jobs.value.some((j) => j.jobId === i.job.jobId)).length);
const facts = computed<Facts>(() => ({
  key: props.place.key,
  handle: props.place.handle,
  policies: known.value.policies,
  audit: known.value.audit,
  onboarding: known.value.onboarding,
  audits: supportsAudits(store.boot?.engine?.versions),
  waiting: waiting.value,
  setup: supportsOnboarding(store.boot?.engine?.versions),
}));
const list = computed(() => tasks(facts.value));
const step = computed(() => nextStep(facts.value));

function open(task: Task) {
  if ("route" in task.target) store.go(task.target.route);
  else emit("open", task.target.tab, task.target.focus);
}
// Who the next step is about (#227): this computer's checks for an audit, the window's guidance otherwise.
// A step that starts a quick audit shows what would run it, not who ran the last one; an audit that
// was not read yet shows no one.
const stepActor = computed(() => {
  if (step.value?.do === "governance" || step.value?.do === "setup") return guideActor({ id: `home:${props.place.key ?? props.place.handle}`, activity: step.value.title });
  if (step.value?.do === "audit") return auditActor(null, { repositoryKey: props.place.key, mode: "quick" });
  return known.value.audit === undefined ? null : auditActor(known.value.audit, { repositoryKey: props.place.key });
});
const pending = ref(false);
const setUp = () => store.go({ name: "onboarding", ...(props.place.key ? { repositoryKey: props.place.key } : { handle: props.place.handle ?? "" }) });
const block = computed(() => stepBlock(facts.value, pending.value, !props.handle || audits.running || audits.planning || audits.elsewhere !== null));
let here = true;
onBeforeUnmount(() => {
  here = false;
});
async function act() {
  const s = step.value;
  if (!s || pending.value) return;
  if (s.do === "governance") return emit("open", "governance", "setup");
  if (s.do === "setup") return setUp();
  const health = { name: "health" as const, ...(props.place.key ? { repositoryKey: props.place.key } : { handle: props.place.handle ?? "" }) };
  if (s.do === "audit") {
    // Its runs first, so that the new one is told apart from them; then its screen, while it is planned.
    pending.value = true;
    await audits.show(props.place.key, props.place.key ? null : props.handle);
    pending.value = false;
    // The person went on meanwhile: nothing is started for them and they are not brought back.
    if (!here || audits.place !== placeId(props.place)) return;
    void audits.quick();
  }
  store.go(health);
}
</script>

<template>
  <NextStep v-if="block" :block="block" :actor="stepActor" @act="act" />
  <ul class="task-grid" aria-label="What to do here">
    <li v-for="t in list" :key="t.id">
      <button type="button" class="task" @click="open(t)">
        <span class="task-head"><UIcon :name="t.icon" class="size-4" aria-hidden="true" />{{ t.label }}</span>
        <StatusTag v-if="t.state" :label="t.state" />
        <small>{{ t.detail }}</small>
        <span class="task-verb" aria-hidden="true">{{ t.verb }}<UIcon name="i-lucide-arrow-right" class="size-3.5" /></span>
      </button>
    </li>
  </ul>
  <div class="pref-group workspace-runs">
    <button type="button" class="pref-row glance" @click="place.key ? store.go({ name: 'jobs' }) : emit('open', 'automation')">
      <UIcon name="i-lucide-workflow" class="size-4 glance-icon" aria-hidden="true" />
      <span class="pref-text">
        <span class="pref-label">Agent executions</span>
        <span class="pref-description">{{ place.key ? `${jobs.length} job${jobs.length === 1 ? "" : "s"}${waiting ? ` · ${waiting} need${waiting === 1 ? "s" : ""} you` : ""}. Everything above works without the dispatcher.` : "Optional: let the dispatcher take work from this repository. It needs GitHub." }}</span>
      </span>
      <StatusTag :label="place.key ? runtimeLabel(store.runtime) : { text: 'Not routed', tone: 'neutral' }" />
    </button>
  </div>
</template>
