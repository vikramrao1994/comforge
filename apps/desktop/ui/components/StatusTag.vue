<script setup lang="ts">
import type { Label } from "../model.ts";

defineProps<{ label: Label }>();
// The website's badge (Nuxt UI `UBadge`, as its StatusBadge uses it): a glyph and a word, so the
// status is never told by colour alone.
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
  <UBadge :color="color[label.tone]" :variant="label.tone === 'neutral' ? 'outline' : 'subtle'" :icon="icon[label.tone]">{{ label.text }}</UBadge>
</template>
