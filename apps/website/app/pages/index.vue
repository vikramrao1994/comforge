<script setup lang="ts">
import validation from "../../.generated/data/validation-languages.json";
import { CAPABILITIES } from "~/utils/capabilities";

const { site, repository } = useSite();
const headline = "Give agents context. Give their work boundaries.";
const summary = "Comforge gives the coding agents you already use what your repository already decided, checks their changes against your architecture, hygiene and security rules, and lets deterministic code decide each write it makes.";
useSeoMeta({
  title: headline,
  description: summary,
  ogTitle: "Comforge — give agents context, give their work boundaries",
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
// Language states come from the published package and the repository (lib/validationDemo.ts).
const stateLabel: Record<string, string> = {
  published: "published",
  implemented: "implemented, not released",
  planned: "planned",
};
const languages = [
  ...validation.languages.map((l) => ({ label: l.label, state: stateLabel[l.status] ?? l.status, published: l.status === "published", note: l.analysis })),
  { label: "Any other language", state: "your graph", published: false, note: "supply a comforge-dependency-graph/v1 (--graph): diagnostic unless your policy trusts its producer" },
];
// The languages with a published analyzer have recorded fixtures (data/validation): the demo's
// no-JavaScript fallback names them from the same generated list, never by hand.
const demoLanguages = validation.languages
  .filter((l) => l.status === "published")
  .map((l) => l.label.split(" / ")[0])
  .join(", ")
  .replace(/, ([^,]*)$/, " and $1");
// How dependency facts reach the rules (a schematic); the list below it says what reads other facts.
const graphFlow = {
  caption: "From source to rules",
  steps: [
    { label: "Language facts", detail: "one analyzer per language" },
    { label: "One graph", detail: "comforge-dependency-graph/v1" },
    { label: "Architecture and hygiene rules", detail: "boundaries, directions, cycles and ownership, for every language" },
  ],
};
// Progressive disclosure: three ways further in that the page has not already linked.
const deeper = [
  { label: "Security model", to: "/security", note: "Code decides; instructions only guide. The controls that block, apart from the guidance that does not." },
  { label: "Architecture", to: "/architecture", note: "Three interfaces over one set of services; package boundaries enforced by tests." },
  { label: "Case study", to: "/showcase#case-study", note: "This repository is governed by its own published release, with each check listed as blocking or advisory." },
];
const evidence = ref<HTMLElement | null>(null);
const overview = ref<HTMLElement | null>(null);
const workflow = ref<HTMLElement | null>(null);
const capabilities = ref<HTMLElement | null>(null);
const rules = ref<HTMLElement | null>(null);
const install = ref<HTMLElement | null>(null);
const more = ref<HTMLElement | null>(null);
useReveal(evidence);
useReveal(overview);
useReveal(workflow);
useReveal(capabilities);
useReveal(rules);
useReveal(install);
useReveal(more);
const eyebrow = "font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary";
const h2 = "mt-3 text-3xl font-bold tracking-tight text-highlighted";
const inline = "text-primary underline underline-offset-2";
const linkRow = "inline-flex min-h-11 items-center gap-1 font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)";
</script>

<template>
  <div>
    <section class="ambient-scene relative isolate border-b border-default">
      <AmbientField />
      <div class="mx-auto max-w-4xl px-4 pb-10 pt-14 text-center sm:px-6 lg:pt-20">
        <p :class="eyebrow">Open-source agent infrastructure</p>
        <h1 class="mt-4 text-4xl font-bold leading-[1.05] tracking-tight text-highlighted sm:text-5xl xl:text-6xl">Give agents context. <br class="hidden sm:inline">Give their work boundaries.</h1>
        <p class="mx-auto mt-6 max-w-2xl text-lg text-muted">{{ summary }}</p>
        <div class="mt-8 flex flex-wrap items-center justify-center gap-3">
          <UButton to="/docs/getting-started/quickstart-cli" size="lg" trailing-icon="i-lucide-arrow-right" class="ambient-trigger">Get started</UButton>
          <UButton to="#workflow" size="lg" color="neutral" variant="outline" class="ambient-trigger">Explore the workflow</UButton>
        </div>
        <div class="mx-auto mt-8 max-w-2xl text-left">
          <p class="mb-2 text-center text-sm text-muted">Start read-only: no GitHub credential, no configuration.</p>
          <CodeCopy compact :tabs="[{ label: 'Install command', code: installLine }]" />
        </div>
        <p class="mt-4 text-sm text-muted">
          Apache-2.0 · {{ v["packages.count"] }} npm packages · CLI, MCP server and SDK ·
          <a :href="repository" target="_blank" rel="noopener" :class="inline">GitHub</a>
        </p>
      </div>
      <div class="mx-auto max-w-7xl px-4 pb-10 sm:px-6" aria-labelledby="compat-title">
        <h2 id="compat-title" class="text-center text-sm font-medium text-toned">Works with the agents you already use</h2>
        <ul class="mt-3 grid grid-cols-2 border-t border-default text-sm sm:grid-cols-3 lg:grid-cols-6">
          <li v-for="c in clients" :key="c.name" class="border-b border-default py-2 text-center sm:px-2">
            <NuxtLink :to="c.to" class="inline-flex min-h-11 flex-col justify-center font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
              {{ c.name }}
              <span class="text-xs font-normal text-muted">{{ c.note }}</span>
            </NuxtLink>
          </li>
        </ul>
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
            One exploratory campaign: {{ v["guided.sessions"] }} accepted Claude Code sessions on a real repository, six tasks, one repetition per cell. No significance is claimed, cost is a cache-neutral estimate rather than a bill, and one end-to-end campaign that found no saving is published alongside.
            <NuxtLink to="/benchmarks" :class="inline">Read the method and limits</NuxtLink>.
          </p>
        </div>
        <dl class="mt-8 grid grid-cols-2 gap-x-4 sm:gap-x-8 lg:grid-cols-4">
          <div v-for="m in measured" :key="m.label" class="flex min-w-0 flex-col border-t border-accented py-4">
            <dt class="text-sm font-medium text-toned">{{ m.label }}</dt>
            <dd class="mt-1 text-2xl font-bold leading-tight tabular-nums text-highlighted sm:text-4xl">{{ m.value }}</dd>
            <dd class="mt-1 text-xs text-muted">{{ m.note }}</dd>
          </div>
        </dl>
      </div>
    </section>

    <section id="capabilities" ref="overview" class="scroll-mt-20" aria-labelledby="overview-title">
      <div class="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <p :class="eyebrow">Capabilities</p>
        <h2 id="overview-title" :class="h2">What your agents get besides the code.</h2>
        <ul class="mt-8 grid grid-cols-2 gap-x-4 sm:gap-x-8 lg:grid-cols-4" data-testid="capability-overview">
          <li v-for="c in CAPABILITIES" :key="c.key" class="border-t border-default py-2">
            <NuxtLink :to="c.to" class="group inline-flex min-h-11 items-center gap-2 font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
              <CapabilityGlyph :capability="c.key" role="feature" />
              {{ c.title }}
            </NuxtLink>
          </li>
        </ul>
      </div>
    </section>

    <section id="validation" ref="rules" class="scroll-mt-20 border-t border-default bg-muted/40" aria-labelledby="rules-title">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <p class="flex items-center gap-3 text-highlighted">
          <CapabilityGlyph capability="architecture" role="section" />
          <span :class="eyebrow">Deterministic validation</span>
        </p>
        <h2 id="rules-title" :class="h2">Different languages. One set of rules.</h2>
        <p class="mt-3 max-w-3xl text-muted">Write a domain boundary, an ownership rule or a protected path once, as data. Hygiene and security rules read the repository, its configuration and the change, whatever the language. When a fact is missing, the result is <span class="font-semibold text-highlighted">incomplete</span> (exit 4), never a pass.</p>

        <MechanismFlow class="mt-8" :caption="graphFlow.caption" :steps="graphFlow.steps" />

        <div class="mt-10 grid gap-10 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <h3 class="text-sm font-semibold text-highlighted">Dependency analysis, by language</h3>
            <ul class="mt-3 border-t border-default text-sm" data-testid="validation-languages">
              <li v-for="l in languages" :key="l.label" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-default py-3">
                <span class="font-semibold text-highlighted">{{ l.label }}</span>
                <span class="text-right font-mono text-xs" :class="l.published ? 'text-highlighted' : 'text-muted'">{{ l.state }}</span>
                <span class="col-span-2 mt-0.5 text-muted">{{ l.note }}</span>
              </li>
            </ul>
            <p class="mt-3 text-xs text-muted">States from the published {{ validation.engine.package }} {{ validation.engine.version }} and this repository's source, at build time.</p>
          </div>
          <div>
            <h3 class="text-sm font-semibold text-highlighted">What each check reads</h3>
            <dl class="mt-3 border-t border-default text-sm">
              <div class="border-b border-default py-3">
                <dt class="font-semibold text-highlighted">Hygiene file rules</dt>
                <dd class="mt-0.5 text-muted">Protected paths, references that must resolve, archived evidence, large or duplicate files: read from the tree and Git, not the graph.</dd>
              </div>
              <div class="border-b border-default py-3">
                <dt class="font-semibold text-highlighted">Security policy</dt>
                <dd class="mt-0.5 text-muted">Agent permissions, MCP servers, workflow permissions, secrets: judged by the policy on the trusted base, independent of the graph.</dd>
              </div>
              <div class="border-b border-default py-3">
                <dt class="font-semibold text-highlighted">Where it is enforced</dt>
                <dd class="mt-0.5 text-muted">Where you run it: a pre-commit hook, a required CI check, or the lifecycle's verify gate. An advisory CI check reports; it does not block.</dd>
              </div>
            </dl>
          </div>
        </div>

        <div class="mt-12">
          <h3 class="text-lg font-semibold text-highlighted">See a verdict</h3>
          <p class="mt-1 max-w-3xl text-sm text-muted">Recorded fixtures, decided by the published engine: pick a language and a case to see the source, the graph edge, the finding and the exit status.</p>
          <div class="mt-6">
            <ClientOnly>
              <LazyValidationDemo />
              <template #fallback>
                <p class="border-y border-default py-3 text-sm text-muted" data-testid="validation-fallback">{{ demoLanguages }}, each: an allowed import passes (exit 0); a domain importing storage fails (exit 1); an unresolved import the policy marks incomplete is incomplete (exit 4).</p>
              </template>
            </ClientOnly>
          </div>
        </div>

        <p class="mt-10 flex flex-wrap gap-x-6 text-sm">
          <NuxtLink to="/docs/guides/enforce-architecture" :class="linkRow">Block imports that break your architecture<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink to="/docs/concepts/repository-policy" :class="linkRow">Repository policy<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink to="/security" :class="linkRow">Security checks<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
      </div>
    </section>

    <section ref="capabilities" class="border-t border-default" aria-labelledby="caps">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div class="flex items-start gap-8">
          <ForgeStack class="hidden h-28 w-14 shrink-0 sm:block" />
          <div>
            <p :class="eyebrow">Four layers, one infrastructure</p>
            <h2 id="caps" :class="h2">Context, governance and evidence.</h2>
            <p class="mt-3 max-w-2xl text-muted">Comforge is not an agent. It is what an agent stands on. Validation is not a fifth layer: it is a check you run anywhere, and the gate governance puts before publishing.</p>
          </div>
        </div>
        <div class="mt-8"><CapabilityList /></div>
      </div>
    </section>

    <section id="workflow" ref="workflow" class="scroll-mt-20 border-t border-default" aria-labelledby="workflow-title">
      <div class="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <p :class="eyebrow">The workflow</p>
          <h2 id="workflow-title" :class="h2">From a specification to a verified pull request.</h2>
          <p class="mt-3 text-muted">Five stages, step by step or played through: what each one reads, what code decides and what it leaves behind. A simulation on fixture data; nothing here touches a repository.</p>
          <NuxtLink to="/showcase" prefetch-on="interaction" class="mt-4 inline-block text-sm" :class="inline">The same workflow with its commands, and the case study</NuxtLink>
        </div>
        <!-- Below the fold: the simulation loads as its own chunk, so the homepage document stays in
             its first-round-trip budget. Without JavaScript the five stages read in full. -->
        <ClientOnly>
          <LazyFlagshipWorkflow class="min-w-0" />
          <template #fallback>
            <ol class="min-w-0 border-t border-default text-sm" data-testid="workflow-fallback">
              <li v-for="(s, i) in WORKFLOW_STAGES" :key="s.title" class="border-b border-default py-3">
                <span class="font-mono text-xs text-muted">0{{ i + 1 }}</span>
                <span class="ml-2 font-semibold text-highlighted">{{ s.title }}</span>
                <span class="mt-0.5 block text-muted">{{ s.summary }}</span>
              </li>
            </ol>
          </template>
        </ClientOnly>
      </div>
    </section>

    <section ref="install" class="border-t border-default" aria-labelledby="install-title">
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

    <section ref="more" class="border-t border-default" aria-labelledby="more-title">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <h2 id="more-title" class="text-3xl font-bold tracking-tight text-highlighted">Go deeper when you need to.</h2>
        <ul class="mt-8 grid gap-x-10 border-t border-default lg:grid-cols-3">
          <li v-for="d in deeper" :key="d.to" class="border-b border-default py-4">
            <NuxtLink :to="d.to" :class="linkRow">{{ d.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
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
