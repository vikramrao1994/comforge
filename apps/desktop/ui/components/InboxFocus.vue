<script setup lang="ts">
/**
 * What needs the person, one at a time (issue #223, R1): the same records and order as the overview's
 * list. It says why, by when and what follows, and offers the row's own action. A job that no longer
 * needs the person says so and stays until they move on.
 */
import { computed, nextTick, ref, watch } from "vue";
import { action, type Block } from "../blocks.ts";
import type { Fact } from "../execution.ts";
import { shortTime } from "../model.ts";
import { CATEGORY_LABELS, refOf, rowAction } from "../overview.ts";
import { jobStatus } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import FactGroup from "./FactGroup.vue";
import FocusFrame from "./FocusFrame.vue";
import NextStep from "./NextStep.vue";

const store = useDispatcher();
const at = computed(() => store.inbox.findIndex((i) => i.job.jobId === store.focusJob));
/** Where it was: the way on from one that has left the list. */
const was = ref(0);
watch(at, (now) => { if (now >= 0) was.value = now; }, { immediate: true });
const item = computed(() => store.inbox[at.value] ?? null);
const job = computed(() => item.value?.job ?? store.job(store.focusJob ?? ""));
const move = computed(() => (item.value ? rowAction(item.value.category, item.value.job.jobId) : null));
const before = computed(() => (at.value >= 0 ? at.value > 0 : was.value > 0 && store.inbox.length > 0));
const after = computed(() => (at.value >= 0 ? at.value < store.inbox.length - 1 : was.value < store.inbox.length));
const step = (by: -1 | 1) => {
  // The one that left took its place with it: the next one is where it was.
  const to = at.value >= 0 ? at.value + by : by > 0 ? was.value : was.value - 1;
  const next = store.inbox[to];
  if (next) store.focusJob = next.job.jobId;
};
async function leave() {
  const id = store.focusJob;
  store.returnTo = id;
  store.focusJob = null;
  await nextTick();
  await nextTick();
  const row = id ? document.querySelector<HTMLElement>(`[data-job="${CSS.escape(id)}"] [data-open]`) : null;
  (row ?? document.querySelector<HTMLElement>("#main h1"))?.focus();
}
const block = computed<Block>(() => {
  if (!item.value)
    return {
      id: "focus",
      role: "status",
      state: "idle",
      label: job.value ? `${refOf(job.value)} does not need you now` : "This job is not in the queue any more",
      detail: job.value ? jobStatus(job.value).headline : "Go on to the next one, or back to the list.",
    };
  const { status } = item.value;
  return {
    id: "focus",
    role: item.value.category === "approval" || item.value.category === "question" ? "decision" : "attention",
    state: status.label.state ?? "blocked",
    label: `${refOf(item.value.job)}: ${status.label.text.toLowerCase()}`,
    detail: status.reason ? `${status.reason.summary}${status.next ? ` ${status.next}` : ""}` : `${status.headline}${status.next ? ` ${status.next}` : ""}`,
    primaryAction: move.value ? action("item", move.value.label, { icon: move.value.icon, needsAuthorisation: item.value.category === "approval" }) : undefined,
    secondaryActions: item.value.category === "review" ? [action("job", "Open job")] : [],
    ...(store.stale ? { staleReason: "From the last read that worked. The queue could not be read since." } : {}),
  };
});
const facts = computed<Fact[]>(() => {
  const j = job.value;
  if (!j) return [];
  return [
    { icon: "i-lucide-folder-git-2", label: "Repository", value: j.repository },
    ...(item.value ? [{ icon: "i-lucide-inbox", label: "Kind", value: CATEGORY_LABELS[item.value.category] }] : []),
    { icon: "i-lucide-hash", label: "Attempts", value: String(j.attempts) },
    ...(item.value?.expiresAt ? [{ icon: "i-lucide-clock-alert", label: "Until", value: shortTime(item.value.expiresAt) }] : []),
    ...(j.pullRequest ? [{ icon: "i-lucide-git-pull-request", label: "Pull request", value: `#${j.pullRequest}` }] : []),
    { icon: "i-lucide-clock", label: "Changed", value: shortTime(j.updatedAt) },
  ];
});
function act(id: string) {
  const j = item.value?.job;
  if (!j) return;
  if (id === "job") store.go({ name: "job", jobId: j.jobId });
  else if (move.value?.go === "pull") void useBridge().openLink("pull", j.repository, j.pullRequest as number).catch(store.fail);
  else if (move.value) store.go(move.value.go);
}
</script>

<template>
  <FocusFrame name="Needs you" :at="at >= 0 ? at : null" :total="store.inbox.length" :before="before" :after="after" @previous="step(-1)" @next="step(1)" @leave="leave">
    <NextStep :key="store.focusJob ?? ''" :block="block" @act="act" />
    <FactGroup v-if="facts.length" :facts="facts" />
  </FocusFrame>
</template>
