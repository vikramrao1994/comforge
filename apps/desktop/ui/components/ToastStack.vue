<script setup lang="ts">
/**
 * The one toast container (feedback.ts owns what is in it). Bottom right, at most three, newest
 * last. A toast never takes focus; hovering or focusing it holds it; an error stays until it is
 * dismissed. Assistive technology hears each new message once: errors in an assertive region,
 * the rest in a polite one, separate from the visual list so a coalesced repeat is not re-read.
 */
import { leaveAtOnce } from "../motion.ts";
import { ref, watch } from "vue";
import type { Target } from "../activity.ts";
import { type Toast, useFeedback } from "../feedback.ts";
import { useDispatcher } from "../store.ts";

const feedback = useFeedback();
const store = useDispatcher();
const polite = ref("");
const assertive = ref("");
const said = new Map<string, string>();

watch(
  () => feedback.toasts.map((t) => [t.id, t.title, t.detail, t.tone] as const),
  (now) => {
    for (const [id, title, detail, tone] of now) {
      const words = `${title}${detail ? `. ${detail}` : ""}`;
      if (said.get(id) === words) continue;
      said.set(id, words);
      if (tone === "error") assertive.value = words;
      else polite.value = words;
    }
    for (const id of [...said.keys()]) if (!now.some(([n]) => n === id)) said.delete(id);
  },
  { deep: true },
);

const glyph: Record<Toast["tone"], string> = {
  ok: "i-lucide-circle-check",
  info: "i-lucide-info",
  warn: "i-lucide-triangle-alert",
  error: "i-lucide-circle-x",
};
function open(t: Toast, target: Target) {
  feedback.dismiss(t.id);
  store.go(target);
}
</script>

<template>
  <div class="toast-region">
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ polite }}</div>
    <div class="sr-only" aria-live="assertive" aria-atomic="true">{{ assertive }}</div>
    <TransitionGroup name="list" tag="ol" class="toast-list" @leave="leaveAtOnce" aria-label="Notifications">
      <li
        v-for="t in feedback.toasts"
        :key="t.id"
        class="toast"
        :data-tone="t.tone"
        @mouseenter="feedback.hold(t.id)"
        @mouseleave="feedback.release(t.id)"
        @focusin="feedback.hold(t.id)"
        @focusout="feedback.release(t.id)"
      >
        <UIcon :name="t.pending ? 'i-lucide-loader-circle' : glyph[t.tone]" class="toast-glyph" aria-hidden="true" />
        <div class="toast-words">
          <p class="toast-title">{{ t.title }}<span v-if="t.count > 1" class="toast-count"> ×{{ t.count }}</span></p>
          <p v-if="t.detail" class="toast-detail">{{ t.detail }}</p>
          <UButton v-if="t.action" size="xs" color="neutral" variant="link" class="toast-action" @click="open(t, t.action.target)">{{ t.action.label }}</UButton>
        </div>
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="`Dismiss: ${t.title}`" title="Dismiss" @click="feedback.dismiss(t.id)" />
      </li>
    </TransitionGroup>
  </div>
</template>
