<script setup lang="ts">
/**
 * A part of a long screen that is not needed for its next step: its name and what it holds now are
 * always there, the rest on request (issue #223, R1). Never for a warning, a refusal or a consent.
 */
import { ref, watch } from "vue";
import type { Label } from "../model.ts";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ id: string; title: string; note?: string; state?: Label | null; open?: boolean }>();
const shown = ref(props.open === true);
// Asked for from elsewhere: opened. The person closes it; nothing closes it under them.
watch(() => props.open, (now) => { if (now) shown.value = true; });
</script>

<template>
  <details class="fold" :open="shown" @toggle="shown = ($event.target as HTMLDetailsElement).open">
    <summary>
      <h2 :id="id" tabindex="-1">{{ title }}</h2>
      <small v-if="note">{{ note }}</small>
      <StatusTag v-if="state" :label="state" />
    </summary>
    <div class="fold-body"><slot /></div>
  </details>
</template>
