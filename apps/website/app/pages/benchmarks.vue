<script setup lang="ts">
import data from "../../.generated/data/benchmarks.json";

useSeoMeta({ title: "Benchmarks", description: "Measured efficiency of Comforge: an exploratory Claude Code campaign and component measurements, with method, units and limitations." });
const { repository, commit } = useSite();
const g = data.guided;
const setup = g.setup as Record<string, unknown> & { packages: Record<string, string> };
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Benchmarks</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Measure what changes.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">Every number below is read from committed evidence at build time. One end-to-end campaign so far was negative (no saving found) and is published too; no competitive comparison is claimed.</p>

    <UAlert class="mt-8" color="warning" variant="subtle" icon="i-lucide-triangle-alert" title="Exploratory, not confirmatory"
      :description="`${g.execution.completed} accepted sessions: six tasks × three configurations, one repetition per cell. No p-values, no significance claim. Results apply to this repository, client (${setup.client}), model (${setup.model}) and these tasks.`" />

    <section class="mt-12" aria-labelledby="explorer">
      <h2 id="explorer" class="text-2xl font-bold text-highlighted">guided-integration-001 explorer</h2>
      <dl class="mt-4 grid gap-3 text-sm sm:grid-cols-3">
        <div class="rounded-lg border border-default p-4"><dt class="font-semibold">Vanilla (A)</dt><dd class="mt-1 text-muted">{{ (setup.arms as Record<string,string>).A }}</dd></div>
        <div class="rounded-lg border border-default p-4"><dt class="font-semibold">Passive (B)</dt><dd class="mt-1 text-muted">{{ (setup.arms as Record<string,string>).B }}</dd></div>
        <div class="rounded-lg border border-default p-4"><dt class="font-semibold">Guided (C)</dt><dd class="mt-1 text-muted">{{ (setup.arms as Record<string,string>).C }}</dd></div>
      </dl>
      <div class="mt-8 rounded-xl border border-default p-6"><BenchmarkExplorer /></div>
    </section>

    <section class="mt-16 grid gap-8 lg:grid-cols-2" aria-labelledby="method">
      <div>
        <h2 id="method" class="text-2xl font-bold text-highlighted">Methodology</h2>
        <dl class="mt-4 space-y-4 text-sm">
          <div><dt class="font-semibold">Task set and environment</dt><dd class="mt-1 text-muted">Six tasks (history, code-navigation control, review, security investigation, handover) on a private application repository frozen at one commit. {{ setup.egress ? `Network egress: ${setup.egress}.` : "" }} Packages: {{ Object.entries(setup.packages).map(([k, v]) => `${k} ${v}`).join(", ") }}. Retrieval: {{ setup.retrieval }}.</dd></div>
          <div><dt class="font-semibold">Order</dt><dd class="mt-1 text-muted">{{ setup.order }}</dd></div>
          <div><dt class="font-semibold">Cache treatment</dt><dd class="mt-1 text-muted">{{ (setup.cost as Record<string,string>).note }}. Costs are {{ (setup.cost as Record<string,string>).basis }}.</dd></div>
          <div><dt class="font-semibold">Quality scoring</dt><dd class="mt-1 text-muted">{{ setup.scoring }}</dd></div>
        </dl>
      </div>
      <div>
        <h2 class="text-2xl font-bold text-highlighted">Failures and limitations</h2>
        <ul class="mt-4 list-disc space-y-2 pl-5 text-sm text-muted">
          <li>One repetition per cell: a half-point quality difference on one task is within assessor noise.</li>
          <li>It measures the bundle (skills + guidance); it cannot separate their effects or isolate the router.</li>
          <li>Retrieval was lexical only; hybrid retrieval was not part of this campaign.</li>
          <li>The source repository, questions, answer keys and traces stay private; only per-run numbers and the method are published.</li>
          <li>The end-to-end compact campaign found no saving and is reported as negative.</li>
        </ul>
        <h3 class="mt-6 font-semibold">Reproduce and inspect</h3>
        <ul class="mt-2 space-y-1 text-sm">
          <li><a :href="`${repository}/blob/${commit}/${g.source}`" class="text-primary underline underline-offset-2">Per-run evidence (results.json)</a></li>
          <li><NuxtLink :to="g.page" class="text-primary underline underline-offset-2">Full campaign report</NuxtLink></li>
          <li><NuxtLink to="/docs/benchmarks/methodology" class="text-primary underline underline-offset-2">Methodology across all benchmarks</NuxtLink></li>
          <li><NuxtLink to="/docs/benchmarks/summary" class="text-primary underline underline-offset-2">Component measurements (reproduce: <code>bun run benchmarks:measure</code>)</NuxtLink></li>
          <li><NuxtLink to="/docs/benchmarks/e2e-001-diagnosis" class="text-primary underline underline-offset-2">Negative end-to-end result and diagnosis</NuxtLink></li>
        </ul>
      </div>
    </section>

    <section class="mt-16" aria-labelledby="component">
      <h2 id="component" class="text-2xl font-bold text-highlighted">Component measurements</h2>
      <p class="mt-2 max-w-3xl text-sm text-muted">Characters of the exact text an agent reads, before and after compact output — including the case where MCP is larger than the CLI's compact JSON. These are a different run and unit from the campaign above and are never combined with it.</p>
      <img src="/docs-assets/charts/current.svg" alt="Bar chart: characters before and after compact output with the current releases, and the case where MCP is larger than the CLI's compact JSON" class="mt-6 w-full max-w-3xl rounded-lg border border-default" width="760" height="380" loading="lazy">
    </section>
  </div>
</template>
