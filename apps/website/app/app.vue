<script setup lang="ts">
const route = useRoute();
const siteUrl = useRuntimeConfig().public.siteUrl as string;
useHead(() => ({
  link: [{ rel: "canonical", href: `${siteUrl}${route.path === "/" ? "/" : route.path.replace(/\/$/, "")}` }],
  meta: [{ property: "og:url", content: `${siteUrl}${route.path}` }],
}));
useSeoMeta({ description: "Comforge: infrastructure for agents that build software — context, governance and evidence for the coding agents you already use." });
</script>

<template>
  <UApp :tooltip="{ delayDuration: 200 }">
    <a href="#main" class="skip-link rounded bg-(--ui-bg) px-3 py-2 text-sm font-medium ring-2 ring-(--ui-primary)">Skip to content</a>
    <SiteHeader />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <SiteFooter />
  </UApp>
</template>
