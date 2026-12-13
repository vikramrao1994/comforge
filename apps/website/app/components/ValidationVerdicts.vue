<script setup lang="ts">
// The three validation outcomes at a glance, server-rendered: for one language, each recorded
// fixture's import edges as a small graph and the verdict the published @comforge/validation
// gave it at build time (lib/validationDemo.ts). Read-only; ValidationDemo below is where a
// reader picks a language and a case.
import data from "../../.generated/data/validation.json";
import { ICON_ROLE } from "~/utils/capabilities";

const language = data.languages.find((l) => l.status === "published")?.id ?? "typescript";
const cases = ["allowed", "forbidden", "incomplete"]
  .map((k) => data.cases.find((c) => c.language === language && c.kind === k))
  .filter((c) => c !== undefined);
const tone: Record<string, { cls: string; icon: string }> = {
  pass: { cls: "text-success", icon: "i-lucide-circle-check" },
  fail: { cls: "text-error", icon: "i-lucide-circle-x" },
  incomplete: { cls: "text-warning", icon: "i-lucide-circle-help" },
};
const node = "max-w-full truncate rounded border border-default bg-default px-2 py-1 font-mono text-xs text-highlighted";
</script>

<template>
  <figure data-testid="validation-verdicts">
    <ol class="grid gap-3 lg:grid-cols-3">
      <li v-for="c in cases" :key="c.id" class="rounded-md border border-default bg-default p-4">
        <p class="font-mono text-[0.6875rem] uppercase tracking-wide text-toned">{{ c.label }}</p>
        <ul class="mt-3 space-y-2">
          <li v-for="e in c.edges" :key="e.line" class="flex flex-wrap items-center gap-1.5">
            <span :class="node">{{ c.source.file }}</span>
            <span class="flex items-center gap-1 text-xs" :class="e.resolution === 'unresolved' ? 'text-warning' : c.outcome === 'fail' ? 'text-error' : 'text-muted'">
              <UIcon name="i-lucide-arrow-right" :class="ICON_ROLE.functional" aria-hidden="true" />{{ e.kind }}
            </span>
            <span :class="[node, e.to ? '' : 'border-dashed text-warning']">{{ e.to ?? `${e.specifier} (unresolved)` }}</span>
          </li>
        </ul>
        <p class="mt-3 flex items-center gap-2 text-sm font-semibold" :class="tone[c.outcome]?.cls">
          <UIcon :name="tone[c.outcome]?.icon ?? 'i-lucide-circle-help'" :class="ICON_ROLE.functional" aria-hidden="true" />{{ c.outcome }} · exit {{ c.exit }}
        </p>
        <p v-if="c.findings[0]" class="mt-1 text-xs text-muted">{{ c.findings[0].rule }}: {{ c.findings[0].message.split(" — ")[1] ?? c.findings[0].message }}</p>
        <p v-else-if="c.reasons[0]" class="mt-1 text-xs text-muted">{{ c.reasons[0] }}: never reported as a pass</p>
        <p v-else class="mt-1 text-xs text-muted">no finding: the edge is one the policy allows</p>
      </li>
    </ol>
    <figcaption class="mt-3 text-xs text-muted">
      <span class="font-mono uppercase tracking-wide text-toned">Recorded</span> · {{ language }} fixtures, decided at build time by the published {{ data.engine.package }} {{ data.engine.version }} from the graph its analyzer recorded
    </figcaption>
  </figure>
</template>
