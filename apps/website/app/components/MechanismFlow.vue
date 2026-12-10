<script setup lang="ts">
// A small explanatory schematic of how one capability works: a few steps, in order, as real
// text (an ordered list), never a picture of text. It explains a mechanism; it is not recorded
// output, and says so. Flat: hairlines, no shadow, no colour. On a narrow screen the steps are a
// compact list on one rule; from `sm` they are boxes joined by a drawn hairline (not text).
defineProps<{
  /** What the schematic shows, e.g. "From question to evidence". */
  caption: string;
  steps: { label: string; detail: string }[];
  /** A boundary the schematic must not be read past (e.g. integrity is not correctness). */
  note?: string;
}>();
</script>

<template>
  <figure class="min-w-0">
    <figcaption class="text-xs font-medium uppercase tracking-wide text-muted">{{ caption }} (schematic)</figcaption>
    <ol class="mt-3 grid gap-1 sm:flex sm:gap-0">
      <li v-for="s in steps" :key="s.label" class="relative min-w-0 border-l border-default py-1 pl-3 text-xs text-muted sm:flex-1 sm:rounded-md sm:border sm:px-3 sm:py-2 sm:not-first:ml-6 sm:not-first:before:absolute sm:not-first:before:top-1/2 sm:not-first:before:-left-6 sm:not-first:before:h-px sm:not-first:before:w-6 sm:not-first:before:bg-(--ui-border)">
        <strong class="block text-sm font-semibold text-highlighted">{{ s.label }}<span class="sr-only">: </span></strong>{{ s.detail }}
      </li>
    </ol>
    <p v-if="note" class="mt-2 text-xs text-muted">{{ note }}</p>
  </figure>
</template>
