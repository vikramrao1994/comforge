<script setup lang="ts">
/**
 * The activity history: what the journal recorded and what this window did, newest first,
 * bounded. A side sheet on the native <dialog> element (focus stays inside, Escape closes, the
 * rest of the window is inert while it is open). Reading or dismissing an entry changes nothing
 * about a job: an approval or a question is decided on its own screen, and its inbox row stays
 * until the record changes.
 */
import { nextTick, ref, watch } from "vue";
import type { Activity, ActivityFilter } from "../activity.ts";
import { useFeedback } from "../feedback.ts";
import { shortTime } from "../model.ts";
import { identity } from "../agents.ts";
import { useDispatcher } from "../store.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";

const feedback = useFeedback();
const store = useDispatcher();
/** The recorded agent of the job an entry is about, when the queue knows it (#201, R10). */
const agentOf = (a: Activity) => {
  const id = a.target && "jobId" in a.target ? store.job(String(a.target.jobId))?.agent : null;
  return id ? identity(id) : null;
};
const dialog = ref<HTMLDialogElement | null>(null);
let opener: HTMLElement | null = null;

watch(
  () => feedback.panelOpen,
  async (open) => {
    await nextTick();
    if (!dialog.value) return;
    if (open && !dialog.value.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.value.showModal();
    } else if (!open && dialog.value.open) dialog.value.close();
  },
);
function closed() {
  feedback.panelOpen = false;
  opener?.focus();
}
const FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "action", label: "Needs you" },
  { value: "unread", label: "Unread" },
];
const glyph: Record<Activity["tone"], string> = {
  ok: "i-lucide-circle-check",
  info: "i-lucide-info",
  warn: "i-lucide-triangle-alert",
  error: "i-lucide-circle-x",
};
function open(a: Activity) {
  feedback.markRead([a.id]);
  if (!a.target) return;
  feedback.panelOpen = false;
  opener = null;
  store.go(a.target);
}
</script>

<template>
  <dialog ref="dialog" class="sheet" aria-labelledby="activity-title" @close="closed" @cancel="closed">
    <div class="sheet-head">
      <h2 id="activity-title">Activity</h2>
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close activity" title="Close" @click="feedback.panelOpen = false" />
    </div>
    <p class="muted sheet-note">What the dispatcher recorded and what you did here, newest first. Marking an entry read changes nothing about a job.</p>
    <div class="bar sheet-filters" role="group" aria-label="Show">
      <UButton
        v-for="f in FILTERS"
        :key="f.value"
        size="xs"
        color="neutral"
        :variant="feedback.filter === f.value ? 'solid' : 'outline'"
        :aria-pressed="feedback.filter === f.value"
        @click="feedback.filter = f.value"
      >
        {{ f.label }}
      </UButton>
      <span class="spacer" />
      <UButton size="xs" color="neutral" variant="ghost" :disabled="feedback.unread === 0" @click="feedback.markAllRead()">Mark all read</UButton>
    </div>
    <ol v-if="feedback.visible.length" class="activity-list">
      <li v-for="a in feedback.visible" :key="a.id" class="activity-row" :data-unread="!feedback.readSet.has(a.id) || undefined">
        <AgentAvatar v-if="agentOf(a)" :identity="agentOf(a)!" :size="24" :tone="a.tone" />
        <UIcon v-else :name="glyph[a.tone]" class="activity-glyph" :data-tone="a.tone" aria-hidden="true" />
        <div class="activity-words">
          <p class="activity-title">
            <span v-if="!feedback.readSet.has(a.id)" class="sr-only">Unread: </span>{{ a.title }}<template v-if="agentOf(a)"> <small class="muted">· {{ agentOf(a)?.name }}</small></template>
            <span v-if="a.kind === 'action'" class="pill" data-tone="warn">needs you</span>
          </p>
          <p class="activity-detail"><span v-if="a.detail">{{ a.detail }} · </span><time :datetime="a.at">{{ shortTime(a.at) }}</time> · {{ a.source === "record" ? "recorded" : "this window" }}</p>
        </div>
        <UButton v-if="a.target" size="xs" color="neutral" variant="outline" @click="open(a)">Open</UButton>
        <UButton v-else-if="!feedback.readSet.has(a.id)" size="xs" color="neutral" variant="ghost" @click="feedback.markRead([a.id])">Mark read</UButton>
      </li>
    </ol>
    <p v-else class="muted sheet-empty">{{ feedback.filter === "all" ? "Nothing yet. New approvals, questions, failures and completions appear here." : "Nothing matches this filter." }}</p>
  </dialog>
</template>
