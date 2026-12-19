<script setup lang="ts">
/**
 * Placeholder rows with the geometry of the rows they stand for, so content replaces them without
 * a jump. Static (nothing pulses: nothing loops); the words are for assistive technology.
 */
withDefaults(defineProps<{ rows?: number; label?: string }>(), { rows: 3, label: "Reading…" });
</script>

<template>
  <div class="rows" role="status">
    <span class="sr-only">{{ label }}</span>
    <div v-for="n in rows" :key="n" class="job-row" aria-hidden="true">
      <div><span class="skeleton short" /><span class="skeleton mid" /></div>
      <div class="end"><span class="skeleton" /></div>
    </div>
  </div>
</template>
