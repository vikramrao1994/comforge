<script setup lang="ts">
/**
 * Facts as a compact group (issue #201, R11): each a glyph, a short label and the value the
 * record or the configuration holds, never inferred from the glyph. One description list, so
 * assistive technology reads label and value together; the glyph is decorative.
 */
import type { Fact } from "../execution.ts";

defineProps<{ facts: Fact[] }>();
</script>

<template>
  <dl class="fact-group">
    <div v-for="f in facts" :key="f.label" class="fact">
      <dt><UIcon :name="f.icon" class="fact-glyph" aria-hidden="true" />{{ f.label }}</dt>
      <dd>{{ f.value }}</dd>
    </div>
  </dl>
</template>
