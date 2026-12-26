<script setup lang="ts">
/**
 * A handoff, drawn (issue #227, revision R1): who passed what to whom. The source is on the left,
 * the receiver on the right, and the thing passed is on the line between them: at the receiver when
 * it was passed on, before a named boundary when it was stopped, still at the source when the
 * handoff is only the lifecycle's next one. When a record brings another handoff while the person
 * watches, the thing travels the line once (motion.ts `moved`); a first look, the same handoff read
 * again, a hidden window and the first read after it came back show it where it is. Every part is
 * labelled, and the sentence says all of it without the drawing.
 */
import { computed } from "vue";
import { OBJECTS } from "../actors.ts";
import { endActor, type Handoff } from "../actorSources.ts";
import { leaveAtOnce, moved } from "../motion.ts";
import ActorAvatar from "./ActorAvatar.vue";

const props = withDefaults(defineProps<{ handoff: Handoff; size?: 24 | 32; compact?: boolean }>(), { size: 24, compact: false });
const travels = moved(() => props.handoff.id);
const from = computed(() => endActor(props.handoff.from));
const to = computed(() => endActor(props.handoff.to));
</script>

<template>
  <div class="actor-flow" :data-status="handoff.status" :data-way="handoff.way" :data-compact="compact || undefined">
    <span class="flow-end" data-end="from"><ActorAvatar :actor="from" :size="size" still /><small>{{ handoff.from.who }}</small></span>
    <span class="flow-track">
      <!-- The thing passed: where it is now. It travels only when a record moved it under the person's eyes. -->
      <Transition name="handoff" :css="travels && handoff.status !== 'planned'" @leave="leaveAtOnce">
        <span :key="handoff.id" class="flow-packet" :data-kind="handoff.object.kind"><UIcon :name="OBJECTS[handoff.object.kind]" class="size-3.5 shrink-0" aria-hidden="true" />{{ handoff.object.label }}</span>
      </Transition>
      <span v-if="handoff.boundary" class="flow-boundary"><UIcon name="i-lucide-ban" class="size-3.5 shrink-0" aria-hidden="true" />{{ handoff.boundary.label }}</span>
      <UIcon v-if="handoff.way === 'back'" name="i-lucide-rotate-ccw" class="size-3.5 flow-back" aria-hidden="true" />
    </span>
    <span class="flow-end" data-end="to" :data-at="handoff.status === 'done' || undefined"><ActorAvatar :actor="to" :size="size" still /><small>{{ handoff.to.who }}<template v-if="handoff.status !== 'done'"> · not reached</template></small></span>
    <p class="flow-text" :class="{ 'sr-only': compact }">{{ handoff.text }}<template v-if="handoff.boundary?.detail"> ({{ handoff.boundary.detail }})</template></p>
  </div>
</template>
