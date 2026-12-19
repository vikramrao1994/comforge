<script setup lang="ts">
import { STATUS_LABELS } from "../../lib/compare";
defineProps<{ status: keyof typeof STATUS_LABELS; caveat?: boolean }>();
// The shared design language's pill (main.css `.pill`): a glyph and words, in the tone's hue.
const tone = { native: "ok", integration: "info", "not-documented": "neutral", "not-applicable": "neutral" } as const;
const icon = { native: "i-lucide-circle-check", integration: "i-lucide-plug", "not-documented": "i-lucide-circle-help", "not-applicable": "i-lucide-minus" } as const;
</script>

<template>
  <span class="pill" :data-tone="tone[status]"><UIcon :name="icon[status]" class="size-3.5 shrink-0" aria-hidden="true" />{{ STATUS_LABELS[status] }}<span v-if="caveat" aria-hidden="true">&thinsp;†</span></span>
</template>
