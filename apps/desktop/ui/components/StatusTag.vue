<script setup lang="ts">
import { STATES } from "../blocks.ts";
import type { Label } from "../model.ts";
import { leaveAtOnce, settling } from "../motion.ts";

// `still`: changes at once, for a verdict that must never be seen beside the one before it (the
// viewer's badge, issue #208).
defineProps<{ label: Label; still?: boolean }>();
const loading = settling();
/** A stop, a warning and what a load brings are simply there: only good news settles in. */
const plain = (l: Label) => l.tone === "error" || l.tone === "warn" || loading();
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
// A known state has a glyph of its own (blocks.ts); a plain fact keeps its tone's.
const glyph = (l: Label) => (l.state ? STATES[l.state].icon : icon[l.tone]);
</script>

<template>
  <span v-if="still" class="pill" :data-tone="label.tone" :data-status="label.text">
    <UIcon :name="glyph(label)" class="size-3.5 shrink-0" aria-hidden="true" />{{ label.text }}
  </span>
  <Transition v-else name="state" :css="!plain(label)" @leave="leaveAtOnce">
    <span :key="`${label.tone}:${label.text}`" class="pill" :data-tone="label.tone" :data-status="label.text">
      <UIcon :name="glyph(label)" class="size-3.5 shrink-0" aria-hidden="true" />{{ label.text }}
    </span>
  </Transition>
</template>
