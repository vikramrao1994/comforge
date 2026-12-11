<script setup lang="ts">
// The homepage places its sections in the documented order
// (docs/contributing/website-frontend.md#homepage). Content and derivations live in
// utils/homepage.ts and utils/validation.ts; facts come from the generator (useSite).
import validation from "../../.generated/data/validation-languages.json";
import { CAPABILITIES } from "~/utils/capabilities";
import { CLIENTS, DEEPER, firstCommand, measuredFigures, VALIDATION_FLOW, VALIDATION_LINKS, VALIDATION_READS } from "~/utils/homepage";
import { languageRows, publishedLanguageList } from "~/utils/validation";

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
const condition = site.conditions as Record<string, string>;
const tabs = [
  { label: "Read-only search", code: site.install.readOnly },
  { label: "Agent setup", code: site.install.agents },
  { label: "Governed changes", code: site.install.governed },
];
const installLine = firstCommand(site.install.readOnly);
const measured = measuredFigures(v, condition);
const languages = languageRows(validation.languages);
const demoLanguages = publishedLanguageList(validation.languages);

const evidence = ref<HTMLElement | null>(null);
const overview = ref<HTMLElement | null>(null);
const rules = ref<HTMLElement | null>(null);
const layers = ref<HTMLElement | null>(null);
const workflow = ref<HTMLElement | null>(null);
const install = ref<HTMLElement | null>(null);
const more = ref<HTMLElement | null>(null);
useReveal([evidence, overview, rules, layers, workflow, install, more]);

// The section scale: one heading size and one vertical rhythm for every section below the hero.
const h2 = "mt-3 text-balance text-3xl font-semibold tracking-tight text-highlighted sm:text-4xl lg:text-5xl";
const band = "mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-24";
const inline = "text-primary underline underline-offset-2";
const linkRow = "inline-flex min-h-11 items-center gap-1 font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)";
</script>

<template>
  <div>
    <section class="ambient-scene relative isolate border-b border-default">
      <AmbientField />
      <div class="mx-auto max-w-4xl px-4 pb-12 pt-14 text-center sm:px-6 lg:pt-24">
        <p class="eyebrow">Open-source agent infrastructure</p>
        <h1 class="mt-5 text-4xl font-semibold leading-[1.04] tracking-tight text-highlighted sm:text-6xl xl:text-7xl">Give agents context. <br class="hidden sm:inline">Give their work boundaries.</h1>
        <p class="mx-auto mt-6 max-w-2xl text-lg text-muted sm:text-xl">{{ summary }}</p>
        <div class="mt-8 flex flex-wrap items-center justify-center gap-3">
          <UButton to="/start" size="lg" trailing-icon="i-lucide-arrow-right">Generate setup prompt</UButton>
          <UButton to="/docs/getting-started/quickstart-cli" size="lg" color="neutral" variant="outline">Read the quickstart</UButton>
          <UButton to="#workflow" size="lg" color="neutral" variant="ghost">Explore the workflow</UButton>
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
      <div class="mx-auto max-w-6xl px-4 pb-10 sm:px-6" aria-labelledby="compat-title">
        <h2 id="compat-title" class="text-center text-sm font-medium text-toned">Works with the agents you already use</h2>
        <ul class="mt-2 grid grid-cols-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
          <li v-for="c in CLIENTS" :key="c.name" class="py-1 text-center sm:px-2">
            <NuxtLink :to="c.to" class="inline-flex min-h-11 flex-col justify-center font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
              {{ c.name }}
              <span class="text-xs font-normal text-muted">{{ c.note }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </section>

    <section ref="evidence" class="border-b border-default bg-muted/40" aria-labelledby="measured">
      <div :class="band" class="grid gap-x-16 gap-y-8 lg:grid-cols-[1fr_1.5fr]">
        <div>
          <p class="eyebrow">Benchmark evidence</p>
          <h2 id="measured" :class="h2">Measured, not promised.</h2>
          <p class="mt-4 text-sm text-muted">
            One exploratory campaign: {{ v["guided.sessions"] }} accepted Claude Code sessions on a real repository, six tasks, one repetition per cell. No significance is claimed, cost is a cache-neutral estimate rather than a bill, and one end-to-end campaign that found no saving is published alongside.
            <NuxtLink to="/benchmarks" :class="inline">Read the method and limits</NuxtLink>.
          </p>
        </div>
        <dl class="grid grid-cols-2 gap-x-4 sm:gap-x-10">
          <div v-for="m in measured" :key="m.label" class="flex min-w-0 flex-col border-t border-accented py-5">
            <dt class="text-sm font-medium text-toned">{{ m.label }}</dt>
            <dd class="mt-2 text-2xl font-semibold leading-none tracking-tight tabular-nums text-highlighted sm:text-5xl xl:text-6xl">{{ m.value }}</dd>
            <dd class="mt-2 text-xs text-muted">{{ m.note }}</dd>
          </div>
        </dl>
      </div>
    </section>

    <section id="capabilities" ref="overview" class="scroll-mt-20" aria-labelledby="overview-title">
      <div :class="band">
        <p class="eyebrow">Capabilities</p>
        <h2 id="overview-title" :class="h2">What your agents get besides the code.</h2>
        <ul class="mt-10 grid grid-cols-2 gap-x-4 sm:gap-x-10 lg:grid-cols-4" data-testid="capability-overview">
          <li v-for="c in CAPABILITIES" :key="c.key" class="border-t border-default">
            <NuxtLink :to="c.to" class="flex min-h-24 flex-col justify-between gap-3 py-4 font-semibold text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
              <CapabilityGlyph :capability="c.key" role="feature" />
              {{ c.title }}
            </NuxtLink>
          </li>
        </ul>
      </div>
    </section>

    <section id="validation" ref="rules" class="scroll-mt-20 border-t border-default bg-muted/40" aria-labelledby="rules-title">
      <div :class="band">
        <p class="flex items-center gap-3 text-highlighted">
          <CapabilityGlyph capability="architecture" role="section" />
          <span class="eyebrow">Deterministic validation</span>
        </p>
        <h2 id="rules-title" :class="h2">Different languages. One set of rules.</h2>
        <p class="mt-4 max-w-3xl text-lg text-muted">Write a domain boundary, an ownership rule or a protected path once, as data. Hygiene and security rules read the repository, its configuration and the change, whatever the language. When a fact is missing, the result is <span class="font-semibold text-highlighted">incomplete</span> (exit 4), never a pass.</p>

        <MechanismFlow class="mt-10" v-bind="VALIDATION_FLOW" />

        <div class="mt-12 grid gap-10 lg:grid-cols-[1fr_1.3fr]">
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
              <div v-for="r in VALIDATION_READS" :key="r.term" class="border-b border-default py-3">
                <dt class="font-semibold text-highlighted">{{ r.term }}</dt>
                <dd class="mt-0.5 text-muted">{{ r.detail }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div class="mt-14">
          <h3 class="text-2xl font-semibold tracking-tight text-highlighted">See a verdict</h3>
          <p class="mt-2 max-w-3xl text-sm text-muted">Recorded fixtures, decided by the published engine: pick a language and a case to see the source, the graph edge, the finding and the exit status.</p>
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
          <NuxtLink v-for="l in VALIDATION_LINKS" :key="l.to" :to="l.to" :class="linkRow">{{ l.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
      </div>
    </section>

    <section ref="layers" class="border-t border-default" aria-labelledby="caps">
      <div :class="band">
        <div class="flex items-start gap-8">
          <ForgeStack class="hidden h-28 w-14 shrink-0 sm:block" />
          <div>
            <p class="eyebrow">Four layers, one infrastructure</p>
            <h2 id="caps" :class="h2">Context, governance and evidence.</h2>
            <p class="mt-4 max-w-2xl text-lg text-muted">Comforge is not an agent. It is what an agent stands on. Validation is not a fifth layer: it is a check you run anywhere, and the gate governance puts before publishing.</p>
          </div>
        </div>
        <div class="mt-10"><CapabilityList /></div>
      </div>
    </section>

    <section id="workflow" ref="workflow" class="scroll-mt-20 border-t border-default" aria-labelledby="workflow-title">
      <div :class="band" class="grid gap-10 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <p class="eyebrow">The workflow</p>
          <h2 id="workflow-title" :class="h2">From a specification to a verified pull request.</h2>
          <p class="mt-4 text-muted">Five stages, step by step or played through: what each one reads, what code decides and what it leaves behind. A simulation on fixture data; nothing here touches a repository.</p>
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
      <div :class="band" class="grid gap-10 lg:grid-cols-[1fr_1.25fr]">
        <div>
          <p class="eyebrow">Recipes</p>
          <h2 id="install-title" :class="h2">Start read-only. Add writes when you want them.</h2>
          <p class="mt-4 text-muted">Path 1 needs no GitHub credential and no configuration: your agent searches what was decided. Path 2 adds governed changes with an authorization mode you choose.</p>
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
      <div :class="band">
        <h2 id="more-title" :class="h2">Go deeper when you need to.</h2>
        <ul class="mt-10 grid gap-x-10 border-t border-default lg:grid-cols-3">
          <li v-for="d in DEEPER" :key="d.to" class="border-b border-default py-4">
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
