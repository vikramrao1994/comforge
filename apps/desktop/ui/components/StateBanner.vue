<script setup lang="ts">
/**
 * What is happening, why, and what the person can do: one banner per state, at the top of the
 * screen it concerns. The tone is a border, a glyph and the words; never the colour alone. The
 * exact code stays in the details. `live` makes it a polite status region, for a banner whose
 * appearance is itself the news (a lost answer, a stale review); a banner shown on every visit is
 * not announced.
 */
import type { Tone } from "../model.ts";

defineProps<{
  tone: Tone;
  headline: string;
  why?: string | null;
  next?: string | null;
  code?: string | null;
  live?: boolean;
}>();
const icon: Record<Tone, string> = {
  ok: "i-lucide-circle-check",
  info: "i-lucide-circle-dot",
  warn: "i-lucide-triangle-alert",
  error: "i-lucide-circle-x",
  neutral: "i-lucide-info",
};
</script>

<template>
  <div class="banner" :data-tone="tone" :role="live ? 'status' : undefined">
    <UIcon :name="icon[tone]" class="glyph size-4" aria-hidden="true" />
    <div>
      <p class="headline">{{ headline }}</p>
      <p v-if="why" class="why">{{ why }}</p>
      <p v-if="next" class="next"><strong>Next:</strong> {{ next }}</p>
      <slot />
      <details v-if="code">
        <summary>Details</summary>
        <code>{{ code }}</code>
      </details>
    </div>
    <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
  </div>
</template>
