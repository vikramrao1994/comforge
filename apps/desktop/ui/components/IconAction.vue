<script setup lang="ts">
/**
 * The icon-only row action of the shared design language (the owner's design system): one glyph and one weight per action, a required accessible name that is also
 * the hover tooltip, and a glyph hidden from assistive technology. Deliberately narrow: it is the
 * trigger's look and props, never the behaviour around it (a native confirmation stays with the
 * caller). `pending` keeps focus (`aria-disabled`, activation ignored) where `disabled` would drop
 * a keyboard user's place; a row's primary action is never an icon.
 */
import { computed } from "vue";

export type IconActionKind = "delete" | "inspect" | "open-external" | "refresh";
const props = defineProps<{ action: IconActionKind; label: string; disabled?: boolean; pending?: boolean }>();
const emit = defineEmits<{ click: [MouseEvent] }>();

const ACTIONS: Record<IconActionKind, { icon: string; variant: "ghost" | "outline"; color: "neutral" | "error" }> = {
  // Destructive: the secondary weight and the error hue; the caller's native dialog confirms it.
  delete: { icon: "i-lucide-trash-2", variant: "outline", color: "error" },
  // Read-only: as quiet as an edit in a dense row.
  inspect: { icon: "i-lucide-eye", variant: "ghost", color: "neutral" },
  "open-external": { icon: "i-lucide-external-link", variant: "ghost", color: "neutral" },
  refresh: { icon: "i-lucide-refresh-cw", variant: "ghost", color: "neutral" },
};
const look = computed(() => ACTIONS[props.action]);
function click(event: MouseEvent) {
  if (props.pending || props.disabled) return;
  emit("click", event);
}
</script>

<template>
  <UButton
    square
    size="sm"
    :variant="look.variant"
    :color="look.color"
    :icon="look.icon"
    :aria-label="label"
    :title="label"
    :disabled="disabled"
    :aria-disabled="pending || undefined"
    :loading="pending"
    @click="click"
  />
</template>
