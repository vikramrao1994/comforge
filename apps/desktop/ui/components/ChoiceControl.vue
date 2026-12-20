<script setup lang="ts" generic="T extends string">
/**
 * A small exclusive choice as a segmented control (issue #201): a radio group with the keyboard of
 * the ARIA pattern (one tab stop; arrows move and choose). For two to four short options; a longer
 * list is a select. Labelled by the row that holds it.
 */
import { nextTick, ref } from "vue";

const props = defineProps<{ items: { label: string; value: T }[]; modelValue: T; labelledby?: string; describedby?: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: T] }>();
const root = ref<HTMLElement | null>(null);

async function onKey(event: KeyboardEvent) {
  const at = props.items.findIndex((i) => i.value === props.modelValue);
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: props.items.length - 1 }[event.key];
  if (to === undefined || props.disabled) return;
  event.preventDefault();
  const next = props.items[(to + props.items.length) % props.items.length];
  if (!next) return;
  emit("update:modelValue", next.value);
  // Focus follows the option chosen, even while its save is in flight (the checked one may still
  // be the old value until the native side answers).
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>('[role="radio"]')[(to + props.items.length) % props.items.length]?.focus();
}
</script>

<template>
  <div ref="root" class="choice" role="radiogroup" :aria-labelledby="labelledby" :aria-describedby="describedby" @keydown="onKey">
    <button
      v-for="(item, index) in items"
      :key="item.value"
      type="button"
      role="radio"
      class="choice-option"
      :aria-checked="item.value === modelValue"
      :tabindex="item.value === modelValue || (index === 0 && !items.some((i) => i.value === modelValue)) ? 0 : -1"
      :disabled="disabled"
      @click="item.value !== modelValue && emit('update:modelValue', item.value)"
    >
      {{ item.label }}
    </button>
  </div>
</template>
