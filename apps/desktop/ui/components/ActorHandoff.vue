<script setup lang="ts">
/**
 * A recorded handoff: who passed what to whom. The sentence says all of it; the three glyphs are
 * the same thing drawn, hidden from assistive technology.
 */
import { OBJECTS, ROLES } from "../actors.ts";
import { type Handoff } from "../actorSources.ts";

defineProps<{ handoff: Handoff }>();
const glyph = (side: Handoff["from"]) => (side.kind === "human" ? "i-lucide-user" : ROLES[side.role].icon);
</script>

<template>
  <p class="actor-handoff">
    <span class="actor-handoff-glyphs" aria-hidden="true">
      <UIcon :name="glyph(handoff.from)" class="size-4" /><UIcon name="i-lucide-arrow-right" class="size-3" /><UIcon :name="OBJECTS[handoff.object.kind]" class="size-4" /><UIcon name="i-lucide-arrow-right" class="size-3" /><UIcon :name="glyph(handoff.to)" class="size-4" />
    </span>
    <span>{{ handoff.text }}</span>
  </p>
</template>
