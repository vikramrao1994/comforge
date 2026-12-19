<script setup lang="ts">
/** An empty, unknown or not-yet-read state, said in words, with the action that changes it. */
withDefaults(defineProps<{ title: string; body?: string; icon?: string }>(), { body: "", icon: "i-lucide-inbox" });
</script>

<template>
  <div class="empty">
    <UIcon :name="icon" class="size-5 text-muted" aria-hidden="true" />
    <div>
      <p class="title">{{ title }}</p>
      <p v-if="body" class="body">{{ body }}</p>
      <div v-if="$slots.default" class="bar"><slot /></div>
    </div>
  </div>
</template>
