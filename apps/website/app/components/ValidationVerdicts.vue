<script setup lang="ts">
// The three validation outcomes as one dependency graph, server-rendered (#165, revision 1): the
// fixture's layers as nodes and each recorded import as an edge carrying the verdict the published
// @comforge/validation gave it at build time (lib/validationDemo.ts): an allowed edge, a forbidden
// one with its rule, and an import that could not be resolved, which is incomplete, never a pass.
// Layers are read from the fixtures' paths; nothing is drawn that a fixture did not record.
// Read-only; ValidationDemo below is where a reader picks a language and a case.
import data from "../../.generated/data/validation.json";
import { ICON_ROLE } from "~/utils/capabilities";

const language = data.languages.find((l) => l.status === "published")?.id ?? "typescript";
const of = (kind: string) => data.cases.find((c) => c.language === language && c.kind === kind);
const layer = (file: string) => file.match(/^src\/([^/]+)\//)?.[1] ?? file;
const allowed = of("allowed");
const forbidden = of("forbidden");
const incomplete = of("incomplete");
const unresolved = incomplete?.edges.find((e) => e.resolution === "unresolved");
/** The layers in dependency order, each with the fixture file that stands for it. */
const nodes = [
  { layer: layer(allowed?.source.file ?? ""), file: allowed?.source.file ?? "" },
  { layer: layer(forbidden?.source.file ?? ""), file: forbidden?.source.file ?? "" },
  { layer: layer(forbidden?.edges[0]?.to ?? ""), file: forbidden?.edges[0]?.to ?? "" },
];
const tone = {
  pass: { cls: "text-success", icon: "i-lucide-circle-check" },
  fail: { cls: "text-error", icon: "i-lucide-circle-x" },
  incomplete: { cls: "text-warning", icon: "i-lucide-circle-help" },
} as const;
const edges = [
  { c: allowed, kind: allowed?.edges[0]?.kind, detail: "the policy allows this edge" },
  {
    c: forbidden,
    kind: forbidden?.edges[0]?.kind,
    detail: `${forbidden?.findings[0]?.rule}: ${forbidden?.findings[0]?.message.split(" — ")[1]?.split(". ")[0] ?? ""}`,
  },
];
</script>

<template>
  <figure data-testid="validation-verdicts">
    <div class="deps">
      <template v-for="(n, i) in nodes" :key="n.layer">
        <div class="dep-node">
          <p class="font-mono text-lg font-semibold text-highlighted">{{ n.layer }}</p>
          <p class="mt-0.5 font-mono text-xs text-muted [overflow-wrap:anywhere]">{{ n.file }}</p>
          <!-- The import that resolved to nothing hangs from the layer that wrote it. -->
          <p v-if="i === 0 && unresolved && incomplete" class="dep-branch" :class="tone.incomplete.cls">
            <span class="flex items-center gap-1.5 text-sm font-semibold">
              <UIcon :name="tone.incomplete.icon" :class="ICON_ROLE.functional" aria-hidden="true" />{{ incomplete.outcome }} · exit {{ incomplete.exit }}
            </span>
            <span class="mt-0.5 block font-mono text-xs [overflow-wrap:anywhere]">{{ unresolved.kind }} → {{ unresolved.specifier }} (unresolved)</span>
            <span class="mt-0.5 block text-xs text-muted">{{ incomplete.reasons[0] }}: never reported as a pass</span>
          </p>
        </div>
        <div v-if="edges[i]?.c" class="dep-edge" :class="tone[edges[i]?.c?.outcome as keyof typeof tone]?.cls" :data-outcome="edges[i]?.c?.outcome">
          <span class="dep-line" aria-hidden="true" />
          <span class="flex items-center gap-1.5 text-sm font-semibold">
            <UIcon :name="tone[edges[i]?.c?.outcome as keyof typeof tone]?.icon" :class="ICON_ROLE.functional" aria-hidden="true" />{{ edges[i]?.c?.outcome }} · exit {{ edges[i]?.c?.exit }}
          </span>
          <span class="mt-0.5 block text-xs text-muted">{{ edges[i]?.kind }} import · {{ edges[i]?.detail }}</span>
        </div>
      </template>
    </div>
    <figcaption class="mt-4 text-xs text-muted">
      <span class="font-mono uppercase tracking-wide text-toned">Recorded</span> · {{ language }} fixtures, decided by the published {{ data.engine.package }} {{ data.engine.version }} at build time
    </figcaption>
  </figure>
</template>

<style scoped>
/* Layers as nodes in dependency order, each import an edge between them: a row when wide, a
   column when narrow. An edge's verdict is its colour, its icon and its words together. */
.deps {
  display: grid;
  gap: 0.75rem;
}
@media (min-width: 1024px) {
  .deps {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr);
    align-items: start;
    gap: 0 1rem;
  }
}
.dep-node {
  border-top: 2px solid var(--site-node);
  padding-top: 0.75rem;
}
.dep-edge { position: relative; padding: 0.5rem 0 0.5rem 1.25rem; }
/* The edge itself: a vertical stroke when narrow, a horizontal arrow shaft when wide; dashed
   where the dependency is refused. */
.dep-line {
  position: absolute;
  left: 0.25rem;
  top: 0;
  bottom: 0;
  border-left: 2px solid currentColor;
}
.dep-edge[data-outcome="fail"] .dep-line { border-left-style: dashed; }
@media (min-width: 1024px) {
  .dep-edge { padding: 1.5rem 0 0; }
  .dep-line {
    left: 0;
    right: 0.375rem;
    top: 0.5rem;
    bottom: auto;
    border-left: 0;
    border-top: 2px solid currentColor;
  }
  .dep-edge[data-outcome="fail"] .dep-line { border-top-style: dashed; }
  .dep-line::after {
    content: "";
    position: absolute;
    right: -0.375rem;
    top: -0.375rem;
    border: 0.3125rem solid transparent;
    border-left-color: currentColor;
    border-right-width: 0;
  }
}
.dep-branch {
  margin-top: 0.875rem;
  border-left: 2px dashed currentColor;
  padding-left: 0.75rem;
}
</style>
