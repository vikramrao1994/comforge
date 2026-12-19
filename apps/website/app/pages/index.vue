<script setup lang="ts">
// The homepage places its claim and eight chapters in the documented order
// (docs/contributing/website-frontend.md#homepage) and owns their scale. Words and derivations live
// in utils/homepage.ts; each visual reads recorded evidence itself; facts come from the generator.
import benchmarks from "../../.generated/data/benchmarks.json";
import { type Campaign, CHAPTERS, campaignMethod, DEEPER, HERO, measuredFigures, TITLE } from "~/utils/homepage";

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
const measured = measuredFigures(v, condition);
const method = campaignMethod(benchmarks.guided as unknown as Campaign);

const session = ref<HTMLElement | null>(null);
const connected = ref<HTMLElement | null>(null);
const knowledge = ref<HTMLElement | null>(null);
const governance = ref<HTMLElement | null>(null);
const delivery = ref<HTMLElement | null>(null);
const proof = ref<HTMLElement | null>(null);
const start = ref<HTMLElement | null>(null);
useReveal([connected, session, knowledge, governance, delivery, proof, start]);

// The page's scale: one inner grid (up to 96rem), one chapter rhythm, readable columns of ~60ch.
const inner = "mx-auto w-full max-w-[96rem] px-5 sm:px-8 lg:px-12";
const chapter = "py-20 sm:py-28 lg:py-36";
const link = "inline-flex min-h-11 items-center gap-1 font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)";
</script>

<template>
  <div>
    <!-- 1. The claim: the headline, the actions and, as the product's picture, a capture of the
         desktop application's inbox (#190): the released window over synthetic data, labelled as
         such, and one optional interface. Install and client detail are in adoption (#start). -->
    <section class="ambient-scene relative isolate overflow-hidden border-b border-default" aria-labelledby="hero-title">
      <AmbientField />
      <div class="hero-grid grid-band pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />
      <div :class="inner" class="flex min-h-[min(88svh,58rem)] flex-col justify-center py-14 lg:py-20">
        <p class="eyebrow">{{ HERO.kicker }}</p>
        <h1 id="hero-title" class="display-1 mt-6 text-highlighted">
          {{ HERO.headline[0] }}<br><span class="text-toned">{{ HERO.headline[1] }}</span>
        </h1>
        <div class="mt-8 grid items-start gap-10 lg:mt-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-10">
          <div class="min-w-0 max-w-[52ch]">
            <!-- The positioning, prominent and directly under the headline (#165, revision 2). -->
            <p class="text-xl font-semibold tracking-tight text-highlighted sm:text-3xl" data-testid="hero-promise">{{ HERO.promise }}</p>
            <p class="mt-3 text-lg text-toned sm:text-xl">{{ HERO.summary }}</p>
            <div class="mt-8 flex flex-wrap gap-3">
              <UButton to="/start" size="xl" class="min-h-11" trailing-icon="i-lucide-arrow-right">Get started</UButton>
              <UButton to="#session" size="xl" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-play">Watch it work</UButton>
              <UButton :to="HERO.desktop.to" size="xl" class="min-h-11" color="neutral" variant="ghost" trailing-icon="i-lucide-arrow-right">{{ HERO.desktop.label }}</UButton>
            </div>
            <!-- What "no lock-in" means here, and what it does not (#165, revision 2). -->
            <p class="mt-6 text-sm text-muted" data-testid="hero-qualifier">{{ HERO.qualifier }}</p>
          </div>
          <!-- One static image per theme: rendered on the server, nothing to hydrate. Not fetched
               eagerly: the headline is the first paint that matters, and on a slow connection an
               eager image delayed it by about half a second (docs/reports/website-desktop-001.md). -->
          <ProductCapture name="inbox" :caption="HERO.desktop.caption" class="min-w-0" data-hero-capture />
        </div>
      </div>
    </section>

    <!-- 2. Connected agents, directly after the claim (#165, revisions 1 and 2): the handoff between
         existing clients through the repository, then which client takes which path. -->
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
              <NuxtLink :to="CHAPTERS.connected.proof.to" class="text-highlighted" :class="link">{{ CHAPTERS.connected.proof.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
        </div>
        <!-- The map of what Comforge connects (the hero's visual until #190): static links, rendered
             on the server and never hydrated, so its code stays out of the page's preloaded chunk. -->
        <LazyConstellation hydrate-never class="mx-auto mt-10 min-w-0 max-w-4xl max-lg:-mx-3" />
        <LazyAgentRelay hydrate-on-visible class="mt-12 lg:mt-16" />
        <LazyClientPaths hydrate-on-visible class="mt-14 lg:mt-20" />
      </div>
    </section>

    <!-- 3. The recorded session: a dark band in both themes, the terminal as the visual. -->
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

        <!-- A policy change under review, in the desktop application: the same engine's verdict. -->
        <div id="policy-review" class="mt-20 scroll-mt-16 border-t border-default pt-12 lg:mt-28" data-testid="policy-review">
          <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16">
            <div>
              <h3 class="text-3xl font-semibold tracking-tight text-highlighted sm:text-4xl">{{ CHAPTERS.policy.heading }}</h3>
              <p class="mt-4 max-w-[60ch] text-toned">{{ CHAPTERS.policy.lead }}</p>
              <p class="mt-2 flex flex-wrap gap-x-6">
                <NuxtLink :to="CHAPTERS.policy.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.policy.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
                <NuxtLink :to="CHAPTERS.policy.tdd.to" class="text-highlighted" :class="link">{{ CHAPTERS.policy.tdd.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
              </p>
            </div>
            <ProductCapture name="policy-review" class="min-w-0" />
          </div>
        </div>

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
        <p class="mt-6 max-w-[60ch] text-lg on-dark-muted">{{ CHAPTERS.proof.lead }}</p>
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
          <!-- Portability and incremental adoption, as implemented (#165, revision 2). -->
          <p class="mt-3 max-w-[60ch] text-toned" data-testid="portable">
            {{ CHAPTERS.start.portable }}
            <NuxtLink :to="CHAPTERS.start.adopt.to" class="text-highlighted" :class="link">{{ CHAPTERS.start.adopt.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </p>
          <LazyAgentSetup hydrate-on-visible class="mt-10" />
        </div>
        <div class="min-w-0 xl:pt-16">
          <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" />
          <p class="mt-3 text-sm text-muted">
            {{ v["docs.recipes"] }} {{ condition["docs.recipes"] }}. Apache-2.0 ·
            <a :href="repository" target="_blank" rel="noopener" class="font-semibold text-highlighted underline-offset-4 hover:underline">GitHub</a>
          </p>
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
/* The hero's grid: the precision grid at a larger module, full-bleed, fading out from the
   capture so it reads as the surface the window sits on, not as a pattern over the headline. */
.hero-grid {
  background-size: 72px 72px;
  mask-image: radial-gradient(ellipse 75% 85% at 68% 62%, black 20%, transparent 78%);
}
@media (max-width: 1023px) {
  .hero-grid { mask-image: radial-gradient(ellipse 110% 50% at 50% 78%, black 20%, transparent 80%); }
}
/* On a code-surface band (dark in both themes), text and links take the panel's own colours. */
.on-dark { color: var(--site-code-fg); }
.on-dark-muted { color: var(--site-code-muted); }
.dark-link { color: var(--site-code-fg); }
.dark-link:focus-visible { outline-color: var(--site-code-fg); }
</style>
