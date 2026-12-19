<script setup lang="ts">
import type { Label } from "../model.ts";

defineProps<{ label: Label }>();
// The website's badge (Nuxt UI `UBadge`, as its StatusBadge uses it): a glyph and a word, so the
// status is never told by colour alone. Keyed on its words, inside the website's shared
// `<Transition name="state">`: it moves only when the status really changed, never on a refresh
// that read the same thing (the same key keeps the same element).
const color = { ok: "success", info: "info", warn: "warning", error: "error", neutral: "neutral" } as const;
const icon = {
  ok: "i-lucide-circle-check",
  info: "i-lucide-circle-dot",
  warn: "i-lucide-triangle-alert",
  error: "i-lucide-circle-x",
  neutral: "i-lucide-circle",
} as const;
</script>

<template>
  <Transition name="state" mode="out-in">
    <UBadge :key="`${label.tone}:${label.text}`" :data-status="label.text" :color="color[label.tone]" :variant="label.tone === 'neutral' ? 'outline' : 'subtle'" :icon="icon[label.tone]">{{ label.text }}</UBadge>
  </Transition>
</template>
