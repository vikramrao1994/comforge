<script setup lang="ts">
/**
 * A lifecycle as a lane of equal boxes (issue #201, R11), shared by a job's execution and a
 * repository's workflow: each box one glyph (or the recorded agent's face), a short name and one
 * state or count. The boxes are one ordered list of tabs (one tab stop; arrows, Home, End) over
 * the caller's panel, so the lane is its own linear view for assistive technology; it wraps to
 * four columns and then to one in a narrow sheet. Selection (a ring) is kept apart from state
 * (the box's tone, and its words).
 */
import { nextTick, ref, watch } from "vue";
import { leaveAtOnce, moved, settling } from "../motion.ts";
import { type AgentIdentity, expressionOf } from "../agents.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";

export interface LaneItem {
  id: string;
  short: string;
  icon: string;
  /** The state's tone key (as `data-state`): done, current, waiting-you, failed, … */
  state: string;
  /** The state or count, in words. */
  status: string;
  /** A recorded agent, shown in place of the glyph. */
  agent?: AgentIdentity | null;
  agentActive?: boolean;
  /** Words only assistive technology needs (where the job is). */
  hint?: string;
}

/** A state is told by its words and a glyph, never by colour alone (the glyphs of StatusTag). */
const STATE_GLYPHS: Record<string, string> = {
  done: "i-lucide-circle-check",
  current: "i-lucide-circle-dot",
  busy: "i-lucide-circle-dot",
  "waiting-you": "i-lucide-triangle-alert",
  failed: "i-lucide-circle-x",
  blocked: "i-lucide-circle-x",
  uncertain: "i-lucide-circle-help",
  stale: "i-lucide-circle-help",
  unknown: "i-lucide-circle-help",
};

/** A stop, an unknown and what a load brings are simply there (StatusTag). */
const PLAIN = new Set(["waiting-you", "failed", "blocked", "uncertain", "stale", "unknown", "stopped"]);
const loading = settling();
// `at`: the stage the job is at, where the lane is one job's. When a record moves the job on while
// the person watches, a bar comes into its stage from the one before (from the one after, when a
// failure sent it back). The words and the ring say the same without it.
const props = defineProps<{ items: LaneItem[]; selected: string; label: string; idPrefix: string; panelId: string; at?: string | null }>();
const travelled = moved(() => props.at ?? null);
const way = ref<"forward" | "back">("forward");
watch(
  () => props.at,
  (now, was) => {
    const ids = props.items.map((i) => i.id);
    way.value = was && now && ids.indexOf(now) < ids.indexOf(was) ? "back" : "forward";
  },
  { flush: "sync" },
);
const emit = defineEmits<{ select: [id: string] }>();

async function onKey(event: KeyboardEvent) {
  const ids = props.items.map((i) => i.id);
  const at = ids.indexOf(props.selected);
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: ids.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  const next = ids[(to + ids.length) % ids.length] as string;
  emit("select", next);
  await nextTick();
  document.getElementById(`${props.idPrefix}-${next}`)?.focus();
}
</script>

<template>
  <ol class="lane" role="tablist" :aria-label="label" :data-count="items.length" @keydown="onKey">
    <li v-for="item in items" :key="item.id" role="presentation" class="lane-item" :data-state="item.state" :data-at="item.id === at || undefined">
      <Transition name="handoff" :css="travelled" @leave="leaveAtOnce"><span v-if="item.id === at" :key="item.id" class="lane-packet" :data-way="way" aria-hidden="true" /></Transition>
      <button
        :id="`${idPrefix}-${item.id}`"
        type="button"
        role="tab"
        class="lane-node"
        :aria-selected="selected === item.id"
        :aria-controls="panelId"
        :tabindex="selected === item.id ? 0 : -1"
        @click="emit('select', item.id)"
      >
        <AgentAvatar v-if="item.agent" :identity="item.agent" :size="24" :active="item.agentActive" :expression="expressionOf(item.state)" />
        <UIcon v-else :name="item.icon" class="lane-glyph" aria-hidden="true" />
        <span class="lane-name">{{ item.short }}</span>
        <!-- The words change in place, only when they change (the shared "state" transition). -->
        <Transition name="state" :css="!PLAIN.has(item.state) && !loading()" @leave="leaveAtOnce">
          <span :key="item.status" class="lane-status"><UIcon v-if="STATE_GLYPHS[item.state]" :name="STATE_GLYPHS[item.state] ?? ''" class="lane-state" aria-hidden="true" />{{ item.status }}<span v-if="item.hint" class="sr-only">, {{ item.hint }}</span></span>
        </Transition>
      </button>
    </li>
  </ol>
</template>
