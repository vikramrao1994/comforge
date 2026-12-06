<script setup lang="ts">
import data from "../../../.generated/data/compare.json";
useSeoMeta({ title: "Compare", description: "How Comforge relates to OpenHands, Serena, Repomix, Continue, Aider, LangGraph and the GitHub MCP server — overlapping capabilities only, with dated sources." });
const others = data.tools.filter((t) => t.id !== "comforge");
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-12 sm:px-6">
    <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Compare</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Choose the right infrastructure.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">Most of these tools are complementary: an agent platform or a context packer can run on top of Comforge. This page compares overlapping capabilities only, from each project's own documentation.</p>
    <UAlert class="mt-6" color="neutral" variant="subtle" icon="i-lucide-info" title="How to read this" :description="data.method" />
    <p class="mt-3 text-sm text-muted">Sources read on {{ data.accessed }}. “Not documented” means we found no documentation — not that the feature is absent. Select a cell to open its source; hover for the documented scope.</p>
    <div class="mt-8"><ComparisonMatrix /></div>

    <section class="mt-12" aria-labelledby="tools">
      <h2 id="tools" class="text-2xl font-bold text-highlighted">Tool by tool</h2>
      <ul class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="t in others" :key="t.id" class="rounded-lg border border-default p-5">
          <div class="flex items-start justify-between gap-2">
            <NuxtLink :to="`/compare/${t.id}`" class="font-semibold hover:text-primary">Comforge and {{ t.name }}</NuxtLink>
            <UBadge :color="t.relationship === 'complementary' ? 'success' : 'warning'" variant="subtle" size="sm">{{ t.relationship === "complementary" ? "complementary" : "partial overlap" }}</UBadge>
          </div>
          <p class="mt-1 text-xs text-muted">{{ t.category }} · {{ t.release.version }} ({{ t.release.date }})</p>
          <p class="mt-2 text-sm text-muted">{{ t.relationshipNote }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
