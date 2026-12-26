<script setup lang="ts">
/** What an actor holds: the recorded thing its state is about, as a glyph and its own words. */
import { type ContextObject, OBJECTS } from "../actors.ts";

defineProps<{ object: ContextObject }>();
</script>

<template>
  <span class="actor-object" :data-kind="object.kind">
    <UIcon :name="OBJECTS[object.kind]" class="size-4 shrink-0" aria-hidden="true" />
    <span><b>{{ object.label }}</b><small v-if="object.detail">{{ object.detail }}</small></span>
  </span>
</template>
