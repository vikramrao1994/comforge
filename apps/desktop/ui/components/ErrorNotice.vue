<script setup lang="ts">
import type { NativeError } from "../bridge.ts";
import AppNotice from "./AppNotice.vue";

defineProps<{ error: NativeError | null }>();
</script>

<template>
  <AppNotice v-if="error" tone="error">
    <strong>{{ error.message }}</strong>
    <details>
      <summary>Details</summary>
      <pre>{{ error.code }}
{{ JSON.stringify(error.detail, null, 2) }}</pre>
    </details>
  </AppNotice>
</template>
