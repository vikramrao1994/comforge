<script setup lang="ts">
/**
 * A handoff, drawn (issue #227): who passed what to whom, and what each of them does with it. One
 * drawing for the website and Comforge Studio, as for the agent's face: the desktop window imports
 * this file by path, so nothing here may read a store, a route or a record. The line it is given
 * says what is proven (utils/verbs.ts `Line`); its verb decides everything that is seen. The thing
 * lies at the receiver only where it was passed on, before a named boundary where it was stopped, at
 * the source where it is planned or its arrival is not recorded. `plays`: the caller saw a new line
 * come while the person watched; then the thing takes its path once, and what is drawn when it ends
 * says the same without the movement. The sentence says all of it without the drawing.
 */
import "../assets/css/handoff.css";
import { computed } from "vue";
import { type Line, type Pose, PROPS, VERBS } from "../utils/verbs";
import AgentAvatar from "./AgentAvatar.vue";

const props = withDefaults(defineProps<{ line: Line; plays?: boolean; size?: 24 | 32 | 44; compact?: boolean; focus?: "from" | "to" | null }>(), {
  plays: false,
  size: 32,
  compact: false,
  // The end that the scene around it is about: its name is the strong one.
  focus: null,
});
const FACES: Partial<Record<Pose, "working" | "attentive" | "alarmed">> = { work: "working", ask: "attentive", stopped: "alarmed" };
const ends = computed(() => {
  const l = props.line;
  return (["from", "to"] as const).map((side) => {
    const e = l[side];
    const reached = side === "from" || l.status === "done";
    // An end takes its pose only once the thing got there; from an old read nobody is at work.
    const pose: Pose = l.lastRead || !reached ? "rest" : (e.pose ?? VERBS[l.verb][side]);
    const missed = reached ? null : (l.missed ?? (l.status === "unproven" ? "not confirmed" : "not reached"));
    return { side, e, pose, missed, name: missed ? `${e.who} · ${missed}` : e.who, expression: FACES[pose] ?? ("idle" as const), prop: PROPS[pose] };
  });
});
const mark = computed(() => (props.line.status === "done" && !props.line.unmarked ? VERBS[props.line.verb].mark : undefined));
/** The sentence, with the record's own reason where a stop has one. */
const said = computed(() => (props.line.boundary?.detail ? `${props.line.text} (${props.line.boundary.detail})` : props.line.text));
/** The old one goes as the new one comes: two are never on screen. */
const leaveAtOnce = (_el: Element, done: () => void) => done();
</script>

<template>
  <div class="actor-flow" :data-verb="line.verb" :data-status="line.status" :data-way="line.way" :data-size="size" :data-compact="compact || undefined" :data-last-read="line.lastRead || undefined" :data-still="!plays || undefined">
    <!-- The drawing is for the eye. The sentence below says all of it once, to everyone. -->
    <span v-for="x in ends" :key="x.side" class="flow-end" :data-end="x.side" :data-pose="x.pose" :data-at="(x.side === 'to' && !x.missed) || undefined" :data-focus="focus === x.side || undefined" :data-unreached="!!x.missed || undefined" aria-hidden="true">
      <span class="actor-avatar" :data-kind="x.e.kind" :data-role="x.e.role" :data-size="size" :data-expression="x.expression" :data-unnamed="(x.e.kind === 'agent' && !x.e.face) || undefined">
        <AgentAvatar v-if="x.e.face" :identity="x.e.face" :size="size" :active="x.pose === 'work'" :expression="x.expression" />
        <span v-else class="actor-tile"><UIcon :name="x.e.icon" /></span>
        <span class="flow-prop"><UIcon v-if="x.prop" :name="x.prop" /></span>
      </span>
      <small>{{ x.name }}</small>
    </span>
    <span class="flow-track" aria-hidden="true">
      <!-- The thing: where it is now. Its shape is the verb's, its glyph what it is. -->
      <Transition name="handoff" :css="plays" @leave="leaveAtOnce">
        <span :key="line.id" class="flow-packet" :data-kind="line.object.kind">
          <template v-if="line.verb === 'find' && line.status === 'done'"><i class="flow-sheet" /><i class="flow-sheet" /></template>
          <span class="flow-chip"><UIcon :name="line.object.icon" class="size-3.5 shrink-0" /><span>{{ line.object.label }}</span></span>
          <span v-if="mark === 'pass' || mark === 'answer'" class="flow-mark"><UIcon name="i-lucide-check" /></span>
        </span>
      </Transition>
      <!-- Where it stopped: the boundary comes down as the thing reaches it, and stays. -->
      <Transition name="state" :css="plays" @leave="leaveAtOnce">
        <span v-if="line.boundary" :key="line.id" class="flow-boundary" :data-unknown="line.boundary.unknown || undefined"><UIcon :name="line.boundary.unknown ? 'i-lucide-circle-help' : 'i-lucide-ban'" class="size-3.5 shrink-0" />{{ line.boundary.label }}</span>
      </Transition>
      <UIcon name="i-lucide-chevron-right" class="size-4 flow-arrow" />
    </span>
    <div class="flow-words" :class="{ 'sr-only': compact }">
      <p class="flow-text">{{ said }}</p>
      <slot />
    </div>
  </div>
</template>
