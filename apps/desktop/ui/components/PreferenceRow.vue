<script setup lang="ts">
/**
 * One preference on one row (issue #201): its label, an optional one-line description, and its
 * control at the end, aligned with every other row's. A boolean is a switch (`role="switch"`,
 * named by its label, described by its description, the whole label clickable); any other control
 * goes in the slot. Rows sit in a `.pref-group`, separated by hairlines, each at least 44 px tall.
 * The switch shows what the native side saved: while a save is in flight it is busy, not flipped.
 */
import { useId } from "vue";

// `modelValue` absent means "not a switch": Vue casts an absent boolean prop to false, so its
// default is stated as undefined.
const props = withDefaults(defineProps<{ label: string; description?: string; modelValue?: boolean; busy?: boolean; disabled?: boolean }>(), {
  description: undefined,
  modelValue: undefined,
});
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
const id = useId();
function toggle() {
  if (props.busy || props.disabled) return;
  emit("update:modelValue", !props.modelValue);
}
</script>

<template>
  <div class="pref-row" :data-busy="busy || undefined">
    <div class="pref-text">
      <label v-if="modelValue !== undefined" :for="`${id}-switch`" class="pref-label">{{ label }}</label>
      <span v-else :id="`${id}-label`" class="pref-label">{{ label }}</span>
      <span v-if="description" :id="`${id}-description`" class="pref-description">{{ description }}</span>
    </div>
    <div class="pref-control">
      <button
        v-if="modelValue !== undefined"
        :id="`${id}-switch`"
        type="button"
        role="switch"
        class="switch"
        :aria-checked="modelValue"
        :aria-describedby="description ? `${id}-description` : undefined"
        :aria-busy="busy || undefined"
        :disabled="disabled"
        @click="toggle"
      >
        <span class="switch-thumb" aria-hidden="true" />
      </button>
      <slot v-else :labelledby="`${id}-label`" :describedby="description ? `${id}-description` : undefined" />
    </div>
  </div>
</template>
