<script setup lang="ts">
const { site, repository } = useSite();
const headline = "Give agents context. Keep their work accountable.";
const summary = "Comforge gives the coding agents you already use what your repository already decided, lets deterministic code decide every write, and leaves evidence anyone can verify.";
useSeoMeta({
  title: headline,
  description: summary,
  ogTitle: "Comforge — give agents context, keep their work accountable",
  ogDescription: summary,
  ogType: "website",
});
useHead({ titleTemplate: "Comforge — %s" });
const v = site.values as Record<string, string>;
const tabs = [
  { label: "Read-only search", code: site.install.readOnly },
  { label: "Agent setup", code: site.install.agents },
  { label: "Governed changes", code: site.install.governed },
];
// The hero's one command: the quickstart's first line, verbatim, without its trailing comment.
const installLine = (site.install.readOnly.split("\n")[0] ?? "").replace(/\s+#.*$/, "");
const clients = [
  { name: "Claude Code", to: "/integrations/claude-code", note: "skills, MCP, enforcing hook" },
  { name: "Codex", to: "/integrations/codex", note: "skills, MCP, enforcing hook" },
  { name: "OpenCode", to: "/integrations/opencode", note: "skills, MCP, plugin hook" },
  { name: "ChatGPT", to: "/integrations", note: "remote HTTP MCP" },
  { name: "Cursor", to: "/integrations/cursor", note: "MCP" },
  { name: "Any MCP client", to: "/integrations/generic", note: "stdio or HTTP" },
];
const pct = (s: string | undefined) => (s ?? "").replace("-", "−");
// The evidence band: values derived from the evidence at build time, each under the wording of
// its record in the claim register (data/claims.json), so a figure never loses its condition.
const condition = site.conditions as Record<string, string>;
const measured = [
  { label: "Tokens", value: pct(v["guided.tokens.C"]), note: condition["guided.tokens.C"] },
  { label: "Elapsed time", value: pct(v["guided.wall.C"]), note: condition["guided.wall.C"] },
  { label: "Cost", value: pct(v["guided.cost.C"]), note: condition["guided.cost.C"] },
  { label: "Blind quality (1–5)", value: `${v["guided.quality.A"]}→${v["guided.quality.C"]}`, note: `${condition["guided.quality.A"]} → guided` },
];
// Progressive disclosure: three ways further in that the page has not already linked.
const deeper = [
  { label: "Security model", to: "/security", note: "Code decides; instructions only guide. The controls that block, apart from the guidance that does not." },
  { label: "Architecture", to: "/architecture", note: "Three interfaces over one set of services; package boundaries enforced by tests." },
  { label: "Case study", to: "/showcase#case-study", note: "This repository is governed by its own published release." },
];
const evidence = ref<HTMLElement | null>(null);
const capabilities = ref<HTMLElement | null>(null);
const install = ref<HTMLElement | null>(null);
const compatibility = ref<HTMLElement | null>(null);
const more = ref<HTMLElement | null>(null);
useReveal(evidence);
useReveal(capabilities);
useReveal(install);
useReveal(compatibility);
useReveal(more);
const eyebrow = "font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary";
const h2 = "mt-3 text-3xl font-bold tracking-tight text-highlighted";
const inline = "text-primary underline underline-offset-2";
</script>

<template>
  <div>
    <section class="border-b border-default">
      <div class="mx-auto grid max-w-7xl items-start gap-12 px-4 py-12 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:py-16">
        <div class="min-w-0 lg:pt-4">
          <p :class="eyebrow">Open-source agent infrastructure</p>
          <h1 class="mt-4 text-4xl font-bold leading-[1.05] tracking-tight text-highlighted sm:text-5xl xl:text-6xl">Give agents context. <br>Keep their work accountable.</h1>
          <p class="mt-6 max-w-xl text-lg text-muted">{{ summary }}</p>
          <div class="mt-8 flex flex-wrap items-center gap-3">
            <UButton to="/docs/getting-started/quickstart-cli" size="lg" trailing-icon="i-lucide-arrow-right">Get started</UButton>
            <!-- Prefetched on hover or focus, not at load: the showcase's demos are not on the hero's critical path. -->
            <UButton to="/showcase" prefetch-on="interaction" size="lg" color="neutral" variant="outline">Explore the workflow</UButton>
          </div>
          <div class="mt-8">
            <p class="mb-2 text-sm text-muted">Start read-only: no GitHub credential, no configuration.</p>
            <CodeCopy compact :tabs="[{ label: 'Install command', code: installLine }]" />
          </div>
          <p class="mt-4 text-sm text-muted">
            Apache-2.0 · {{ v["packages.count"] }} npm packages · CLI, MCP server and SDK ·
            <a :href="repository" target="_blank" rel="noopener" :class="inline">GitHub</a>
          </p>
        </div>
        <FlagshipWorkflow class="min-w-0" />
      </div>
    </section>

    <section ref="evidence" class="border-b border-default bg-muted/40" aria-labelledby="measured">
      <div class="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div class="grid gap-x-10 gap-y-3 lg:grid-cols-[1fr_1.6fr] lg:items-end">
          <div>
            <p :class="eyebrow">Benchmark evidence</p>
            <h2 id="measured" :class="h2">Measured, not promised.</h2>
          </div>
          <p class="text-sm text-muted">
            One exploratory campaign: {{ v["guided.sessions"] }} accepted Claude Code sessions on a real repository, six tasks, one repetition per cell. No significance is claimed, and one end-to-end campaign that found no saving is published alongside.
            <NuxtLink to="/benchmarks" :class="inline">Read the method and limits</NuxtLink>.
          </p>
        </div>
        <dl class="mt-8 grid grid-cols-2 gap-x-8 lg:grid-cols-4">
          <div v-for="m in measured" :key="m.label" class="flex flex-col border-t border-accented py-4">
            <dt class="text-sm font-medium text-toned">{{ m.label }}</dt>
            <dd class="mt-1 text-[1.7rem] font-bold leading-tight tabular-nums text-highlighted sm:text-4xl">{{ m.value }}</dd>
            <dd class="mt-1 text-xs text-muted">{{ m.note }}</dd>
          </div>
        </dl>
      </div>
    </section>

    <section ref="capabilities" class="mx-auto max-w-7xl px-4 py-16 sm:px-6" aria-labelledby="caps">
      <p :class="eyebrow">Four layers, one infrastructure</p>
      <h2 id="caps" :class="h2">Context, governance and evidence.</h2>
      <p class="mt-3 max-w-2xl text-muted">Comforge is not an agent. It is what an agent stands on.</p>
      <div class="mt-8"><CapabilityList /></div>
    </section>

    <section ref="install" class="border-y border-default bg-muted/40" aria-labelledby="install-title">
      <div class="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.25fr]">
        <div>
          <p :class="eyebrow">Recipes</p>
          <h2 id="install-title" :class="h2">Start read-only. Add writes when you want them.</h2>
          <p class="mt-3 text-muted">Path 1 needs no GitHub credential and no configuration: your agent searches what was decided. Path 2 adds governed changes with an authorization mode you choose.</p>
          <p class="mt-6 border-t border-default pt-4 text-sm text-muted">
            <span class="font-semibold text-highlighted">{{ v["docs.recipes"] }} {{ condition["docs.recipes"] }}.</span>
            {{ " " }}
            <NuxtLink to="/docs/recipes" :class="inline">Browse the recipes</NuxtLink>
          </p>
        </div>
        <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" class="min-w-0 self-start" />
      </div>
    </section>

    <section ref="compatibility" class="mx-auto max-w-7xl px-4 py-16 sm:px-6" aria-labelledby="compat-title">
      <div class="grid gap-x-10 gap-y-6 lg:grid-cols-[1fr_1.6fr]">
        <div>
          <p :class="eyebrow">Compatibility</p>
          <h2 id="compat-title" :class="h2">Works with the agents you already use.</h2>
          <p class="mt-3 text-muted">One workflow through a CLI, an MCP server with least-privileged tool profiles, and TypeScript SDK packages.</p>
        </div>
        <ul class="grid content-start gap-x-10 border-t border-default text-sm sm:grid-cols-2">
          <li v-for="c in clients" :key="c.name" class="flex items-baseline justify-between gap-4 border-b border-default py-3">
            <NuxtLink :to="c.to" class="font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.name }}</NuxtLink>
            <span class="text-right text-muted">{{ c.note }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section ref="more" class="border-t border-default" aria-labelledby="more-title">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <h2 id="more-title" class="text-3xl font-bold tracking-tight text-highlighted">Go deeper when you need to.</h2>
        <ul class="mt-8 grid gap-x-10 border-t border-default lg:grid-cols-3">
          <li v-for="d in deeper" :key="d.to" class="border-b border-default py-4">
            <NuxtLink :to="d.to" class="inline-flex items-center gap-1 font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ d.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            <p class="mt-1 text-sm text-muted">{{ d.note }}</p>
          </li>
        </ul>
        <p class="mt-8 text-sm text-muted">
          Built in the open —
          <NuxtLink to="/docs/contributing/contributing" :class="inline">contribute</NuxtLink>.
        </p>
      </div>
    </section>
  </div>
</template>
