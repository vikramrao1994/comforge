<script setup lang="ts">
/**
 * A handoff, drawn (issue #227, R1 and R2): who passed what to whom, and what each of them does with
 * it. The handoff's verb (actorSources.ts `VERBS`) decides everything that is seen: the shape of the
 * thing, where it lies on the line, the path it comes in by and what its two ends hold. It lies at
 * the receiver only where the record proves that it was passed on; before a named boundary where it
 * was stopped; at the source where it is planned, or where a step is recorded and its arrival is
 * not. When a record brings another handoff while the person watches, the thing takes its path once
 * (motion.ts `moved`), and what is drawn when it ends says the same without the movement. Every part
 * is labelled, and the sentence says all of it without the drawing.
 */
import "./handoff.css";
import { computed, shallowRef, watch } from "vue";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import { OBJECTS, ROLES } from "../actors.ts";
import { type FlowEnd, type Handoff, type Pose, PROPS, VERBS } from "../actorSources.ts";
import { identity } from "../agents.ts";
import { leaveAtOnce, moved } from "../motion.ts";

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
const FACES: Partial<Record<Pose, "working" | "attentive" | "alarmed">> = { work: "working", ask: "attentive", stopped: "alarmed" };
const ends = computed(() => {
  const h = props.handoff;
  return (["from", "to"] as const).map((side) => {
    const e = h[side];
    // An end takes its pose only once the thing got there; from an old read nobody is at work.
    const pose: Pose = h.lastRead || (side === "to" && h.status !== "done") ? "rest" : (e.pose ?? VERBS[h.verb][side]);
    const missed = side === "to" && h.status !== "done" ? (h.missed ?? (h.status === "unproven" ? "not confirmed" : "not reached")) : null;
    return { side, e, pose, missed, face: e.kind === "agent" && e.client ? identity(e.client) : null, expression: FACES[pose] ?? ("idle" as const), glyph: GLYPHS[e.kind] ?? ROLES[e.role].icon, prop: PROPS[pose] };
  });
});
const mark = computed(() => (props.handoff.status === "done" && !props.handoff.unmarked ? VERBS[props.handoff.verb].mark : undefined));
</script>

<template>
  <div class="actor-flow" :data-verb="handoff.verb" :data-status="handoff.status" :data-way="handoff.way" :data-size="size" :data-compact="compact || undefined" :data-last-read="handoff.lastRead || undefined" :data-still="!plays || undefined">
    <!-- The drawing is for the eye. The sentence below says all of it once, to everyone. -->
    <span v-for="x in ends" :key="x.side" class="flow-end" :data-end="x.side" :data-pose="x.pose" :data-at="(x.side === 'to' && !x.missed) || undefined" :data-focus="focus === x.side || undefined" :data-unreached="!!x.missed || undefined" aria-hidden="true">
      <span class="actor-avatar" :data-kind="x.e.kind" :data-role="x.e.role" :data-size="size" :data-expression="x.expression" :data-unnamed="(x.e.kind === 'agent' && !x.face) || undefined">
        <AgentAvatar v-if="x.face" :identity="x.face" :size="size" :active="x.pose === 'work'" :expression="x.expression" />
        <span v-else class="actor-tile"><UIcon :name="x.glyph" /></span>
        <span class="flow-prop"><UIcon v-if="x.prop" :name="x.prop" /></span>
      </span>
      <small>{{ x.e.who }}<template v-if="x.missed"> · {{ x.missed }}</template></small>
    </span>
    <span class="flow-track" aria-hidden="true">
      <!-- The thing: where it is now. Its shape is the verb's, its glyph what it is. -->
      <Transition name="handoff" :css="plays" @leave="leaveAtOnce">
        <span :key="handoff.id" class="flow-packet" :data-kind="handoff.object.kind">
          <template v-if="handoff.verb === 'find' && handoff.status === 'done'"><i class="flow-sheet" /><i class="flow-sheet" /></template>
          <span class="flow-chip"><UIcon :name="handoff.way === 'back' ? 'i-lucide-rotate-ccw' : OBJECTS[handoff.object.kind]" class="size-3.5 shrink-0" /><span>{{ handoff.object.label }}</span></span>
          <span v-if="mark === 'pass' || mark === 'answer'" class="flow-mark"><UIcon name="i-lucide-check" /></span>
        </span>
      </Transition>
      <!-- Where it stopped: the boundary comes down as the thing reaches it, and stays. -->
      <Transition name="state" :css="plays" @leave="leaveAtOnce">
        <span v-if="handoff.boundary" :key="handoff.id" class="flow-boundary" :data-unknown="handoff.boundary.unknown || undefined"><UIcon :name="handoff.boundary.unknown ? 'i-lucide-circle-help' : 'i-lucide-ban'" class="size-3.5 shrink-0" />{{ handoff.boundary.label }}</span>
      </Transition>
      <UIcon name="i-lucide-chevron-right" class="size-4 flow-arrow" />
    </span>
    <div class="flow-words" :class="{ 'sr-only': compact }">
      <p class="flow-text">{{ handoff.text }}<template v-if="handoff.boundary?.detail"> ({{ handoff.boundary.detail }})</template></p>
      <slot />
    </div>
  </div>
</template>
