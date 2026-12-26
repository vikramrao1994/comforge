<script setup lang="ts">
/**
 * Every job in the queue, counted by where it stands, with who is at work in each group (issue
 * #227). The counts are the queue's own (the same ones the lists show); a count opens exactly those
 * jobs. Nothing here is ordered by an urgency of the window's making, and nothing moves.
 */
import type { Summary } from "../actors.ts";

defineProps<{ groups: (Summary<string> & { label: string })[] }>();
const emit = defineEmits<{ open: [group: string] }>();
/** Who is at work, by what it is: said in words, and only for the group that is at work. */
const KIND_WORDS: Record<string, [string, string]> = { agent: ["agent", "agents"], "local-engine": ["in validation", "in validation"], dispatcher: ["with the dispatcher", "with the dispatcher"], human: ["with you", "with you"], guide: ["other", "other"], unknown: ["not recorded", "not recorded"] };
const atWork = (g: Summary<string>) => {
  const by = new Map<string, number>();
  for (const r of g.roles) by.set(r.kind, (by.get(r.kind) ?? 0) + r.count);
  return [...by].map(([kind, n]) => `${n} ${KIND_WORDS[kind]?.[n === 1 ? 0 : 1] ?? kind}`).join(", ");
};
</script>

<template>
  <ul class="actor-summary" aria-label="All jobs, by where they stand">
    <li v-for="g in groups.filter((x) => x.count > 0)" :key="g.group">
      <UButton size="sm" color="neutral" variant="ghost" class="count-chip" :data-phase="g.group" :aria-label="`${g.count} ${g.label.toLowerCase()}${g.group === 'active' ? ` (${atWork(g)})` : ''}: show them`" @click="emit('open', g.group)">
        <b>{{ g.count }}</b> {{ g.label }}<small v-if="g.group === 'active'" class="actor-summary-who">{{ atWork(g) }}</small>
      </UButton>
    </li>
  </ul>
</template>
