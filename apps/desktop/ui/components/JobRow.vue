<script setup lang="ts">
/**
 * One job, one row: who it is, what is happening in words, its status, and (in the inbox) the one
 * action that moves it. The action stays visible at every window width; its accessible name
 * carries the job, so a list of "Review approval" buttons is still a list of different things.
 */
import { computed } from "vue";
import { type InboxCategory, jobStatus } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import { expressionOf, identity, presence } from "../agents.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ job: JobSummary; category?: InboxCategory; selected?: boolean }>();
const store = useDispatcher();
const status = computed(() => jobStatus(props.job));
// The job's agent (#201, R10): the recorded runner, else the repository's configured one.
const agent = computed(() => {
  const config = store.config?.config;
  const entry = Object.values(config?.repositories ?? {}).find((r) => r.repository === props.job.repository);
  return presence(props.job, [], { configured: entry?.agent ?? (config?.agents?.default as string | undefined) ?? null, stale: store.stale });
});
const detailLine = computed(() => {
  const stopped = ["blocked", "failed", "uncertain"].includes(props.job.state) || props.job.intervention?.state === "pending";
  const reason = stopped ? (status.value.reason?.summary ?? status.value.headline) : null;
  const pull = props.job.pullRequest && status.value.action?.kind !== "open-pull-request" ? `PR #${props.job.pullRequest}` : null;
  return [reason, pull].filter(Boolean).join(" · ") || null;
});
const ref_ = computed(() => `#${props.job.issue ?? "?"} ${props.job.ticket ?? ""}`.trim());
const action = computed(() => {
  switch (props.category) {
    case "approval":
      return { label: "Review approval", icon: "i-lucide-shield-check", go: () => store.go({ name: "approval", jobId: props.job.jobId }) };
    case "question":
      return { label: "Answer", icon: "i-lucide-message-circle-question", go: () => store.go({ name: "job", jobId: props.job.jobId }) };
    case "blocked":
      return { label: "Resolve", icon: "i-lucide-triangle-alert", go: () => store.go({ name: "job", jobId: props.job.jobId }) };
    case "checks":
      return { label: "See checks", icon: "i-lucide-eye", go: () => store.go({ name: "job", jobId: props.job.jobId }) };
    case "review":
      return {
        label: "Open PR",
        icon: "i-lucide-git-pull-request",
        go: () => void useBridge().openLink("pull", props.job.repository, props.job.pullRequest as number).catch(store.fail),
      };
    default:
      return null;
  }
});
</script>

<template>
  <div class="job-row" :data-job="job.jobId" :data-selected="selected || undefined">
    <div class="who">
      <!-- A recorded runner's face; a runner only configured is not attributed (a neutral face). -->
      <AgentAvatar :identity="agent.source === 'recorded' ? agent.identity : identity(null)" :size="24" :tone="agent.label.tone" :active="agent.source === 'recorded' && agent.active" :expression="expressionOf(agent.state)" />
      <UButton variant="link" color="neutral" class="ref px-0" data-open @click="store.go({ name: 'job', jobId: job.jobId })">{{ ref_ }}</UButton>
      <small class="truncate">{{ job.repository }}<template v-if="agent.source === 'recorded'"> · {{ agent.identity.name }}</template></small>
    </div>
    <!-- The reason only where the pill cannot say it (a stop, a question); never the pill again. -->
    <div v-if="detailLine" class="what">{{ detailLine }}</div>
    <div class="end">
      <StatusTag :label="status.label" />
      <UButton v-if="action" :color="category === 'review' ? 'neutral' : 'primary'" :variant="category === 'review' ? 'outline' : 'solid'" :icon="action.icon" :aria-label="`${action.label}: ${ref_}`" @click="action.go">{{ action.label }}</UButton>
    </div>
  </div>
</template>
