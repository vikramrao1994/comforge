<script setup lang="ts">
/**
 * Repository intelligence (#162): the committed documents a search found, converging into the one
 * section an agent cites, with its provenance. Every value comes from the decision-search demo's
 * structured evidence (lib/proofs.ts), recorded with the published CLI.
 *
 * Motion, one named state change ("retrieval convergence"): when the visual first comes into view,
 * the connectors draw from each document into the context panel, once. Only the connectors move;
 * no text is hidden to be revealed. Not armed without JavaScript, without IntersectionObserver or
 * with reduced motion, and never replayed.
 */
import proofs from "../../.generated/data/proofs.json";

const k = proofs.knowledge;
const kind = (path: string) => (path.includes("/decisions/") ? "Decision" : path.includes("/reports/") ? "Report" : "Document");
const documents = [
  { path: k.result.path, heading: k.result.heading, cited: true },
  ...k.others.map((o) => ({ path: o.path, heading: o.heading, cited: false })),
];
const transcript = k.refs[0]?.page ?? "/docs/demos/decision-search";

const root = ref<HTMLElement | null>(null);
const reduced = useReducedMotion();
const { observed, visible } = useSceneVisibility(root);
const converged = ref(false);
const armed = ref(false);
// Armed only when wholly below the viewport at mount, so connectors already seen are never undrawn.
onMounted(() => {
  const below = (root.value?.getBoundingClientRect().top ?? 0) >= window.innerHeight;
  armed.value = observed.value && !reduced.value && below;
});
watch(visible, (v) => {
  if (v && armed.value) converged.value = true;
});
watch(reduced, (r) => {
  if (r) armed.value = false;
});
</script>

<template>
  <figure ref="root" class="flow" data-testid="context-flow" :data-armed="armed ? '' : undefined" :data-converged="converged ? '' : undefined">
    <div class="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_4rem_minmax(0,1.15fr)] lg:gap-0">
      <ol class="space-y-3" aria-label="Committed documents found">
        <li class="font-mono text-xs text-muted [overflow-wrap:anywhere]">$ comforge knowledge search "{{ k.query }}"</li>
        <li v-for="d in documents" :key="d.path" class="flow-doc" :data-cited="d.cited ? '' : undefined">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">{{ kind(d.path) }}</span>
          <span class="mt-1 block font-mono text-[0.8125rem] text-highlighted [overflow-wrap:anywhere]">{{ d.path }}</span>
          <span class="mt-1 block text-sm text-toned">› {{ d.heading }} · committed</span>
        </li>
      </ol>
      <svg class="hidden h-48 w-full lg:block" viewBox="0 0 96 192" preserveAspectRatio="none" aria-hidden="true">
        <path class="flow-line" pathLength="1" d="M0 64 C48 64 48 96 96 96" />
        <path class="flow-line flow-line-2" pathLength="1" d="M0 150 C48 150 48 96 96 96" />
      </svg>
      <div class="flow-context">
        <p class="flex items-center justify-between gap-3 text-xs">
          <span class="font-semibold uppercase tracking-wider text-muted">Agent context</span>
          <span class="font-mono text-muted [overflow-wrap:anywhere]">{{ k.section.bytes }} bytes, not the whole file</span>
        </p>
        <p class="mt-3 font-semibold text-highlighted">{{ k.section.heading }}</p>
        <pre class="mt-2 whitespace-pre-wrap font-sans text-sm leading-relaxed text-default">{{ k.section.text }}</pre>
        <!-- Provenance as evidence packets (the visual grammar, #165): where the section came from. -->
        <dl class="mt-4 flex flex-wrap gap-2 border-t border-default pt-3" data-testid="context-provenance">
          <div class="packet" data-bound><dt>Source</dt><dd><b>{{ k.result.path }}:{{ k.section.lines[0] }}–{{ k.section.lines[1] }}</b></dd></div>
          <div class="packet" data-bound><dt>Index</dt><dd><b>{{ k.freshness.status }} at {{ k.freshness.head }}</b></dd></div>
        </dl>
      </div>
    </div>
    <figcaption class="mt-4 text-sm text-muted">
      Recorded with the published CLI on a sample repository.
      <NuxtLink :to="transcript" class="text-primary underline underline-offset-2">The transcript</NuxtLink>.
    </figcaption>
  </figure>
</template>

<style scoped>
.flow-doc {
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-bg);
  padding: 0.875rem 1rem;
}
.flow-doc[data-cited] { border-color: var(--ui-border-accented); border-width: 2px; }
.flow-context {
  border: 2px solid var(--ui-primary);
  border-radius: calc(var(--ui-radius) * 2);
  background: var(--ui-bg);
  padding: 1.25rem;
}
.flow-line {
  fill: none;
  stroke: var(--ui-border-accented);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
/* Retrieval convergence: the connectors draw once, into the context, when first seen. */
[data-armed] .flow-line { stroke-dasharray: 1; stroke-dashoffset: 1; }
[data-armed][data-converged] .flow-line {
  animation: flow-draw var(--motion-slow) var(--motion-ease-entrance) 1 forwards;
}
[data-armed][data-converged] .flow-line-2 { animation-delay: var(--motion-fast); }
@keyframes flow-draw {
  to { stroke-dashoffset: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .flow-line { animation: none !important; stroke-dashoffset: 0 !important; }
}
</style>
