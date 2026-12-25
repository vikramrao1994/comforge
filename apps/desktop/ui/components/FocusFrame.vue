<script setup lang="ts">
/**
 * One item of a list at a time (issue #223, R1): the same records, filter and choice as the list, with
 * its true place in it. It moves only when the person moves it, never after an action, and leaving
 * it gives back the list as it was. It decides nothing about the item: that is its slot's.
 */
import { leaveAtOnce, pace } from "../motion.ts";
import { nextTick, onBeforeUpdate, onMounted, onUnmounted, onUpdated, ref } from "vue";

const props = defineProps<{
  /** What the items are, for the group's name: "Findings", "Needs you". */
  name: string;
  /** Its place, from 0; null when it is not in the list any more. */
  at: number | null;
  total: number;
  /** Which item it is: another one is another element. */
  item: string;
  /** The item's own name, said with its place: focus stays on the button that moved. */
  title: string;
  /** The person is at something made from this item: it does not move under them. */
  still?: boolean;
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
  // The whole screen's keys while it is shown: coming back to it puts the focus on the heading.
  document.addEventListener("keydown", onKey);
});
// What had the focus may go with a change of the item: the frame takes it, never the page.
let within = false;
onBeforeUpdate(() => {
  within = root.value?.contains(document.activeElement) === true;
});
onUpdated(() => {
  if (within && document.activeElement === document.body) root.value?.focus({ preventScroll: true });
});
onUnmounted(() => {
  document.removeEventListener("keydown", onKey);
  const [el, was] = [scroller, top];
  void nextTick(() => {
    if (el) el.scrollTop = was;
  });
});
/** Where the person went, and whether they go too fast for a movement to be seen: then there is none. */
const way = ref<"previous" | "next">("next");
const rapid = ref(false);
const tooSoon = pace();
const go = (to: "previous" | "next") => {
  way.value = to;
  rapid.value = tooSoon();
  if (to === "previous" && props.before) emit("previous");
  if (to === "next" && props.after) emit("next");
};
function onKey(event: KeyboardEvent) {
  if (props.still || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const at = event.target as HTMLElement;
  if (document.querySelector("dialog[open]") || !(at === document.body || at.closest("#main"))) return;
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
  <section ref="root" class="focus-frame" tabindex="-1" :aria-label="`${name}, one at a time`">
    <div class="focus-bar">
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-arrow-left" @click="emit('leave')">Back to the list</UButton>
      <span class="sr-only" role="status">{{ at === null ? `${total} left` : `${at + 1} of ${total}` }}: {{ title }}</span>
      <span class="focus-place" aria-hidden="true">{{ at === null ? `${total} left` : `${at + 1} of ${total}` }}</span>
      <template v-if="!still">
      <!-- `aria-disabled` at the ends: `disabled` would drop the keyboard's place. -->
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-chevron-left" :aria-disabled="!before || undefined" @click="go('previous')">Previous</UButton>
      <UButton size="sm" color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :aria-disabled="!after || undefined" @click="go('next')">Next</UButton>
      </template>
    </div>
    <Transition name="step" :css="!rapid" @leave="leaveAtOnce">
      <div :key="item" class="focus-item" :data-way="way"><slot /></div>
    </Transition>
    <p v-if="!still" class="focus-hint">← and → move, Esc goes back. Nothing moves on by itself.</p>
  </section>
</template>
