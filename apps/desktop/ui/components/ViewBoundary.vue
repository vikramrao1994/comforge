<script setup lang="ts">
/**
 * One screen's boundary (issue #214): a screen that cannot be drawn is replaced by a notice, and the
 * navigation, the status strip and every other screen stay. It is keyed by its screen in App.vue, so
 * leaving the screen clears it.
 */
import { onErrorCaptured, ref } from "vue";
import { breaksDrawing, componentName, note } from "../health.ts";
import AppNotice from "./AppNotice.vue";

const failed = ref(false);
onErrorCaptured((error, instance, info) => {
  if (!breaksDrawing(info)) return true;
  console.error(error);
  note("view", error, componentName(instance));
  failed.value = true;
  return false;
});
</script>

<template>
  <div v-if="failed">
    <h1 tabindex="-1">This screen could not be drawn</h1>
    <AppNotice tone="error">
      The rest of Studio works, and no job was changed. Try again, or open another screen. Settings › Advanced exports diagnostics.
    </AppNotice>
    <UButton icon="i-lucide-rotate-ccw" @click="failed = false">Try again</UButton>
  </div>
  <slot v-else />
</template>
