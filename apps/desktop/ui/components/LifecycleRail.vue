<script setup lang="ts">
/**
 * A job's lifecycle on the website's rail (a hairline through nodes): a node is filled only where
 * the dispatcher's record evidences the step, and the stage the job is at now carries the signal,
 * a heavier weight and the word "now". Its node fills on the motion tokens when a record arrives;
 * nothing moves otherwise.
 */
import type { RailStep } from "../presentation.ts";

defineProps<{ steps: RailStep[] }>();
</script>

<template>
  <ol class="rail-steps">
    <li v-for="step in steps" :key="step.name" :data-reached="step.reached || undefined" :data-current="step.current || undefined">
      <span class="node" aria-hidden="true" />
      <span>
        <!-- The current step says what is in progress; a milestone is named only once it is recorded. -->
        <span class="name">{{ step.current ? step.doing : step.name }}</span>
        <small> · {{ step.current ? "now" : step.reached ? "recorded" : "not recorded" }}<template v-if="step.note"> · {{ step.note }}</template></small>
      </span>
    </li>
  </ol>
</template>
