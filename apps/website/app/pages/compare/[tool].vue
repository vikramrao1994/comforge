<script setup lang="ts">
import data from "../../../.generated/data/compare.json";
import { DIMENSION_LABELS } from "../../../lib/compare";

const route = useRoute();
const tool = data.tools.find((t) => t.id === route.params.tool && t.id !== "comforge");
if (!tool) throw createError({ statusCode: 404, statusMessage: "Page not found", fatal: true });
const comforge = data.tools.find((t) => t.id === "comforge")!;
useSeoMeta({ title: `Comforge and ${tool.name}`, description: `How Comforge and ${tool.name} overlap and differ, from dated primary sources.` });
const rows = tool.dimensions.map((d) => ({ dim: d, ours: comforge.dimensions.find((c) => c.dimension === d.dimension)! }));
</script>

<template>
  <div v-if="tool" class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <NuxtLink to="/compare" class="text-sm text-muted hover:text-highlighted">← All comparisons</NuxtLink>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Comforge and {{ tool.name }}</h1>
    <p class="mt-3 text-lg text-muted">{{ tool.category }}</p>
    <dl class="mt-6 grid gap-4 text-sm sm:grid-cols-4">
      <div><dt class="text-muted">Relationship</dt><dd class="font-medium">{{ tool.relationship === "complementary" ? "Complementary" : "Partial overlap" }}</dd></div>
      <div><dt class="text-muted">Release compared</dt><dd class="font-medium"><a :href="tool.release.source" class="underline underline-offset-2">{{ tool.release.version }}</a> ({{ tool.release.date }})</dd></div>
      <div><dt class="text-muted">License</dt><dd class="font-medium">{{ tool.license }}</dd></div>
      <div><dt class="text-muted">Project</dt><dd class="font-medium"><a :href="tool.homepage" class="underline underline-offset-2">Homepage</a> · <a :href="tool.repository" class="underline underline-offset-2">Repository</a></dd></div>
    </dl>
    <p class="mt-6 max-w-3xl">{{ tool.relationshipNote }}</p>

    <div class="mt-10 space-y-4">
      <section v-for="r in rows" :key="r.dim.dimension" class="rounded-lg border border-default p-5" :aria-labelledby="`dim-${r.dim.dimension}`">
        <h2 :id="`dim-${r.dim.dimension}`" class="text-lg font-semibold">{{ DIMENSION_LABELS[r.dim.dimension as keyof typeof DIMENSION_LABELS] }}</h2>
        <div class="mt-3 grid gap-6 md:grid-cols-2">
          <div>
            <p class="flex items-center gap-2 text-sm font-medium">{{ tool.name }} <StatusBadge :status="r.dim.status as never" /></p>
            <p class="mt-2 text-sm">{{ r.dim.scope }}</p>
            <p v-if="r.dim.caveat" class="mt-2 text-sm text-muted"><span class="font-medium">Caveat:</span> {{ r.dim.caveat }}</p>
            <p class="mt-2 text-xs text-muted">Source: <a :href="r.dim.source" target="_blank" rel="noopener" class="break-all underline underline-offset-2">{{ r.dim.source }}</a> ({{ r.dim.sourceVersion }})</p>
          </div>
          <div>
            <p class="flex items-center gap-2 text-sm font-medium">Comforge <StatusBadge :status="r.ours.status as never" /></p>
            <p class="mt-2 text-sm">{{ r.ours.scope }}</p>
            <p v-if="r.ours.caveat" class="mt-2 text-sm text-muted"><span class="font-medium">Caveat:</span> {{ r.ours.caveat }}</p>
            <p class="mt-2 text-xs text-muted">Source: <a :href="r.ours.source" class="break-all underline underline-offset-2">{{ r.ours.source.replace(/^https:\/\/github.com\/[^/]+\/[^/]+\/blob\/[^/]+\//, "") }}</a> ({{ r.ours.sourceVersion }})</p>
          </div>
        </div>
      </section>
    </div>
    <p class="mt-8 text-sm text-muted">Spotted an error or a newer release? Corrections to <code>apps/website/data/compare.json</code> are welcome; every row needs a primary source.</p>
  </div>
</template>
