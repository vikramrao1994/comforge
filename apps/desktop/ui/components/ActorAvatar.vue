<script setup lang="ts">
/**
 * Who acts, drawn (issue #227). A coding agent that was recorded has the robot's face, in its
 * runner's accent (the website's `AgentAvatar`, one source). Everything else has no face, so it is
 * never taken for one: this computer's checks and the dispatcher are a tile with the glyph of
 * their responsibility, the window's guidance and the person a round one. The shape tells the kind
 * and the glyph the role; the words beside it say both. Decorative unless `label` is given.
 * The edge of a tile takes the tone of the state's own words (the tag beside it), never a tone of its own.
 * Nothing loops: a face changes once when the recorded state does, and `still` makes it change at once.
 */
import { computed } from "vue";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import { type ActorPresentation, isObserved, ROLES, subjectOf } from "../actors.ts";
import { identity } from "../agents.ts";

const props = withDefaults(defineProps<{ actor: ActorPresentation; size?: 18 | 24 | 32 | 44 | 64; label?: string; still?: boolean; badge?: boolean }>(), {
  size: 24,
  label: undefined,
  still: false,
  badge: false,
});
// A face is a runner that was recorded (R1.3): a job state or a count of attempts alone names no one,
// and an agent nobody named is a tile like every other thing without a face.
const face = computed(() => props.actor.kind === "agent" && props.actor.clientSource === "recorded" && !!props.actor.actualClient);
const who = computed(() => identity(props.actor.actualClient));
const GLYPHS = { human: "i-lucide-user", guide: "i-lucide-info", unknown: "i-lucide-circle-help", agent: "i-lucide-bot" } as const;
const glyph = computed(() => (props.actor.kind === "unknown" && props.actor.role !== "neutral" ? ROLES[props.actor.role].icon : (GLYPHS[props.actor.kind as keyof typeof GLYPHS] ?? ROLES[props.actor.role].icon)));
</script>

<template>
  <span
    :key="subjectOf(actor.stableId)"
    class="actor-avatar"
    :data-kind="actor.kind"
    :data-unnamed="(actor.kind === 'agent' && !face) || undefined"
    :data-role="actor.role"
    :data-state="actor.state"
    :data-tone="actor.label.tone"
    :data-expression="actor.expression"
    :data-size="size"
    :data-still="still || undefined"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <AgentAvatar v-if="face" :identity="who" :size="size" :tone="badge ? actor.label.tone : null" :active="isObserved(actor)" :expression="actor.expression === 'settled' ? 'idle' : actor.expression" />
    <span v-else class="actor-tile"><UIcon :name="glyph" aria-hidden="true" /></span>
    <!-- What it does, held at its side where there is room: the role's own tool. -->
    <span v-if="face && size >= 32 && actor.role !== 'neutral'" class="actor-role"><UIcon :name="ROLES[actor.role].icon" aria-hidden="true" /></span>
  </span>
</template>
