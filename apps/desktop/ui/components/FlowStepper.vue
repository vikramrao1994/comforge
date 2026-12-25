<script setup lang="ts">
/**
 * The stages of one flow (setup; a policy edit), each with its real state: done only when what it
 * needs is true now, current where the person is. A stage is never shown as done to look finished.
 */
import { leaveAtOnce } from "../motion.ts";

export interface FlowStep {
  name: string;
  state: "done" | "current" | "todo";
}
defineProps<{ steps: FlowStep[]; label: string }>();
</script>

<template>
  <ol class="stepper" :aria-label="label">
    <li v-for="step in steps" :key="step.name" :data-done="step.state === 'done' || undefined" :aria-current="step.state === 'current' ? 'step' : undefined">
      <Transition name="state" @leave="leaveAtOnce"><UIcon :key="step.state" :name="step.state === 'done' ? 'i-lucide-circle-check' : step.state === 'current' ? 'i-lucide-circle-dot' : 'i-lucide-circle'" class="size-4" aria-hidden="true" /></Transition>
      <span>{{ step.name }}<span class="sr-only"> ({{ step.state === "done" ? "done" : step.state === "current" ? "current step" : "to do" }})</span></span>
    </li>
  </ol>
</template>
