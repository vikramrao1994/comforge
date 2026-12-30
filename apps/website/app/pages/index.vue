<script setup lang="ts">
// The homepage places its chapters in the documented order
// (docs/contributing/website-frontend.md#homepage) and owns their scale. Words and derivations live
// in utils/homepage.ts; each visual reads recorded evidence itself; facts come from the generator.
// Every anchor the page had before #203 still lands on the content it names.
import benchmarks from "../../.generated/data/benchmarks.json";
import outcomes from "../../.generated/data/outcomes.json";
import { type Campaign, CHAPTERS, CLIENTS, campaignMethod, DEEPER, FACTORY, HERO, measuredFigures, outcomesOf, PILLARS, STACKS, TITLE } from "~/utils/homepage";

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
const OUTCOMES = outcomesOf(outcomes);
const method = campaignMethod(benchmarks.guided as unknown as Campaign);

const factory = ref<HTMLElement | null>(null);
const capabilities = ref<HTMLElement | null>(null);
const adaptability = ref<HTMLElement | null>(null);
const connected = ref<HTMLElement | null>(null);
const knowledge = ref<HTMLElement | null>(null);
const workflow = ref<HTMLElement | null>(null);
const studio = ref<HTMLElement | null>(null);
const governance = ref<HTMLElement | null>(null);
const proof = ref<HTMLElement | null>(null);
const start = ref<HTMLElement | null>(null);
useReveal([factory, capabilities, adaptability, connected, knowledge, workflow, governance, proof, studio, start]);
/** The second action goes to the scene, and plays it: counted, so that a press before the scene is live is kept. */
const asked = useState("comforge-handoff-asked", () => 0);

// The page's scale: one inner grid (up to 96rem), one chapter rhythm, readable columns of ~60ch.
const inner = "mx-auto w-full max-w-[96rem] px-5 sm:px-8 lg:px-12";
const chapter = "py-16 sm:py-20 lg:py-24";
const link = "inline-flex min-h-11 items-center gap-1 font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)";
const more = "min-h-11 cursor-pointer py-3 font-semibold text-highlighted";
</script>

<template>
  <!-- Large text: a long word breaks before it makes its column, and so the page, wider than the screen. -->
  <div class="wrap-anywhere">
    <!-- 1. The claim, the four pillars, and the work that shows it: six recorded steps of one run. -->
    <section class="ambient-scene relative isolate overflow-hidden border-b border-default" aria-labelledby="hero-title">
      <AmbientField />
      <div class="hero-grid grid-band pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />
      <!-- Anchored at the top, not centered: while the page streams in, centering moves the
           headline up as the rest arrives (CLS 0.046–0.060 on a slow load; R5 on #206). -->
      <div :class="inner" class="grid items-start gap-3 py-2 sm:gap-6 sm:py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:py-10">
        <div class="min-w-0">
          <p class="eyebrow max-[359px]:sr-only">{{ HERO.kicker }}</p>
          <h1 id="hero-title" class="display-1 mt-2 text-highlighted sm:mt-5">
            {{ HERO.headline[0] }}<br><span class="text-toned">{{ HERO.headline[1] }}</span>
          </h1>
          <!-- The smallest phones show the scene in the first screen instead of the second half of each. -->
          <p class="max-[359px]:sr-only mt-3 max-w-[46ch] text-toned sm:mt-6 sm:text-lg">{{ HERO.summary }}</p>
          <p class="mt-1 max-w-[46ch] font-semibold text-highlighted sm:mt-3 sm:text-lg" data-testid="hero-control"><span class="block max-[359px]:hidden">{{ HERO.control[0] }}</span> {{ HERO.control[1] }}</p>
          <div class="hero-actions mt-3 flex flex-wrap gap-2 sm:mt-8 sm:gap-3">
            <UButton to="/start" size="xl" class="min-h-11" icon="i-lucide-terminal">Get started</UButton>
            <UButton to="#handoff" size="xl" class="min-h-11" color="neutral" variant="outline" icon="i-lucide-play" @click="asked += 1">See the factory in action</UButton>
          </div>
        </div>
        <!-- On a phone the scene comes right after the actions; beside it, on a desktop, the rest of the claim. -->
        <LazyRepositoryContextScene hydrate-on-idle class="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1" />
        <div class="min-w-0">
          <ul class="grid gap-x-6 gap-y-2 pb-2 sm:grid-cols-2" aria-label="What it is built on" data-testid="pillars">
            <li v-for="p in PILLARS" :key="p.name" class="border-t border-default pt-1"><NuxtLink :to="p.to" class="text-highlighted" :class="link">{{ p.name }}</NuxtLink><p class="text-sm text-toned">{{ p.says }}</p></li>
          </ul>
          <ul class="flex flex-wrap gap-x-5 text-sm" aria-label="Ways to use it">
            <li v-for="s in HERO.surfaces" :key="s.to"><NuxtLink :to="s.to" no-prefetch class="text-highlighted" :class="link">{{ s.label }}</NuxtLink></li>
          </ul>
          <!-- What "no lock-in" means here, and what it does not (#165, revision 2). -->
          <p class="mt-3 max-w-[60ch] text-sm text-muted" data-testid="hero-qualifier">{{ HERO.qualifier }}</p>
        </div>
      </div>
      <!-- Not prefetched, as the ways in above: a visible link fetches its page's code, and here that
           was 46 kB on a phone before anything was pressed (#227, R3).
           The clients it sets up, each with how far that was verified: a configuration is not support. -->
      <div :class="inner" class="border-t border-default py-5">
        <ul class="flex flex-wrap gap-x-8 gap-y-1 text-sm" aria-label="Clients, and how far each was verified" data-testid="hero-clients">
          <li class="inline-flex min-h-11 items-center text-toned">{{ HERO.clients }}</li>
          <li v-for="c in CLIENTS" :key="c.name" class="text-muted"><NuxtLink :to="c.to" no-prefetch class="text-highlighted" :class="link">{{ c.name }}</NuxtLink> {{ c.verified }}</li>
        </ul>
      </div>
    </section>

    <!-- 1b. The factory's parts: a map of what there is, each with whether it is needed. -->
    <section id="factory" ref="factory" class="scroll-mt-16 border-b border-default bg-muted/50" aria-labelledby="factory-title">
      <div :class="[inner, chapter]" class="grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div>
          <p class="eyebrow">{{ CHAPTERS.factory.kicker }}</p>
          <h2 id="factory-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.factory.heading }}</h2>
        </div>
        <ol data-testid="factory">
          <li v-for="f in FACTORY" :key="f.part" class="grid items-baseline gap-x-6 border-t border-default py-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
            <NuxtLink :to="f.to" no-prefetch class="text-highlighted" :class="link">{{ f.part }}</NuxtLink><span class="text-toned">{{ f.is }}</span><small class="text-muted">{{ f.need }}</small>
          </li>
        </ol>
      </div>
    </section>

    <!-- 2. Assurance: five layers, each with its question, its evidence and how it can end. -->
    <section id="capabilities" ref="capabilities" class="scroll-mt-16 border-b border-default" aria-labelledby="capabilities-title">
      <div :class="[inner, chapter]">
        <p class="eyebrow">{{ CHAPTERS.capabilities.kicker }}</p>
        <h2 id="capabilities-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.capabilities.heading }}</h2>
        <p class="mt-4 max-w-[60ch] text-lg text-toned">{{ CHAPTERS.capabilities.lead }}</p>
        <LazyAssuranceLayers hydrate-never class="mt-10" />
        <LazyModelExample hydrate-on-visible />
      </div>
    </section>

    <!-- 3. Adaptability: three ways to take it up, each whole by itself. -->
    <section id="adaptability" ref="adaptability" class="scroll-mt-16 border-b border-default" aria-labelledby="adaptability-title">
      <div :class="[inner, chapter]">
        <p class="eyebrow">{{ CHAPTERS.adaptability.kicker }}</p>
        <h2 id="adaptability-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.adaptability.heading }}</h2>
        <p class="mt-4 max-w-[60ch] text-lg text-toned">{{ CHAPTERS.adaptability.lead }}</p>
        <ul class="mt-10 grid gap-x-12 gap-y-8 lg:grid-cols-3" data-testid="stacks">
          <li v-for="s in STACKS" :key="s.name" class="flex min-w-0 flex-col border-t border-default pt-4">
            <h3 class="text-xl font-semibold tracking-tight text-highlighted">{{ s.name }}</h3>
            <p class="mt-1 text-toned">{{ s.with.join(" + ") }}</p>
            <p class="mt-1 text-sm text-muted">{{ s.uses }}</p>
            <code class="my-3 overflow-x-auto rounded-lg bg-muted p-3 text-sm whitespace-nowrap">{{ s.code }}</code>
            <NuxtLink :to="s.link.to" no-prefetch class="mt-auto text-highlighted" :class="link">{{ s.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </li>
        </ul>
      </div>
    </section>

    <!-- 4. Interoperability: what agents share through the repository, the recorded handoff, and
         (on request) how a session finds what was decided and which client takes which path. -->
    <section id="connected-agents" ref="connected" class="grid-band scroll-mt-16 border-b border-default bg-muted/50" aria-labelledby="connected-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.connected.kicker }}</p>
            <h2 id="connected-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.connected.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.connected.lead }}</p>
            <p class="mt-1 flex flex-wrap gap-x-6">
              <NuxtLink :to="CHAPTERS.connected.quickstart.to" class="text-highlighted" :class="link">{{ CHAPTERS.connected.quickstart.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
              <NuxtLink :to="CHAPTERS.connected.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.connected.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
        </div>
        <LazyAgentRelay hydrate-on-visible class="mt-10" />
        <div class="mt-8 border-t border-default">
          <details class="border-b border-default" data-testid="client-paths-disclosure">
            <summary :class="more">{{ CHAPTERS.connected.paths }}</summary>
            <LazyClientPaths hydrate-on-visible class="mb-6 mt-2" />
          </details>
        </div>
      </div>
    </section>

    <!-- 4b. Shared knowledge: the records of a recorded switch between agents, and how one is found and cited. -->
    <section id="knowledge" ref="knowledge" class="scroll-mt-16 border-b border-default" aria-labelledby="knowledge-title" data-testid="knowledge">
      <div :class="[inner, chapter]">
        <p class="eyebrow">{{ CHAPTERS.knowledge.kicker }}</p>
        <h2 id="knowledge-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.knowledge.heading }}</h2>
        <p class="mt-4 max-w-[60ch] text-lg text-toned">{{ CHAPTERS.knowledge.lead }}</p>
        <LazyKnowledgeLedger hydrate-on-visible class="mt-10" />
        <h3 class="mt-14 text-2xl font-semibold tracking-tight text-highlighted">{{ CHAPTERS.knowledge.found }}</h3>
        <p class="mt-2 flex flex-wrap items-center gap-x-6 text-toned">
          {{ CHAPTERS.knowledge.search }}
          <NuxtLink v-for="l in [CHAPTERS.knowledge.link, CHAPTERS.knowledge.hybrid, CHAPTERS.knowledge.recipe, CHAPTERS.knowledge.demo]" :key="l.to" :to="l.to" no-prefetch class="text-highlighted" :class="link">{{ l.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
        <ContextFlow class="mt-6 min-w-0" />
      </div>
    </section>

    <!-- 5. The interactive workflow: real runs, one scenario at a time. -->
    <section id="workflow" ref="workflow" class="scroll-mt-16 border-b border-default" aria-labelledby="workflow-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.workflow.kicker }}</p>
            <h2 id="workflow-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.workflow.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.workflow.lead }}</p>
            <p id="ledger" class="mt-1 scroll-mt-16 text-sm text-muted">{{ CHAPTERS.workflow.ledger }}</p>
            <NuxtLink :to="CHAPTERS.workflow.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.workflow.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
        </div>
        <LazyWorkflowPlayground hydrate-on-visible class="mt-10" />
      </div>
    </section>

    <!-- 5b. Governance: what is blocked and where it holds, and architecture rules. -->
    <section id="governance" ref="governance" class="scroll-mt-16" aria-labelledby="governance-title">
      <div :class="[inner, chapter]">
        <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.governance.kicker }}</p>
            <h2 id="governance-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.governance.heading }}</h2>
          </div>
          <div class="max-w-[60ch]">
            <p class="text-lg text-toned">{{ CHAPTERS.governance.lead }}</p>
            <NuxtLink :to="CHAPTERS.governance.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.governance.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
        </div>
        <LazyOperationGate hydrate-on-visible class="mt-10" />

        <div id="validation" class="mt-14 scroll-mt-16 border-t border-default pt-10" data-testid="validation">
          <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
            <h3 class="text-2xl font-semibold tracking-tight text-highlighted sm:text-3xl">{{ CHAPTERS.validation.heading }}</h3>
            <p class="max-w-[60ch] text-toned">
              {{ CHAPTERS.validation.lead }}
              <NuxtLink :to="CHAPTERS.validation.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.validation.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
          <ValidationVerdicts class="mt-6" />
          <UCollapsible class="mt-4">
            <UButton color="neutral" variant="outline" class="min-h-11" icon="i-lucide-languages" trailing-icon="i-lucide-chevron-down" data-testid="validation-try">Try each language</UButton>
            <template #content>
              <div class="pt-6">
                <LazyValidationDemo />
              </div>
            </template>
          </UCollapsible>
        </div>
      </div>
    </section>

    <!-- 6. Evidence: what checks found and what their repairs passed; then, on request, what a campaign measured. -->
    <section ref="proof" aria-labelledby="measured">
      <div :class="[inner, chapter]">
        <div id="proof" class="code-surface scroll-mt-16 rounded-2xl p-6 sm:p-10" data-testid="proof">
          <p class="eyebrow on-dark">{{ CHAPTERS.proof.kicker }}</p>
          <h2 id="measured" class="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{{ CHAPTERS.proof.heading }}</h2>
          <p class="mt-2 max-w-[60ch] on-dark-muted">{{ CHAPTERS.proof.lead }}</p>
          <!-- One comparison to a row: what was wrong, and the same question after its repair. -->
          <div class="mt-8 grid gap-8" data-testid="proof-outcomes">
            <div v-for="o in OUTCOMES" :key="o.name" class="outcome">
              <h3>{{ o.name }}</h3>
              <p v-for="r in [o.before, o.after]" :key="r.figure"><b>{{ r.figure }}</b> {{ r.says }}</p>
              <p>{{ o.limit }} <NuxtLink :to="o.link.to" no-prefetch class="dark-link">{{ o.link.label }}</NuxtLink></p>
            </div>
          </div>
          <details class="mt-8 border-t border-(--site-code-border)" data-testid="proof-efficiency">
            <summary class="min-h-11 cursor-pointer py-3 font-semibold">{{ CHAPTERS.proof.efficiency }}</summary>
            <p class="max-w-[60ch] text-sm on-dark-muted">{{ CHAPTERS.proof.efficiencyLead }}</p>
          <dl class="mt-4 grid gap-x-10 gap-y-8 sm:grid-cols-2 xl:grid-cols-4" data-testid="proof-figures">
            <div v-for="m in measured" :key="m.label" class="figure-cell min-w-0 border-t border-(--site-code-border) pt-4">
              <dt class="text-sm font-medium on-dark-muted">{{ m.label }}</dt>
              <dd class="figure mt-2 tabular-nums">{{ m.value }}</dd>
              <dd class="mt-2 text-xs on-dark-muted">{{ m.note }}</dd>
            </div>
          </dl>
          <details class="mt-6 text-sm" data-testid="proof-method">
            <summary class="min-h-11 cursor-pointer py-3 font-semibold">How it was measured</summary>
            <dl class="grid gap-x-10 gap-y-4 lg:grid-cols-3">
              <div v-for="r in method" :key="r.term">
                <dt class="font-semibold">{{ r.term }}</dt>
                <dd class="mt-1 on-dark-muted">{{ r.detail }}</dd>
              </div>
            </dl>
          </details>
          <p class="mt-2 flex flex-wrap gap-x-8 text-sm">
            <NuxtLink :to="CHAPTERS.proof.link.to" :class="link" class="dark-link">{{ CHAPTERS.proof.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            <NuxtLink :to="CHAPTERS.proof.negative.to" :class="link" class="dark-link">{{ CHAPTERS.proof.negative.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </p>
          </details>
        </div>
      </div>
    </section>

    <!-- 7. Comforge Studio: optional, local, a developer preview; a policy change under review. -->
    <section id="studio" ref="studio" class="scroll-mt-16 border-b border-default bg-muted/50" aria-labelledby="studio-title">
      <div :class="[inner, chapter]" class="grid gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16">
        <div class="max-w-[52ch]">
          <p class="eyebrow">{{ CHAPTERS.studio.kicker }}</p>
          <h2 id="studio-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.studio.heading }}</h2>
          <p class="mt-5 text-lg text-toned">{{ CHAPTERS.studio.lead }}</p>
          <div class="mt-6 flex flex-wrap gap-3">
            <UButton :to="CHAPTERS.studio.link.to" size="lg" class="min-h-11" icon="i-lucide-download">{{ CHAPTERS.studio.link.label }}</UButton>
          </div>
          <div id="policy-review" class="mt-10 scroll-mt-16 border-t border-default pt-6" data-testid="policy-review">
            <h3 class="text-xl font-semibold tracking-tight text-highlighted">{{ CHAPTERS.policy.heading }}</h3>
            <p class="mt-2 text-toned">{{ CHAPTERS.policy.lead }}</p>
            <p class="mt-1 flex flex-wrap gap-x-6">
              <NuxtLink :to="CHAPTERS.policy.link.to" class="text-highlighted" :class="link">{{ CHAPTERS.policy.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
            </p>
          </div>
        </div>
        <ProductCapture name="policy-review" :caption="CHAPTERS.policy.caption" class="min-w-0 self-end" />
        <!-- The work itself: the released window in a tour, and the CLI in a recorded terminal. -->
        <div id="session" class="scroll-mt-16 border-t border-default pt-12 lg:col-span-2" role="group" aria-labelledby="session-title">
        <div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <p class="eyebrow">{{ CHAPTERS.session.kicker }}</p>
            <h3 id="session-title" class="mt-3 text-2xl font-semibold tracking-tight text-highlighted sm:text-3xl">{{ CHAPTERS.session.heading }}</h3>
          </div>
          <p class="max-w-[60ch] text-lg text-toned">{{ CHAPTERS.session.lead }}</p>
        </div>
        <MediaPlayer media="studio-tour" class="mt-10" />
        <details class="mt-6" data-testid="session-disclosure">
          <summary :class="more">{{ CHAPTERS.session.replay }}</summary>
          <!-- The session's own dark band, as before #203: its colours are the code surface's. -->
          <div class="code-surface mt-2 rounded-2xl p-4 sm:p-8">
            <ClientOnly>
              <LazySessionReplay />
              <!-- It plays only with JavaScript, and is closed until asked for: without it, the runs themselves (#239). -->
              <template #fallback>
                <p class="flex flex-wrap gap-x-6" data-testid="session-transcripts">
                  <NuxtLink v-for="t in ['decision-search', 'security-blocked-regression', 'first-workflow']" :key="t" :to="`/docs/demos/${t}`" no-prefetch class="dark-link" :class="link">{{ t }}</NuxtLink>
                </p>
              </template>
            </ClientOnly>
          </div>
        </details>
        </div>
      </div>
    </section>

    <!-- 8. The way in: the setup prompt, the install paths and the docs. -->
    <section id="start" ref="start" class="scroll-mt-16 border-t border-default" aria-labelledby="start-title">
      <div :class="[inner, chapter]" class="grid gap-12 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-20">
        <div class="min-w-0">
          <p class="eyebrow">{{ CHAPTERS.start.kicker }}</p>
          <h2 id="start-title" class="display-2 mt-4 text-highlighted">{{ CHAPTERS.start.heading }}</h2>
          <p class="mt-5 max-w-[60ch] text-lg text-toned">{{ CHAPTERS.start.lead }}</p>
          <!-- Portability and incremental adoption, as implemented (#165, revision 2). -->
          <p class="mt-3 max-w-[60ch] text-toned" data-testid="portable">
            {{ CHAPTERS.start.portable }}
            <NuxtLink :to="CHAPTERS.start.adopt.to" class="text-highlighted" :class="link">{{ CHAPTERS.start.adopt.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </p>
          <LazyAgentSetup hydrate-on-visible class="mt-8" />
        </div>
        <div class="min-w-0 xl:pt-16">
          <CodeCopy :tabs="tabs" source="/docs/getting-started/quickstart-cli" />
          <p class="mt-3 text-sm text-muted">
            {{ v["docs.recipes"] }} {{ condition["docs.recipes"] }}. Apache-2.0 ·
            <a :href="repository" target="_blank" rel="noopener" class="font-semibold text-highlighted underline-offset-4 hover:underline">GitHub</a>
          </p>
          <ul class="mt-8 grid grid-cols-2 gap-x-8 border-t border-default sm:grid-cols-3" aria-label="Documentation">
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
/* The page's type scale (#162, #203, #227): a fluid display size for the hero, beside its scene (60–76 px
   on a desktop, 38–48 px on a phone) and for chapter headings (48–64 px, 36 px on a phone); figures sized to
   their cell. */
.display-1 {
  overflow-wrap: anywhere;
  font-size: clamp(2.375rem, 1.55rem + 2.6vw, 4.75rem);
  line-height: 1;
  font-weight: 650;
  letter-spacing: -0.045em;
  text-wrap: balance;
}
/* The smallest phones: the headline in three lines and both actions in one row. */
@media (max-width: 479px) {
  .hero-actions :deep(.iconify) { display: none; }
  .hero-actions > * { padding-inline: 0.75rem; font-size: 0.9375rem; }
}
@media (max-width: 359px) { .display-1 { font-size: 1.75rem; margin-top: 0; } }
.display-2 {
  font-size: clamp(2.25rem, 1.4rem + 2.6vw, 4rem);
  line-height: 1.04;
  font-weight: 650;
  letter-spacing: -0.035em;
  text-wrap: balance;
}
/* Sized to its own cell, not the viewport: the widest figure ("3.83→4.25", about 4.9 em) fits its
   column whatever the fallback font's metrics (CI's Linux fonts run wider than macOS's). */
.figure-cell { container-type: inline-size; }
.figure {
  font-size: clamp(2.25rem, 16cqi, 4.5rem);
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
/* On a code surface (dark in both themes), text and links take the panel's own colours. */
.on-dark { color: var(--site-code-fg); }
.on-dark-muted { color: var(--site-code-muted); }
.dark-link { color: var(--site-code-fg); }
/* A question, before its repair and after it, and under them what neither says. */
.outcome { display: grid; gap: 0.75rem 2.5rem; padding-top: 1rem; border-top: 1px solid var(--site-code-border); color: var(--site-code-muted); }
.outcome h3, .outcome b { color: var(--site-code-fg); font-weight: 600; }
.outcome b { display: block; font-size: 1.5rem; }
.outcome p:last-child { font-size: 0.875rem; }
.outcome a { text-decoration: underline; }
@media (min-width: 1024px) { .outcome { grid-template-columns: 14rem 1fr 1fr; } .outcome p:last-child { grid-column: 2 / -1; } }
.dark-link:focus-visible { outline-color: var(--site-code-fg); }
#proof summary { color: var(--site-code-fg); }
</style>
