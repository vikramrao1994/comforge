<script setup lang="ts">
// The website's alert (Nuxt UI `UAlert`), with the words in its description slot. An error is
// announced; a plain notice is not.
defineProps<{ tone?: "error" | "warn" }>();
</script>

<template>
  <UAlert
    class="my-3"
    variant="subtle"
    :color="tone === 'error' ? 'error' : tone === 'warn' ? 'warning' : 'neutral'"
    :icon="tone === 'error' ? 'i-lucide-circle-x' : tone === 'warn' ? 'i-lucide-triangle-alert' : 'i-lucide-info'"
    :role="tone === 'error' ? 'alert' : 'status'"
  >
    <template #description><slot /></template>
  </UAlert>
</template>
