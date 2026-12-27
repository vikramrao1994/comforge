<script setup lang="ts">
/**
 * A handoff of the window's records (actorSources.ts), as the one drawing it shares with the website
 * (apps/website/app/components/HandoffLine.vue, #227 R3). This file says what a record looks like and
 * when it may move; the shape, the path and the poses are the drawing's.
 */
import { computed, shallowRef, watch } from "vue";
import HandoffLine from "../../../website/app/components/HandoffLine.vue";
import type { Line, LineEnd } from "../../../website/app/utils/verbs.ts";
import { OBJECTS, ROLES } from "../actors.ts";
import type { FlowEnd, Handoff } from "../actorSources.ts";
import { identity } from "../agents.ts";
import { moved } from "../motion.ts";

const props = withDefaults(defineProps<{ handoff: Handoff; size?: 24 | 32 | 44; compact?: boolean; focus?: "from" | "to" | null }>(), {
  size: 32,
  compact: false,
  // The end that is the scene's own actor: its name is the strong one.
  focus: null,
});
const travels = moved(() => props.handoff.id);
/** The handoff whose read grew old or came back: that is no step of it, so its poses are simply there. */
const reread = shallowRef<string | null>(null);
watch(
  () => props.handoff.lastRead,
  () => {
    reread.value = props.handoff.id;
  },
  { flush: "sync" },
);
/** Something moves only for a step that is recorded: not a plan, not a relation, not an old read. */
const plays = computed(() => travels.value && reread.value !== props.handoff.id && !props.handoff.lastRead && !["hold", "relate"].includes(props.handoff.verb));

const GLYPHS: Partial<Record<FlowEnd["kind"], string>> = { human: "i-lucide-user", guide: "i-lucide-info", agent: "i-lucide-bot" };
const endOf = (e: FlowEnd): LineEnd => ({ who: e.who, kind: e.kind, role: e.role, icon: GLYPHS[e.kind] ?? ROLES[e.role].icon, face: e.kind === "agent" && e.client ? identity(e.client) : null, pose: e.pose });
const line = computed<Line>(() => {
  const h = props.handoff;
  return {
    id: h.id,
    verb: h.verb,
    status: h.status,
    way: h.way,
    from: endOf(h.from),
    to: endOf(h.to),
    object: { label: h.object.label, kind: h.object.kind, icon: h.way === "back" ? "i-lucide-rotate-ccw" : OBJECTS[h.object.kind] },
    unmarked: h.unmarked,
    boundary: h.boundary,
    missed: h.missed,
    lastRead: h.lastRead,
    text: h.text,
  };
});
</script>

<template>
  <HandoffLine :line="line" :plays="plays" :size="size" :compact="compact" :focus="focus"><slot /></HandoffLine>
</template>
