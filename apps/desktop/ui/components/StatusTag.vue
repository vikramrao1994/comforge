<script setup lang="ts">
import type { Label } from "../model.ts";

defineProps<{ label: Label }>();
// The shared design language's badge, as a pill (styles.css `.pill`): a glyph and words in the
// tone's hue, so the status is never told by colour alone. Keyed on its words, inside the
// website's shared `<Transition name="state">`: it moves only when the status really changed,
// never on a refresh that read the same thing (the same key keeps the same element).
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
    <span :key="`${label.tone}:${label.text}`" class="pill" :data-tone="label.tone" :data-status="label.text">
      <UIcon :name="icon[label.tone]" class="size-3.5 shrink-0" aria-hidden="true" />{{ label.text }}
    </span>
  </Transition>
</template>
