<script setup lang="ts">
/**
 * Every job in the queue, counted by where it stands, with who is at work in each group (issue
 * #227). The counts are the queue's own (the same ones the lists show); a count opens exactly those
 * jobs. Nothing here is ordered by an urgency of the window's making, and nothing moves.
 */
import { KINDS, ROLES, type Summary } from "../actors.ts";

defineProps<{ groups: (Summary<string> & { label: string })[] }>();
const emit = defineEmits<{ open: [group: string] }>();
const whoIn = (g: Summary<string>) => g.roles.map((r) => `${r.count} ${(r.role === "neutral" ? KINDS[r.kind].name : ROLES[r.role].name).toLowerCase()}`).join(", ");
</script>

<template>
  <ul class="actor-summary" aria-label="All jobs, by where they stand">
    <li v-for="g in groups.filter((x) => x.count > 0)" :key="g.group">
      <UButton size="sm" color="neutral" variant="ghost" class="count-chip" :data-phase="g.group" :aria-label="`${g.count} ${g.label.toLowerCase()}: ${whoIn(g)}. Show them`" @click="emit('open', g.group)">
        <b>{{ g.count }}</b> {{ g.label }}
        <span class="actor-summary-roles" aria-hidden="true"><UIcon v-for="r in g.roles.slice(0, 3)" :key="`${r.role}:${r.kind}`" :name="r.kind === 'human' ? 'i-lucide-user' : ROLES[r.role].icon" class="size-3.5" :title="whoIn(g)" /></span>
      </UButton>
    </li>
  </ul>
</template>
