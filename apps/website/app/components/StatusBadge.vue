<script setup lang="ts">
import { STATUS_LABELS } from "../../lib/compare";
defineProps<{ status: keyof typeof STATUS_LABELS; caveat?: boolean }>();
const color = { native: "success", integration: "info", "not-documented": "neutral", "not-applicable": "neutral" } as const;
const icon = { native: "i-lucide-circle-check", integration: "i-lucide-plug", "not-documented": "i-lucide-circle-help", "not-applicable": "i-lucide-minus" } as const;
</script>

<template>
  <UBadge :color="color[status]" :variant="status === 'not-applicable' ? 'outline' : 'subtle'" :icon="icon[status]">{{ STATUS_LABELS[status] }}<span v-if="caveat" aria-hidden="true">&thinsp;†</span></UBadge>
</template>
