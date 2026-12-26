<script setup lang="ts">
/**
 * One job, one row: who it is, what is happening in words, its status, and (in the inbox) the one
 * action that moves it, drawn quietly: the one solid button is the next step's. The action stays visible at every window width; its accessible name
 * carries the job, so a list of "Review approval" buttons is still a list of different things.
 */
import { computed } from "vue";
import { refOf, rowAction } from "../overview.ts";
import { type InboxCategory, jobStatus } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import { jobActor, shownStatus } from "../actors.ts";
import { identity } from "../agents.ts";
import ActorAvatar from "./ActorAvatar.vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ job: JobSummary; category?: InboxCategory; selected?: boolean; arrived?: boolean }>();
const store = useDispatcher();
const status = computed(() => shownStatus(props.job, jobStatus(props.job), { stale: store.stale }));
// The job's agent (#201, R10): the recorded runner, else the repository's configured one.
const context = computed(() => {
  const config = store.config?.config;
  const entry = Object.values(config?.repositories ?? {}).find((r) => r.repository === props.job.repository);
  return { configured: entry?.agent ?? (config?.agents?.default as string | undefined) ?? null, stale: store.stale };
});
// Who acts now (#227): a face only for a recorded agent at work; the dispatcher, the checks or you otherwise.
const actor = computed(() => jobActor(props.job, [], { ...context.value, status: status.value }));
const detailLine = computed(() => {
  const stopped = ["blocked", "failed", "uncertain"].includes(props.job.state) || props.job.intervention?.state === "pending";
  const reason = stopped ? (status.value.reason?.summary ?? status.value.headline) : null;
  const pull = props.job.pullRequest && status.value.action?.kind !== "open-pull-request" ? `PR #${props.job.pullRequest}` : null;
  return [reason, pull].filter(Boolean).join(" · ") || null;
});
const ref_ = computed(() => refOf(props.job));
const action = computed(() => rowAction(props.category, props.job.jobId));
function act() {
  const to = action.value?.go;
  if (to === "pull") void useBridge().openLink("pull", props.job.repository, props.job.pullRequest as number).catch(store.fail);
  else if (to) store.go(to);
}
</script>

<template>
  <div class="job-row" :data-job="job.jobId" :data-selected="selected || undefined" :data-arrived="(arrived && status.label.tone !== 'error') || undefined">
    <div class="who">
      <!-- Who acts now, as recorded: named for assistive technology, since the row's words name the job. -->
      <ActorAvatar :actor="actor" :size="24" badge still :label="`${actor.who}: ${actor.activityLabel}`" />
      <UButton variant="link" color="neutral" class="ref px-0" data-open @click="store.go({ name: 'job', jobId: job.jobId })">{{ ref_ }}</UButton>
      <small class="truncate">{{ job.repository }}<template v-if="actor.clientSource === 'recorded'"> · {{ identity(actor.actualClient).name }}</template></small>
    </div>
    <!-- The reason only where the pill cannot say it (a stop, a question); never the pill again. -->
    <div v-if="detailLine" class="what">{{ detailLine }}</div>
    <div class="end">
      <StatusTag :label="status.label" />
      <UButton v-if="action" color="neutral" variant="outline" :icon="action.icon" :aria-label="`${action.label}: ${ref_}`" @click="act">{{ action.label }}</UButton>
    </div>
  </div>
</template>
