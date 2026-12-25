<script setup lang="ts">
/**
 * A job's recorded activity (issue #208 §3), oldest first in a bounded scrolling log: who acted,
 * what was recorded, when, which attempt; repeats summarized (feed.ts). New rows arrive once
 * (the `arrive` transition, a finite halo) and the view follows them only while the person is at
 * the end: a deliberate scroll (wheel, touch, keys) stops it, and "Jump to latest" brings it back.
 * Older rows load on request without moving what is on screen. The first read and the read after
 * a reconnect arrive without motion.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { arrivalMode, type Guide, guide, rowsOf, window as windowOf } from "../feed.ts";
import { clockTime, shortTime } from "../model.ts";
import type { DispatchEvent } from "../types.ts";

const props = defineProps<{ events: DispatchEvent[]; agent?: string | null; stale?: boolean }>();
const PAGE = 60;
const size = ref(PAGE);
const rows = computed(() => rowsOf(props.events, { agent: props.agent ?? null }));
const shown = computed(() => windowOf(rows.value, size.value));
const list = ref<HTMLElement | null>(null);
const state = ref<Guide>({ following: true, unseen: 0 });
const mode = ref<"halo" | "instant" | "none">("none");
let reconnected = false;
let lastIntent = -Infinity;

const reduced = () =>
  document.documentElement.dataset.motion === "reduce" || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
const toEnd = () => {
  if (list.value) list.value.scrollTop = list.value.scrollHeight;
};
onMounted(async () => {
  await nextTick();
  toEnd();
});
watch(
  () => props.stale,
  (now, before) => {
    if (before && !now) reconnected = true;
  },
);
watch(
  () => rows.value.length,
  async (now, before) => {
    const count = Math.max(0, now - before);
    mode.value = arrivalMode({ firstRead: before === 0, reconnected, reduced: reduced() });
    reconnected = false;
    const r = guide(state.value, { kind: "arrived", count });
    state.value = r.state;
    if (r.scroll) {
      await nextTick();
      toEnd();
    }
  },
);
/** A scroll counts as the person's only right after their own wheel, touch or key. */
function intent() {
  lastIntent = performance.now();
}
function onScroll() {
  if (!list.value || performance.now() - lastIntent > 600) return;
  const atEnd = list.value.scrollHeight - list.value.scrollTop - list.value.clientHeight < 8;
  state.value = guide(state.value, { kind: "user-scroll", atEnd }).state;
}
async function jump() {
  state.value = guide(state.value, { kind: "jump" }).state;
  await nextTick();
  toEnd();
}
async function earlier() {
  const el = list.value;
  const fromEnd = el ? el.scrollHeight - el.scrollTop : 0;
  size.value += PAGE;
  await nextTick();
  if (el) el.scrollTop = el.scrollHeight - fromEnd;
}
</script>

<template>
  <div class="feed">
    <p v-if="rows.length === 0" class="muted">No events read for this job yet.</p>
    <template v-else>
      <UButton v-if="shown.hidden" color="neutral" variant="ghost" size="xs" icon="i-lucide-chevrons-up" class="feed-earlier" @click="earlier">Show {{ Math.min(PAGE, shown.hidden) }} earlier of {{ shown.hidden }}</UButton>
      <!-- The scroller is the live log (new rows are announced politely); the list keeps its semantics. -->
      <div ref="list" class="feed-scroll" role="log" aria-live="polite" tabindex="0" aria-label="Recorded activity, oldest first" @wheel.passive="intent" @touchmove.passive="intent" @keydown="intent" @scroll.passive="onScroll">
      <TransitionGroup tag="ol" name="arrive" @leave="leaveAtOnce" class="feed-list" :class="{ 'feed-quiet': mode === 'none' }">
        <li v-for="r in shown.rows" :key="r.key" class="feed-row" :data-tone="r.tone">
          <time :datetime="r.at" :title="r.count > 1 ? `${shortTime(r.first)} to ${shortTime(r.at)}` : shortTime(r.at)">{{ clockTime(r.at) }}</time>
          <span class="feed-actor">{{ r.actor }}<template v-if="r.attempt"> · attempt {{ r.attempt }}</template></span>
          <span class="feed-text">{{ r.text }}<span v-if="r.count > 1" class="feed-count" :aria-label="`${r.count} times`">×{{ r.count }}</span></span>
        </li>
      </TransitionGroup>
      </div>
      <div class="feed-foot">
        <small class="muted">From the dispatcher's journal<template v-if="stale"> · out of date: the last read failed</template></small>
        <UButton v-if="!state.following" size="xs" color="neutral" variant="outline" icon="i-lucide-arrow-down" @click="jump">Jump to latest<template v-if="state.unseen"> · {{ state.unseen }} new</template></UButton>
      </div>
    </template>
  </div>
</template>
