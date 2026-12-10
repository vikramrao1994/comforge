<script setup lang="ts">
// A capability's glyph (utils/capabilities.ts) at one of the icon roles. Decorative and
// aria-hidden: the heading or link beside it names the capability. It renders after mount, from
// the client icon bundle: the server HTML holds an empty box of the same size (no layout shift),
// so the homepage document stays within its first-round-trip budget instead of inlining each
// glyph's CSS (docs/contributing/website-frontend.md#icons). Without JavaScript the text is the
// same, without the decoration.
import { CAPABILITY_ICONS, type CapabilityKey, ICON_ROLE } from "~/utils/capabilities";

defineProps<{ capability: CapabilityKey; role: "section" | "feature" }>();
</script>

<template>
  <ClientOnly>
    <UIcon :name="CAPABILITY_ICONS[capability]" :class="ICON_ROLE[role]" class="shrink-0" aria-hidden="true" />
    <template #fallback>
      <span :class="ICON_ROLE[role]" class="inline-block shrink-0" aria-hidden="true" />
    </template>
  </ClientOnly>
</template>
