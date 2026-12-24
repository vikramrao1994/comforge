<script setup lang="ts">
/**
 * One item of a list at a time (issue #223, R1): the same records, filter and choice as the list, with
 * its true place in it. It moves only when the person moves it, never after an action, and leaving
 * it gives back the list as it was. It decides nothing about the item: that is its slot's.
 */
import { nextTick, onMounted, onUnmounted, ref } from "vue";

const props = defineProps<{
  /** What the items are, for the group's name: "Findings", "Needs you". */
  name: string;
  /** Its place, from 0; null when it is not in the list any more. */
  at: number | null;
  total: number;
  /** Whether there is one before and after. */
  before: boolean;
  after: boolean;
}>();
const emit = defineEmits<{ previous: []; next: []; leave: [] }>();
const root = ref<HTMLElement | null>(null);
let scroller: Element | null = null;
let top = 0;
onMounted(() => {
  scroller = root.value?.closest(".content-scroll") ?? null;
  top = scroller?.scrollTop ?? 0;
  if (scroller) scroller.scrollTop = 0;
  root.value?.focus({ preventScroll: true });
});
onUnmounted(() => {
  const [el, was] = [scroller, top];
  void nextTick(() => {
    if (el) el.scrollTop = was;
  });
});
const go = (to: "previous" | "next") => {
  if (to === "previous" && props.before) emit("previous");
  if (to === "next" && props.after) emit("next");
};
function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const at = event.target as HTMLElement;
  // Where the arrows and Escape belong to what is being written or chosen.
  if (at.closest("input, textarea, select, [contenteditable], [role=tablist], [role=listbox], dialog")) return;
  if (event.key === "Escape") emit("leave");
  else if (event.key === "ArrowLeft") go("previous");
  else if (event.key === "ArrowRight") go("next");
  else return;
  event.preventDefault();
}
</script>

<template>
  <section ref="root" class="focus-frame" tabindex="-1" :aria-label="`${name}, one at a time`" @keydown="onKey">
    <div class="focus-bar">
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-arrow-left" @click="emit('leave')">Back to the list</UButton>
      <span class="focus-place" role="status">{{ at === null ? `${total} left` : `${at + 1} of ${total}` }}</span>
      <!-- `aria-disabled` at the ends: `disabled` would drop the keyboard's place. -->
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-chevron-left" :aria-disabled="!before || undefined" @click="go('previous')">Previous</UButton>
      <UButton size="sm" color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :aria-disabled="!after || undefined" @click="go('next')">Next</UButton>
    </div>
    <slot />
    <p class="focus-hint">← and → move, Esc goes back. Nothing moves on by itself.</p>
  </section>
</template>
