<script setup lang="ts">
import { jobLabel } from "../model.ts";
import { explain } from "../reasons.ts";
import { useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import StatusTag from "./StatusTag.vue";

defineProps<{ job: JobSummary; action?: string }>();
const store = useDispatcher();
</script>

<template>
  <div class="row">
    <div>
      <UButton variant="link" class="px-0" @click="store.go({ name: 'job', jobId: job.jobId })">
        <strong>#{{ job.issue ?? "?" }} {{ job.ticket ?? "" }}</strong>
      </UButton>
      <br />
      <small>{{ job.repository }}<template v-if="job.pullRequest"> · pull request #{{ job.pullRequest }}</template><template v-if="job.reason"> · <span :title="job.reason">{{ explain(job.reason)?.summary }}</span></template></small>
    </div>
    <div class="bar">
      <StatusTag :label="jobLabel(job)" />
      <UButton v-if="action" @click="store.go({ name: action === 'Review approval' ? 'approval' : 'job', jobId: job.jobId })">{{ action }}</UButton>
    </div>
  </div>
</template>
