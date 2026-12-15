<script setup lang="ts">
// The homepage places its eight chapters in the documented order
// (docs/contributing/website-frontend.md#homepage) and owns their scale. Words and derivations live
// in utils/homepage.ts; each visual reads recorded evidence itself; facts come from the generator.
import benchmarks from "../../.generated/data/benchmarks.json";
import { type Campaign, CHAPTERS, CLIENTS, campaignMethod, DEEPER, firstCommand, HERO, measuredFigures, TITLE } from "~/utils/homepage";

const { site, repository } = useSite();
useSeoMeta({
  title: TITLE,
  description: HERO.summary,
  ogTitle: `Comforge — ${TITLE}`,
  ogDescription: HERO.summary,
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
const method = campaignMethod(benchmarks.guided as unknown as Campaign);

const session = ref<HTMLElement | null>(null);
const connected = ref<HTMLElement | null>(null);
const knowledge = ref<HTMLElement | null>(null);
const governance = ref<HTMLElement | null>(null);
const delivery = ref<HTMLElement | null>(null);
const proof = ref<HTMLElement | null>(null);
const start = ref<HTMLElement | null>(null);
useReveal([session, connected, knowledge, governance, delivery, proof, start]);

// The page's scale: one inner grid (up to 96rem), one chapter rhythm, readable columns of ~60ch.
const inner = "mx-auto w-full max-w-[96rem] px-5 sm:px-8 lg:px-12";
const chapter = "py-20 sm:py-28 lg:py-36";
const link = "inline-flex min-h-11 items-center gap-1 font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)";
</script>

<template>
  <div>
    <!-- 1. The claim: full-bleed, over the ambient field. -->
    <section class="ambient-scene relative isolate overflow-hidden border-b border-default" aria-labelledby="hero-title">
      <AmbientField />
      <div :class="inner" class="flex min-h-[min(88svh,58rem)] flex-col justify-center py-16 lg:py-24">
        <p class="eyebrow">{{ HERO.kicker }}</p>
        <h1 id="hero-title" class="display-1 mt-6 text-highlighted">
          {{ HERO.headline[0] }}<br><span class="text-toned">{{ HERO.headline[1] }}</span>
        </h1>
        <div class="mt-10 grid items-center gap-10 lg:mt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-20">
          <div class="min-w-0 max-w-[60ch]">
            <p class="text-lg text-toned sm:text-xl">{{ HERO.summary }}</p>
            <div class="mt-8 flex flex-wrap gap-3">
              <UButton to="/start" size="xl" class="min-h-11" trailing-icon="i-lucide-arrow-right">Get started</UButton>
              <UButton to="#session" size="xl" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-play">Watch it work</UButton>
            </div>
            <p class="mb-2 mt-10 text-sm text-muted">Install, read-only first:</p>
            <CodeCopy compact :tabs="[{ label: 'Install command', code: installLine }]" />
            <!-- Each client with how far its setup was verified (docs/integrations/README.md#what-was-verified). -->
            <p class="mt-4 text-sm text-muted" data-testid="clients">
              Sets up
              <template v-for="(c, i) in CLIENTS" :key="c.name">{{ i ? ", " : " " }}<NuxtLink :to="c.to" class="font-semibold text-highlighted underline-offset-4 hover:underline">{{ c.name }}</NuxtLink> ({{ c.verified }})</template>.
              Apache-2.0 · <a :href="repository" target="_blank" rel="noopener" class="font-semibold text-highlighted underline-offset-4 hover:underline">GitHub</a>
            </p>
          </div>
          <!-- Static links: rendered on the server, never hydrated, so its code stays out of the page's
               preloaded chunk. -->
          <LazyConstellation hydrate-never class="min-w-0" />
        </div>
      </div>
    </section>

    <!-- 2. The recorded session: a dark band in both themes, the terminal as the visual. -->
    <section id="session" ref="session" class="code-surface scroll-mt-16" aria-labelledby="session-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow on-dark">{{ CHAPTERS.session.kicker }}</p>
            <h2 id="session-title" class="display-2 mt-4">{{ CHAPTERS.session.heading }}</h2>
          </div>
          <p class="max-w-[60ch] text-lg on-dark-muted">{{ CHAPTERS.session.lead }}</p>
        </div>
        <LazySessionReplay hydrate-on-visible class="mt-12 lg:mt-16" />
      </div>
    </section>

    <!-- 3. Connected agents: different clients, one repository context, each path's permissions. -->
    <section id="connected-agents" ref="connected" class="grid-band scroll-mt-16 border-b border-default" aria-labelledby="connected-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.connected.kicker }}</p>
            <h2 id="connected-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.connected.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.connected.lead }}</p>
            <p class="mt-2 flex flex-wrap gap-x-6">
              <NuxtLink :to="CHAPTERS.connected.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.connected.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
              <NuxtLink :to="CHAPTERS.connected.quickstart.to" class="text-highlighted" :class="link">{{ CHAPTERS.connected.quickstart.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
        </div>
        <LazyClientPaths hydrate-on-visible class="mt-12 lg:mt-16" />
        <LazyAgentRelay hydrate-on-visible class="mt-14 lg:mt-20" />
      </div>
    </section>

    <!-- 4. Repository intelligence: text left, the convergence right. -->
    <section id="knowledge" ref="knowledge" class="scroll-mt-16 border-b border-default bg-muted/50" aria-labelledby="knowledge-title">
      <div :class="[inner, chapter]" class="grid gap-12 xl:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] xl:items-center xl:gap-16">
        <div class="max-w-[60ch]">
          <p class="eyebrow">{{ CHAPTERS.knowledge.kicker }}</p>
          <h2 id="knowledge-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.knowledge.heading }}</h2>
          <p class="mt-6 text-lg text-toned">{{ CHAPTERS.knowledge.lead }}</p>
          <NuxtLink :to="CHAPTERS.knowledge.link.to" class="mt-4 text-highlighted" :class="link">{{ CHAPTERS.knowledge.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
        <ContextFlow class="min-w-0" />
      </div>
    </section>

    <!-- 5. Governance: what is blocked, what is advisory, and where each holds; then architecture rules. -->
    <section id="governance" ref="governance" class="scroll-mt-16" aria-labelledby="governance-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.governance.kicker }}</p>
            <h2 id="governance-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.governance.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.governance.lead }}</p>
            <NuxtLink :to="CHAPTERS.governance.link.to" class="mt-2 text-highlighted" :class="link">{{ CHAPTERS.governance.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
        </div>
        <LazyOperationGate hydrate-on-visible class="mt-12 lg:mt-16" />

        <div id="validation" class="mt-20 scroll-mt-16 border-t border-default pt-12 lg:mt-28" data-testid="validation">
          <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
            <h3 class="text-3xl font-semibold tracking-tight text-highlighted sm:text-4xl">{{ CHAPTERS.validation.heading }}</h3>
            <p class="max-w-[60ch] text-toned">
              {{ CHAPTERS.validation.lead }}
              <NuxtLink :to="CHAPTERS.validation.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.validation.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
          <ValidationVerdicts class="mt-8" />
          <UCollapsible class="mt-6">
            <UButton color="neutral" variant="outline" class="min-h-11" trailing-icon="i-lucide-chevron-down" data-testid="validation-try">Try each language</UButton>
            <template #content>
              <div class="pt-6">
                <LazyValidationDemo />
              </div>
            </template>
          </UCollapsible>
        </div>
      </div>
    </section>

    <!-- 6. Delivery: one recorded initiative, stage by stage. -->
    <section id="workflow" ref="delivery" class="grid-band scroll-mt-16 border-y border-default bg-muted/50" aria-labelledby="delivery-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.delivery.kicker }}</p>
            <h2 id="delivery-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.delivery.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.delivery.lead }}</p>
            <NuxtLink :to="CHAPTERS.delivery.link.to" prefetch-on="interaction" class="mt-2 text-highlighted" :class="link">{{ CHAPTERS.delivery.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
        </div>
        <DeliveryTrail class="mt-12 lg:mt-16" />
      </div>
    </section>

    <!-- 7. Proof: the figures, oversized, each under its condition, with the method beside them. -->
    <section id="proof" ref="proof" class="code-surface grid-band scroll-mt-16" aria-labelledby="measured">
      <div :class="[inner, chapter]">
        <p class="eyebrow on-dark">{{ CHAPTERS.proof.kicker }}</p>
        <h2 id="measured" class="display-2 mt-4">{{ CHAPTERS.proof.heading }}</h2>
        <dl class="mt-12 grid gap-x-16 gap-y-12 md:grid-cols-2" data-testid="proof-figures">
          <div v-for="m in measured" :key="m.label" class="figure-cell min-w-0 border-t border-(--site-code-border) pt-5">
            <dt class="text-sm font-medium on-dark-muted">{{ m.label }}</dt>
            <dd class="figure mt-3 tabular-nums">{{ m.value }}</dd>
            <dd class="mt-3 text-sm on-dark-muted">{{ m.note }}</dd>
          </div>
        </dl>
        <dl class="mt-14 grid gap-x-10 gap-y-4 border-t border-(--site-code-border) pt-6 text-sm lg:grid-cols-3" data-testid="proof-method">
          <div v-for="r in method" :key="r.term">
            <dt class="font-semibold">{{ r.term }}</dt>
            <dd class="mt-1 on-dark-muted">{{ r.detail }}</dd>
          </div>
        </dl>
        <p class="mt-6 flex flex-wrap gap-x-8 text-sm">
          <NuxtLink :to="CHAPTERS.proof.link.to" :class="link" class="dark-link">{{ CHAPTERS.proof.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink :to="CHAPTERS.proof.negative.to" :class="link" class="dark-link">{{ CHAPTERS.proof.negative.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
      </div>
    </section>

    <!-- 8. The way in: the setup prompt, the install paths and the docs. -->
    <section id="start" ref="start" class="scroll-mt-16" aria-labelledby="start-title">
      <div :class="[inner, chapter]" class="grid gap-14 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-20">
        <div class="min-w-0">
          <p class="eyebrow">{{ CHAPTERS.start.kicker }}</p>
          <h2 id="start-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.start.heading }}</h2>
          <p class="mt-6 max-w-[60ch] text-lg text-toned">{{ CHAPTERS.start.lead }}</p>
          <LazyAgentSetup hydrate-on-visible class="mt-10" />
        </div>
        <div class="min-w-0 xl:pt-16">
          <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" />
          <p class="mt-3 text-sm text-muted">{{ v["docs.recipes"] }} {{ condition["docs.recipes"] }}.</p>
          <ul class="mt-10 grid grid-cols-2 gap-x-8 border-t border-default sm:grid-cols-3" aria-label="Documentation">
            <li v-for="d in DEEPER" :key="d.to" class="border-b border-default">
              <NuxtLink :to="d.to" class="w-full justify-between py-2 text-highlighted" :class="link">{{ d.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* The page's type scale (#162): a fluid display size for the hero (80–112 px on a desktop, 36–48 px
   on a phone) and for chapter headings (48–72 px, 36 px on a phone); oversized figures for proof. */
.display-1 {
  font-size: clamp(2.375rem, 1.2rem + 5.6vw, 7rem);
  line-height: 1;
  font-weight: 650;
  letter-spacing: -0.045em;
  text-wrap: balance;
}
.display-2 {
  font-size: clamp(2.25rem, 1.5rem + 3vw, 4.5rem);
  line-height: 1.04;
  font-weight: 650;
  letter-spacing: -0.035em;
  text-wrap: balance;
}
/* Sized to its own cell, not the viewport: the widest figure ("3.83→4.25", about 4.9 em) fits its
   column whatever the fallback font's metrics (CI's Linux fonts run wider than macOS's). */
.figure-cell { container-type: inline-size; }
.figure {
  font-size: clamp(2.75rem, 16cqi, 7rem);
  line-height: 0.95;
  font-weight: 650;
  letter-spacing: -0.05em;
}
/* On a code-surface band (dark in both themes), text and links take the panel's own colours. */
.on-dark { color: var(--site-code-fg); }
.on-dark-muted { color: var(--site-code-muted); }
.dark-link { color: var(--site-code-fg); }
.dark-link:focus-visible { outline-color: var(--site-code-fg); }
</style>
