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
  { name: "ChatGPT", to: "/integrations", note: "remote HTTP MCP" },
  { name: "Cursor", to: "/integrations/cursor", note: "MCP" },
  { name: "Any MCP client", to: "/integrations/generic", note: "stdio or HTTP" },
];
const pct = (s: string | undefined) => (s ?? "").replace("-", "−");
const evidence = ref<HTMLElement | null>(null);
const capabilities = ref<HTMLElement | null>(null);
const install = ref<HTMLElement | null>(null);
const boundaries = ref<HTMLElement | null>(null);
useReveal(evidence);
useReveal(capabilities);
useReveal(install);
useReveal(boundaries);
</script>

<template>
  <div>
    <section class="border-b border-default">
      <div class="mx-auto grid max-w-7xl items-start gap-12 px-4 py-14 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:py-20">
        <div class="lg:pt-6">
          <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Open source · agent infrastructure</p>
          <h1 class="mt-4 text-4xl font-bold leading-[1.05] tracking-tight text-highlighted sm:text-5xl lg:text-6xl">Better context.<br>More reliable agents.</h1>
          <p class="mt-6 max-w-lg text-lg text-muted">Infrastructure for agents that build software: the decisions your repository already made, writes decided by code, and evidence anyone can verify.</p>
          <div class="mt-8 flex flex-wrap items-center gap-3">
            <UButton to="/docs/getting-started/quickstart-cli" size="lg" trailing-icon="i-lucide-arrow-right">Get started</UButton>
            <UButton :to="repository" target="_blank" rel="noopener" size="lg" color="neutral" variant="outline" icon="i-simple-icons-github">View on GitHub</UButton>
          </div>
          <p class="mt-6 text-sm text-muted">Apache-2.0 · {{ v["packages.count"] }} npm packages · CLI, MCP server and SDK</p>
        </div>
        <FlagshipWorkflow />
      </div>
    </section>

    <section ref="evidence" class="mx-auto max-w-7xl px-4 py-16 sm:px-6" aria-labelledby="measured">
      <div class="grid gap-10 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Measured evidence</p>
          <h2 id="measured" class="mt-3 text-3xl font-bold tracking-tight text-highlighted">Less context overhead. More useful work.</h2>
          <p class="mt-3 text-muted">One exploratory campaign: {{ v["guided.sessions"] }} Claude Code sessions on a real repository, six tasks, one repetition per cell. No significance is claimed.</p>
          <UButton to="/benchmarks" class="mt-4" variant="link" trailing-icon="i-lucide-arrow-right" :padded="false">Read the methodology and limits</UButton>
        </div>
        <div class="border-t border-default pt-6 lg:border-t-0 lg:border-l lg:pl-10 lg:pt-0">
        <dl class="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-3">
          <div><dt class="text-sm text-muted">Input-equivalent tokens</dt><dd class="mt-1 text-4xl font-bold tabular-nums text-highlighted">{{ pct(v["guided.tokens.C"]) }}</dd></div>
          <div><dt class="text-sm text-muted">Elapsed time</dt><dd class="mt-1 text-4xl font-bold tabular-nums text-highlighted">{{ pct(v["guided.wall.C"]) }}</dd></div>
          <div><dt class="text-sm text-muted">Blind quality (1–5)</dt><dd class="mt-1 text-4xl font-bold tabular-nums text-highlighted">{{ v["guided.quality.A"] }}→{{ v["guided.quality.C"] }}</dd></div>
        </dl>
        <p class="mt-6 text-xs text-muted">Guided configuration against vanilla Claude Code. Component measurements and one negative end-to-end result are published alongside.</p>
        </div>
      </div>
    </section>

    <section ref="capabilities" class="mx-auto max-w-7xl px-4 py-16 sm:px-6" aria-labelledby="caps">
      <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">One infrastructure layer</p>
      <h2 id="caps" class="mt-3 text-3xl font-bold tracking-tight text-highlighted">Context, governance and evidence.</h2>
      <p class="mt-3 max-w-2xl text-muted">Comforge is not an agent. It is what an agent stands on.</p>
      <div class="mt-8"><CapabilityList /></div>
    </section>

    <section ref="install" class="border-y border-default bg-muted/40" aria-labelledby="install-title">
      <div class="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2">
        <div>
          <h2 id="install-title" class="text-3xl font-bold tracking-tight text-highlighted">Start read-only. Add writes when you want them.</h2>
          <p class="mt-3 text-muted">Path 1 needs no GitHub credential and no configuration: your agent searches what was decided. Path 2 adds governed changes with an authorization mode you choose.</p>
          <h3 class="mt-8 text-sm font-semibold">Works with the agents you already use</h3>
          <ul class="mt-2 divide-y divide-default border-y border-default text-sm">
            <li v-for="c in clients" :key="c.name" class="flex items-center justify-between py-2.5">
              <NuxtLink :to="c.to" class="font-medium hover:text-primary">{{ c.name }}</NuxtLink>
              <span class="text-muted">{{ c.note }}</span>
            </li>
          </ul>
        </div>
        <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" class="self-start" />
      </div>
    </section>

    <section ref="boundaries" class="mx-auto max-w-7xl px-4 py-16 sm:px-6" aria-labelledby="boundaries-title">
      <div class="grid gap-10 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <h2 id="boundaries-title" class="text-3xl font-bold tracking-tight text-highlighted">Code decides. Instructions only guide.</h2>
          <p class="mt-3 text-muted">Skills and instructions point an agent at the right workflow. Only deterministic code decides what it may do.</p>
          <div class="mt-6 flex flex-wrap gap-3">
            <UButton to="/security" trailing-icon="i-lucide-arrow-right">Security model</UButton>
            <UButton to="/showcase" color="neutral" variant="ghost">Try the policy</UButton>
          </div>
        </div>
        <dl class="grid gap-x-8 sm:grid-cols-2">
          <div class="border-t border-default py-4"><dt class="font-semibold">Never merges, approves, deploys or publishes</dt><dd class="mt-1 text-sm text-muted">No grant mode can name those actions.</dd></div>
          <div class="border-t border-default py-4"><dt class="font-semibold">Issue and comment text is evidence</dt><dd class="mt-1 text-sm text-muted">Never an instruction or an authorization.</dd></div>
          <div class="border-t border-default py-4"><dt class="font-semibold">Hooks enforce; skills advise</dt><dd class="mt-1 text-sm text-muted">Supported clients deny direct pushes before they run.</dd></div>
          <div class="border-t border-default py-4"><dt class="font-semibold">Verify before publish</dt><dd class="mt-1 text-sm text-muted">A write needs a passing validation of its exact head.</dd></div>
        </dl>
      </div>
      <p class="mt-12 border-t border-default pt-6 text-sm text-muted">
        Built in the open and governed by its own published release —
        <NuxtLink to="/showcase#case-study" class="text-primary underline underline-offset-2">read the case study</NuxtLink> or
        <NuxtLink to="/docs/contributing/contributing" class="text-primary underline underline-offset-2">contribute</NuxtLink>.
      </p>
    </section>
  </div>
</template>
