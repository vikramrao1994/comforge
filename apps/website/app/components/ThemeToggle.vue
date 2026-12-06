<script setup lang="ts">
const mode = useColorMode();
const dark = computed(() => mode.value === "dark");
const label = computed(() => (dark.value ? "Switch to light theme" : "Switch to dark theme"));
function toggle() {
  mode.preference = dark.value ? "light" : "dark";
}
</script>

<template>
  <ClientOnly>
    <UButton
      :icon="dark ? 'i-lucide-sun' : 'i-lucide-moon'"
      color="neutral"
      variant="ghost"
      :aria-label="label"
      :aria-pressed="dark"
      data-testid="theme-toggle"
      @click="toggle"
    />
    <template #fallback>
      <span class="inline-block size-8" aria-hidden="true" />
    </template>
  </ClientOnly>
</template>
