<script setup lang="ts">
// /showcase moved into /workflows (#203): the workflow is its playground, and the security
// explorer, the artifact lifecycle and the case study are its deep dives. The host answers with a
// permanent redirect (public/_redirects), which keeps a link's #section; this page is for any other
// static host and for old links within this build: it forwards at once with JavaScript, keeping the
// section, and after a moment without it. It is not in the sitemap or the search.
const FORWARD: Record<string, string> = { "#policy": "#policy", "#artifacts": "#artifacts", "#case-study": "#case-study", "#cs": "#case-study" };
useSeoMeta({ title: "Showcase moved to Workflows", robots: "noindex" });
useHead({
  link: [{ rel: "canonical", href: "/workflows" }],
  meta: [{ "http-equiv": "refresh", content: "3; url=/workflows" }],
  // The router's first navigation drops the fragment before the page runs: keep it as the HTML loads.
  script: [{ innerHTML: "window.__forwardHash=location.hash", tagPosition: "head" }],
});
onMounted(() => {
  const section = (window as unknown as { __forwardHash?: string }).__forwardHash ?? "";
  navigateTo(`/workflows${FORWARD[section] ?? "#playground"}`, { replace: true });
});
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-16 sm:px-6">
    <p class="eyebrow">Moved</p>
    <h1 class="mt-3 text-3xl font-bold tracking-tight text-highlighted">The showcase is now part of Workflows.</h1>
    <ul class="mt-6 space-y-2" data-testid="showcase-moved">
      <li><NuxtLink to="/workflows#playground" class="font-semibold text-highlighted underline underline-offset-4">Step through recorded runs</NuxtLink></li>
      <li><NuxtLink to="/workflows#policy" class="font-semibold text-highlighted underline underline-offset-4">Security explorer</NuxtLink></li>
      <li><NuxtLink to="/workflows#artifacts" class="font-semibold text-highlighted underline underline-offset-4">Artifact lifecycle</NuxtLink></li>
      <li><NuxtLink to="/workflows#case-study" class="font-semibold text-highlighted underline underline-offset-4">Case study</NuxtLink></li>
    </ul>
  </div>
</template>
