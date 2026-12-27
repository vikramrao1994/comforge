<script setup lang="ts">
/**
 * One block with the one thing to do next (issue #223, R1): what it is, why, and one solid button.
 * Anything else it offers is quiet. A button that cannot be pressed says why; what is out of date
 * says so. `quiet` draws its action as a secondary one, where the person is already at another task.
 */
import type { ActorPresentation } from "../actors.ts";
import { type Block, ROLE_WORDS, STATES } from "../blocks.ts";
import ActorAvatar from "./ActorAvatar.vue";

// `actor`: who the step is about, drawn beside it; the words already say what and why.
defineProps<{ block: Block; quiet?: boolean; count?: string; actor?: ActorPresentation | null }>();
const emit = defineEmits<{ act: [commandId: string] }>();
</script>

<template>
  <section class="next-step" :data-tone="STATES[block.state].tone" :data-role="block.role" :data-state="block.state" :aria-labelledby="`step-${block.id}`">
    <ActorAvatar v-if="actor" :actor="actor" :size="44" still />
    <div>
      <p class="next-kicker"><UIcon :name="STATES[block.state].icon" class="size-4" aria-hidden="true" />{{ ROLE_WORDS[block.role] }}<template v-if="count"> · {{ count }}</template></p>
      <h2 :id="`step-${block.id}`" tabindex="-1">{{ block.label }}</h2>
      <p v-if="block.detail">{{ block.detail }}</p>
      <p v-if="block.staleReason" class="next-stale"><UIcon :name="STATES.stale.icon" class="size-4" aria-hidden="true" />{{ block.staleReason }}</p>
      <p v-if="block.primaryAction?.availability === 'unavailable' && block.primaryAction.reason" class="next-note">{{ block.primaryAction.reason }}</p>
      <p v-else-if="block.primaryAction?.consequence" class="next-note">{{ block.primaryAction.consequence }}</p>
    </div>
    <div v-if="block.primaryAction || block.secondaryActions?.length" class="next-actions">
      <UButton
        v-for="a in block.secondaryActions ?? []"
        :key="a.commandId"
        color="neutral"
        variant="ghost"
        :icon="a.icon"
        :loading="a.pending"
        :disabled="a.availability === 'unavailable' || a.pending"
        :title="a.reason"
        @click="emit('act', a.commandId)"
      >{{ a.label }}</UButton>
      <UButton
        v-if="block.primaryAction"
        :color="quiet ? 'neutral' : 'primary'"
        :variant="quiet ? 'outline' : 'solid'"
        :icon="block.primaryAction.icon"
        :loading="block.primaryAction.pending"
        :disabled="block.primaryAction.availability === 'unavailable' || block.primaryAction.pending"
        :aria-describedby="`step-${block.id}`"
        data-primary
        @click="emit('act', block.primaryAction.commandId)"
      >{{ block.primaryAction.label }}</UButton>
    </div>
  </section>
</template>
