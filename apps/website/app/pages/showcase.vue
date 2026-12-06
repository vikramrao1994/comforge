<script setup lang="ts">
import cs from "../../data/case-study.json";
useSeoMeta({ title: "Showcase", description: "Deterministic simulations of the Comforge workflow, its security policy and the artifact lifecycle, plus a case study." });
const { repository, commit } = useSite();
const href = (s: string) => (s.startsWith("https://") ? s : `${repository}/blob/${commit}/${s}`);
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Showcase</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Follow the work. Verify the evidence.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">Deterministic simulations with public fixtures. Nothing on this page calls a server or touches a repository.</p>

    <section class="mt-12" aria-labelledby="workflow"><h2 id="workflow" class="mb-4 text-2xl font-bold text-highlighted">Agent workflow</h2><WorkflowSimulator /></section>
    <section class="mt-16" aria-labelledby="policy"><h2 id="policy" class="mb-2 text-2xl font-bold text-highlighted">Security explorer</h2>
      <p class="mb-6 max-w-3xl text-sm text-muted">Comforge's lifecycle decisions have exactly three outcomes — allow, deny, and insufficient evidence (never treated as an allow). Pick a situation to see what the real policy decides and why.</p>
      <PolicyExplorer />
    </section>
    <section class="mt-16" aria-labelledby="artifacts"><h2 id="artifacts" class="mb-6 text-2xl font-bold text-highlighted">Artifact lifecycle</h2><ArtifactLifecycle /></section>

    <section id="case-study" class="mt-16 scroll-mt-20" aria-labelledby="cs">
      <h2 id="cs" class="text-2xl font-bold text-highlighted">Case study: {{ cs.title }}</h2>
      <p class="mt-2 max-w-3xl text-muted">{{ cs.summary }}</p>
      <ol class="mt-6 space-y-3">
        <li v-for="(s, i) in cs.steps" :key="s.step" class="grid gap-2 rounded-lg border border-default p-4 sm:grid-cols-[10rem_1fr]">
          <span class="font-semibold"><span class="font-mono text-xs text-primary">0{{ i + 1 }}</span> {{ s.step }}</span>
          <span class="text-sm">{{ s.fact }} <a :href="href(s.source)" class="text-primary underline underline-offset-2">Source</a></span>
        </li>
      </ol>
      <p class="mt-6 text-sm">The earlier case study — <NuxtLink to="/docs/case-studies/reference-consumer" class="text-primary underline underline-offset-2">the reference consumer</NuxtLink> — measures what adopting the packages changed in the application Comforge grew out of.</p>
    </section>
  </div>
</template>
