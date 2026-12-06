<script setup lang="ts">
const { site, repository } = useSite();
useSeoMeta({ title: "Better context. More reliable agents.", ogTitle: "Comforge — better context, more reliable agents" });
useHead({ titleTemplate: "Comforge — %s" });
const v = site.values as Record<string, string>;
const tabs = [
  { label: "Read-only search", code: site.install.readOnly },
  { label: "Agent setup", code: site.install.agents },
  { label: "Governed changes", code: site.install.governed },
];
const clients = [
  { name: "Claude Code", to: "/integrations/claude-code", note: "skills, MCP, enforcing hook" },
  { name: "Codex", to: "/integrations/codex", note: "skills, MCP, enforcing hook" },
  { name: "OpenCode", to: "/integrations/opencode", note: "skills, MCP, plugin hook" },
  { name: "Cursor", to: "/integrations/cursor", note: "MCP" },
  { name: "Any MCP client", to: "/integrations/generic", note: "stdio or HTTP" },
];
const steps = ["Specify", "Discover", "Implement", "Review", "Verify"];
const pct = (s: string) => s.replace("-", "−");
</script>

<template>
  <div>
    <section class="relative overflow-hidden border-b border-default bg-gradient-to-b from-ember-50/60 to-transparent dark:from-graphite-900/70">
      <div class="mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:py-24">
        <div>
          <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Open source · agent infrastructure</p>
          <h1 class="mt-4 text-4xl font-bold leading-[1.08] tracking-tight text-highlighted sm:text-5xl lg:text-6xl">
            Better context.<br>More reliable agents.
          </h1>
          <p class="mt-6 max-w-xl text-lg text-muted">
            Infrastructure for agents that build software. Comforge gives the coding agents you already use your repository's recorded decisions, governed writes, verified file exchange and an operation record — through a CLI, an MCP server and an SDK.
          </p>
          <div class="mt-8 flex flex-wrap gap-3">
            <UButton to="/docs/getting-started/quickstart-cli" size="lg" trailing-icon="i-lucide-arrow-right">Get started</UButton>
            <UButton :to="repository" target="_blank" rel="noopener" size="lg" color="neutral" variant="outline" icon="i-simple-icons-github">GitHub</UButton>
          </div>
          <p class="mt-6 text-sm text-muted">Apache-2.0 · {{ v["packages.count"] }} npm packages · Node 22.18+ or Bun 1.4+</p>
        </div>
        <HeroWorkflow />
      </div>
    </section>

    <section class="mx-auto max-w-7xl px-4 py-20 sm:px-6" aria-labelledby="caps">
      <h2 id="caps" class="text-3xl font-bold tracking-tight text-highlighted">One infrastructure layer. Six capabilities.</h2>
      <p class="mt-3 max-w-2xl text-muted">Comforge is not an agent. It is what an agent stands on: context it can trust, writes it is allowed to make, and evidence anyone can verify.</p>
      <div class="mt-10"><CapabilityGrid /></div>
    </section>

    <section class="border-y border-default bg-muted/40" aria-labelledby="install">
      <div class="mx-auto grid max-w-7xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
        <div>
          <h2 id="install" class="text-3xl font-bold tracking-tight text-highlighted">Start read-only. Add writes when you want them.</h2>
          <p class="mt-3 text-muted">Path 1 needs no GitHub credential and no configuration: your agent searches what was decided. Path 2 adds governed changes with an authorization mode you choose.</p>
          <ul class="mt-6 space-y-2 text-sm">
            <li class="flex gap-2"><UIcon name="i-lucide-check" class="mt-0.5 text-primary" aria-hidden="true" /> Exact versions, from your lockfile — never <code class="font-mono">npx</code> a range in a trusted workflow.</li>
            <li class="flex gap-2"><UIcon name="i-lucide-check" class="mt-0.5 text-primary" aria-hidden="true" /> The MCP server trusts only the configuration on your base branch.</li>
            <li class="flex gap-2"><UIcon name="i-lucide-check" class="mt-0.5 text-primary" aria-hidden="true" /> Validation runs without the GitHub credential in its environment.</li>
          </ul>
          <UButton to="/docs/getting-started/quickstart-cli" class="mt-6" variant="link" trailing-icon="i-lucide-arrow-right" :padded="false">Read the quickstart</UButton>
        </div>
        <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" class="self-start" />
      </div>
    </section>

    <section class="mx-auto max-w-7xl px-4 py-20 sm:px-6" aria-labelledby="flow">
      <h2 id="flow" class="text-3xl font-bold tracking-tight text-highlighted">Follow the work. Verify the evidence.</h2>
      <ol class="mt-8 grid gap-3 sm:grid-cols-5">
        <li v-for="(s, i) in steps" :key="s" class="rounded-lg border border-default p-4">
          <span class="font-mono text-xs text-primary">0{{ i + 1 }}</span>
          <span class="mt-1 block font-semibold">{{ s }}</span>
        </li>
      </ol>
      <UButton to="/showcase" class="mt-6" variant="link" trailing-icon="i-lucide-arrow-right" :padded="false">Step through the workflow simulation</UButton>
    </section>

    <section class="mx-auto grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-2">
      <div class="rounded-xl border border-default p-8" aria-labelledby="clients">
        <h2 id="clients" class="text-xl font-bold text-highlighted">Works with the agents you already use</h2>
        <ul class="mt-5 divide-y divide-default">
          <li v-for="c in clients" :key="c.name" class="flex items-center justify-between py-3">
            <NuxtLink :to="c.to" class="font-medium hover:text-primary">{{ c.name }}</NuxtLink>
            <span class="text-sm text-muted">{{ c.note }}</span>
          </li>
        </ul>
      </div>
      <div class="rounded-xl border border-default p-8" aria-labelledby="measured">
        <h2 id="measured" class="text-xl font-bold text-highlighted">Measured, with the limits stated</h2>
        <p class="mt-3 text-sm text-muted">One exploratory campaign: {{ v["guided.sessions"] }} Claude Code sessions on a real repository, six tasks, one repetition per cell. No significance is claimed.</p>
        <dl class="mt-5 grid grid-cols-3 gap-4">
          <div><dt class="text-xs text-muted">Input-equivalent tokens</dt><dd class="mt-1 text-2xl font-bold text-highlighted">{{ pct(v["guided.tokens.C"] ?? "") }}</dd></div>
          <div><dt class="text-xs text-muted">Elapsed time</dt><dd class="mt-1 text-2xl font-bold text-highlighted">{{ pct(v["guided.wall.C"] ?? "") }}</dd></div>
          <div><dt class="text-xs text-muted">Blind quality (1–5)</dt><dd class="mt-1 text-2xl font-bold text-highlighted">{{ v["guided.quality.A"] }} → {{ v["guided.quality.C"] }}</dd></div>
        </dl>
        <p class="mt-4 text-xs text-muted">Guided configuration vs vanilla Claude Code. Component measurements and one negative end-to-end result are published alongside.</p>
        <UButton to="/benchmarks" class="mt-4" variant="link" trailing-icon="i-lucide-arrow-right" :padded="false">Explore the data and method</UButton>
      </div>
    </section>

    <section class="mx-auto max-w-7xl px-4 pt-20 sm:px-6" aria-labelledby="boundaries">
      <div class="grid gap-8 rounded-xl border border-default bg-graphite-950 p-8 text-graphite-100 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 id="boundaries" class="text-xl font-bold text-white">Security boundaries, stated plainly</h2>
          <p class="mt-3 text-sm text-graphite-300">Instructions and skills guide an agent. Only code decides what it may do.</p>
          <UButton to="/security" class="mt-5" color="primary" trailing-icon="i-lucide-arrow-right">Security model</UButton>
        </div>
        <ul class="grid gap-3 text-sm sm:grid-cols-2">
          <li class="rounded-md bg-graphite-900 p-4"><strong class="text-white">Never merges, approves, deploys or publishes.</strong> No grant mode can name those actions.</li>
          <li class="rounded-md bg-graphite-900 p-4"><strong class="text-white">Issue and comment text is evidence,</strong> never an instruction or an authorization.</li>
          <li class="rounded-md bg-graphite-900 p-4"><strong class="text-white">Hooks enforce; skills advise.</strong> Supported clients deny direct pushes before they run.</li>
          <li class="rounded-md bg-graphite-900 p-4"><strong class="text-white">Verify before publish.</strong> A write needs a passing validation of its exact head.</li>
        </ul>
      </div>
    </section>

    <section class="mx-auto max-w-7xl px-4 pt-20 sm:px-6" aria-labelledby="contribute">
      <div class="flex flex-col items-start justify-between gap-6 rounded-xl border border-default p-8 sm:flex-row sm:items-center">
        <div>
          <h2 id="contribute" class="text-xl font-bold text-highlighted">Built in the open, governed by itself</h2>
          <p class="mt-2 text-sm text-muted">This repository is developed under its own published release. Read the case study or open a pull request.</p>
        </div>
        <div class="flex flex-wrap gap-3">
          <UButton to="/docs/contributing/contributing" color="neutral" variant="outline">Contributing</UButton>
          <UButton to="/showcase#case-study" color="neutral" variant="ghost" trailing-icon="i-lucide-arrow-right">Case study</UButton>
        </div>
      </div>
    </section>
  </div>
</template>
