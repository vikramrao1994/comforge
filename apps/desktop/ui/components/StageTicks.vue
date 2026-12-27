<script setup lang="ts">
/**
 * Where a job is in its lifecycle, small enough for a row (issue #227, R2): one mark for each stage,
 * the one it is at told by its shape (going on, waiting for you, last read), and in words the stage
 * and the one after it. It says a place, never a share of the work done.
 */
import { computed } from "vue";
import { jobStatus } from "../presentation.ts";
import type { JobSummary } from "../types.ts";

const props = defineProps<{ job: JobSummary; stale?: boolean; part: "marks" | "next" }>();
/** The stages by the names the lane gives them (execution.ts `WORKFLOW`, which the first screen does not load). */
const STAGES = ["Spec", "Approval", "Agent", "Validate", "Delivery", "Review"];
const AT: Record<string, number> = { discovered: 1, awaiting_authorization: 1, ready: 2, claimed: 2, preparing: 2, running: 2, verifying: 3, delivering: 4, completed: 5 };
const how = computed(() => {
  const phase = jobStatus(props.job).phase;
  return props.stale && phase !== "stopped" ? "stale" : phase === "needs-you" ? "waiting" : "current";
});
// Where a stopped job stopped is in its events, which a row does not read: it has no place here.
const at = computed(() => AT[props.job.state] ?? -1);
const words = computed(() => (how.value === "stale" ? `last read at ${STAGES[at.value]}` : `${STAGES[at.value]}${STAGES[at.value + 1] ? ` · next ${STAGES[at.value + 1]}` : ""}`));
</script>

<template>
  <!-- The marks beside the job's name, with the place in words for those who do not see them; the stage after it where the row says its state. -->
  <span v-if="at >= 0 && part === 'marks'" class="ticks" :data-how="how"><i v-for="(s, i) in STAGES" :key="s" :data-tick="i < at ? 'past' : i === at ? 'at' : 'next'" aria-hidden="true" /><span class="sr-only">{{ words }}</span></span>
  <template v-else-if="at >= 0 && how !== 'stale' && STAGES[at + 1]"> · <span class="repo-next">next {{ STAGES[at + 1] }}</span></template>
</template>
