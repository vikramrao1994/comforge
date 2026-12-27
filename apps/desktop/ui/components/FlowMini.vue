<script setup lang="ts">
/**
 * A handoff in a row (issue #227, R2): from whom, the thing, to whom, as three glyphs in the places
 * the full drawing gives them. The thing stands at the receiver, before a bar, or at its source.
 * Decorative: the row's own words say who and what. It never moves: a list is read, not watched.
 */
import "./flowMini.css";
import { computed } from "vue";
import { OBJECTS, ROLES } from "../actors.ts";
import type { FlowEnd, Handoff } from "../actorSources.ts";

const props = defineProps<{ handoff: Handoff }>();
const GLYPHS: Partial<Record<FlowEnd["kind"], string>> = { human: "i-lucide-user", guide: "i-lucide-info", agent: "i-lucide-bot" };
const glyph = (e: FlowEnd) => GLYPHS[e.kind] ?? ROLES[e.role].icon;
const at = computed(() => ({ done: "to", stopped: "bar", planned: "from", unproven: "from" })[props.handoff.status]);
</script>

<template>
  <span class="flow-mini" :data-at="at" :data-status="handoff.status" :data-way="handoff.way" :title="handoff.text" aria-hidden="true">
    <UIcon :name="glyph(handoff.from)" class="size-4" /><i /><UIcon :name="OBJECTS[handoff.object.kind]" class="size-3.5 flow-mini-thing" /><b v-if="handoff.status === 'stopped'" /><i /><UIcon :name="glyph(handoff.to)" class="size-4 flow-mini-to" />
  </span>
</template>
