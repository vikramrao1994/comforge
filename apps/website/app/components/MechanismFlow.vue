<script setup lang="ts">
// A small explanatory schematic of how a mechanism works: a few steps, in order, as real text (an
// ordered list), never a picture of text. It explains a mechanism; it is not recorded output, and
// says so. Flat: hairlines, no shadow, no colour. On a narrow screen the steps are a compact list
// on one rule; from `sm` they are boxes joined by a drawn hairline (not text). A longer sequence
// (more than four steps: the homepage's lifecycle) is numbered and wraps into a grid of boxes,
// joined into one row only from `xl`, so no box becomes too narrow to read.
const props = defineProps<{
  /** What the schematic shows, e.g. "From question to evidence". */
  caption: string;
  steps: { label: string; detail: string }[];
  /** A boundary the schematic must not be read past (e.g. integrity is not correctness). */
  note?: string;
}>();
const long = computed(() => props.steps.length > 4);
</script>

<template>
  <figure class="min-w-0">
    <figcaption class="text-xs font-medium uppercase tracking-wide text-muted">{{ caption }} (schematic)</figcaption>
    <ol class="mt-3 grid gap-1" :class="long ? 'sm:grid-cols-2 sm:gap-3 lg:grid-cols-4 xl:flex xl:gap-0' : 'sm:flex sm:gap-0'">
      <li v-for="(s, i) in steps" :key="s.label" class="relative min-w-0 border-l border-default py-1 pl-3 text-xs text-muted sm:rounded-(--radius-group) sm:border sm:px-3 sm:py-2" :class="long ? 'xl:flex-1 xl:not-first:ml-4 xl:not-first:before:absolute xl:not-first:before:top-1/2 xl:not-first:before:-left-4 xl:not-first:before:h-px xl:not-first:before:w-4 xl:not-first:before:bg-(--ui-border)' : 'sm:flex-1 sm:not-first:ml-6 sm:not-first:before:absolute sm:not-first:before:top-1/2 sm:not-first:before:-left-6 sm:not-first:before:h-px sm:not-first:before:w-6 sm:not-first:before:bg-(--ui-border)'">
        <span v-if="long" class="font-mono text-[0.6875rem] text-toned" aria-hidden="true">0{{ i + 1 }}</span>
        <strong class="block text-sm font-semibold text-highlighted">{{ s.label }}<span class="sr-only">: </span></strong>{{ s.detail }}
      </li>
    </ol>
    <p v-if="note" class="mt-2 text-xs text-muted">{{ note }}</p>
  </figure>
</template>
