<script setup lang="ts">
/**
 * One rule as a bounded model (issue #239): what the engine answered with a guard missing, and with it. Read from
 * its two recorded answers (lib/assurance.ts), beside each other; the steps are the counterexample's own.
 */
import data from "../../.generated/data/assurance.json";
import type { ModelCase } from "../../lib/assurance";

const m = (data as unknown as { model: ModelCase }).model;
</script>

<template>
  <figure class="model" data-testid="model-example">
    <div data-model="broken">
      <h4 class="font-semibold text-highlighted">One guard taken out</h4>
      <ol class="model-steps">
        <li v-for="(s, i) in m.broken.steps" :key="i">{{ s.action }}<small v-if="s.sent"> · sent {{ s.sent }}×</small></li>
      </ol>
      <p class="model-verdict text-error"><UIcon name="i-lucide-circle-x" class="size-4" aria-hidden="true" />Counterexample: {{ m.broken.property }}</p>
    </div>
    <div data-model="fixed">
      <h4 class="font-semibold text-highlighted">As the example has it</h4>
      <code class="model-line">+ {{ m.repair }}</code>
      <p class="text-toned">Every order of events, then once more without each guard: {{ m.fixed.needed }} are needed and {{ m.fixed.redundant }} is redundant, as declared.</p>
      <p class="model-verdict text-success"><UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />Proved in all {{ m.fixed.states }} states of the model</p>
    </div>
    <figcaption class="text-sm text-muted">The rule: {{ m.says }}. Recorded: {{ m.id }}, {{ m.bounds }}, {{ m.engine }}, {{ m.packages }}. A proof of the model within these bounds, not of the code.</figcaption>
  </figure>
</template>

<style>
/* Not scoped, as the other stills of this page: an attribute on every element costs its document. */
.model { display: grid; gap: 1.5rem 3rem; }
@media (min-width: 900px) { .model { grid-template-columns: repeat(2, minmax(0, 1fr)); } .model figcaption { grid-column: 1 / -1; } }
.model > div { display: flex; flex-direction: column; min-width: 0; }
/* The steps to the counterexample, one state after another, to the one that must not be. */
.model-steps { margin-top: 0.75rem; }
.model-steps li { position: relative; padding: 0 0 0.75rem 1.75rem; color: var(--ui-text-toned); }
.model-steps li::before { content: ""; position: absolute; left: 0; top: 0.3rem; width: 0.875rem; height: 0.875rem; border: 2px solid var(--ui-text-dimmed); border-radius: 50%; background: var(--ui-bg-accented); }
.model-steps li:last-child { font-weight: 600; color: var(--ui-text-highlighted); }
.model-steps li:last-child::before { border-color: var(--ui-error); background: var(--ui-error); }
.model-line { overflow-x: auto; margin-block: 0.75rem; padding: 0.75rem; border-radius: 8px; background: var(--surface-inset); font-size: 0.8125rem; white-space: nowrap; }
.model-verdict { display: flex; align-items: center; gap: 0.375rem; margin-top: auto; padding-top: 0.75rem; font-weight: 600; }
</style>
