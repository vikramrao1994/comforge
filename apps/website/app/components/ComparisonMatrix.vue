<script setup lang="ts">
import data from "../../.generated/data/compare.json";
import { DIMENSION_LABELS, DIMENSIONS } from "../../lib/compare";

const tools = data.tools;
const cell = (toolId: string, dim: string) => tools.find((t) => t.id === toolId)?.dimensions.find((d) => d.dimension === dim);
</script>

<template>
  <div class="overflow-x-auto rounded-lg border border-default" data-testid="comparison-matrix">
    <table class="w-full min-w-[56rem] text-sm">
      <caption class="sr-only">Documented support for six capabilities across Comforge and comparable tools; each cell links to its source</caption>
      <thead>
        <tr class="border-b border-default bg-elevated text-left">
          <th scope="col" class="sticky left-0 bg-elevated px-3 py-2">Capability</th>
          <th v-for="t in tools" :key="t.id" scope="col" class="px-3 py-2">
            <NuxtLink v-if="t.id !== 'comforge'" :to="`/compare/${t.id}`" class="hover:text-primary">{{ t.name }}</NuxtLink>
            <span v-else>{{ t.name }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="dim in DIMENSIONS" :key="dim" class="border-b border-default align-top">
          <th scope="row" class="sticky left-0 bg-default px-3 py-3 text-left font-medium">{{ DIMENSION_LABELS[dim] }}</th>
          <td v-for="t in tools" :key="t.id" class="px-3 py-3">
            <template v-if="cell(t.id, dim)">
              <a :href="cell(t.id, dim)!.source" target="_blank" rel="noopener" class="inline-block rounded focus-visible:outline-2 focus-visible:outline-(--ui-primary)" :title="cell(t.id, dim)!.scope" :aria-label="`${t.name}, ${DIMENSION_LABELS[dim]}: ${cell(t.id, dim)!.status.replace('-', ' ')}${cell(t.id, dim)!.caveat ? ', with a caveat' : ''}. Source`">
                <StatusBadge :status="cell(t.id, dim)!.status as never" :caveat="Boolean(cell(t.id, dim)!.caveat)" />
              </a>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
    <p class="border-t border-default px-3 py-2 text-xs text-muted">† The source documents a limit on this capability (for example, a control that guides rather than blocks). Open the tool's page for the caveat.</p>
  </div>
</template>
