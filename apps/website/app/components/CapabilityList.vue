<script setup lang="ts">
// The four layers as chapters, in the order of the forge stack in the workflow: what the layer
// does, how it works (one small schematic), the boundary it keeps, where the reference lives, and
// what it produced, at a glance (LayerProof, from recorded output).
// Typography and hairlines, not cards. Each chapter is named by its number and section glyph; the
// forge stack introduces the four once, beside the section heading (pages/index.vue). On wide
// screens the explanation and the schematic swap sides from one chapter to the next; the reading
// order (the DOM) never changes.
import { type CapabilityKey, ICON_ROLE } from "~/utils/capabilities";

/** Chapters whose proof is a sequence read left to right take the full width. */
const wide = (id: string) => id === "governance" || id === "ledger";
/** Split chapters alternate: the second one (artifacts) puts its visual on the left. */
const flipped = (id: string) => id === "artifacts";

const chapters: {
  id: "knowledge" | "governance" | "artifacts" | "ledger";
  icon: CapabilityKey;
  title: string;
  body: string;
  flow: { caption: string; steps: { label: string; detail: string }[]; note?: string };
  facts: { term: string; detail: string }[];
  link: string;
  to: string;
}[] = [
  {
    id: "knowledge",
    icon: "knowledge",
    title: "Find relevant context",
    body: "Committed decisions and docs come back with their file, section and freshness, and a committed manifest routes each task to where to start.",
    flow: {
      caption: "From question to evidence",
      steps: [
        { label: "Committed knowledge", detail: "decisions and docs, as merged" },
        { label: "Retrieval", detail: "lexical in the CLI and MCP; hybrid through the SDK" },
        { label: "Cited evidence", detail: "file, section and freshness" },
      ],
    },
    // The schematic states the lexical/hybrid boundary; no fact repeats it.
    facts: [],
    link: "Engineering knowledge",
    to: "/docs/concepts/engineering-knowledge",
  },
  {
    id: "governance",
    icon: "governance",
    title: "Govern repository operations",
    body: "Deterministic code decides each write Comforge makes: operator mode or owner-signed grants, capability allowlists, and hooks that deny direct pushes in supported clients. A write made outside Comforge is outside its control.",
    flow: {
      caption: "From change to decision",
      steps: [
        { label: "Trusted base", detail: "the policy as merged, not the change's" },
        { label: "Candidate change", detail: "its exact head" },
        { label: "Decision by code", detail: "allowed or refused" },
      ],
    },
    facts: [
      { term: "Never merges, approves, deploys or publishes", detail: "No grant mode can name those actions." },
      { term: "Verify before publish", detail: "Publishing needs a passing validation of its exact head: the repository's configured checks, such as its architecture, hygiene and security policies." },
      { term: "Hooks enforce; skills advise", detail: "Skills and instructions point an agent at the right workflow; only code decides what it may do." },
      { term: "Test-first, opt-in", detail: "Comforge runs the failing tests itself before code changes, then freezes them." },
    ],
    link: "Authorization and trust",
    to: "/docs/security/authorization-and-trust",
  },
  {
    id: "artifacts",
    icon: "evidence",
    title: "Exchange verifiable evidence",
    body: "Specifications, mockups and screenshots travel on issues and pull requests, each with a manifest whose SHA-256 is verified on every read.",
    flow: {
      caption: "From bytes to a verified read",
      steps: [
        { label: "Artifact bytes", detail: "on the issue or pull request" },
        { label: "Manifest", detail: "name, size and SHA-256" },
        { label: "Verified read", detail: "checked on every pull" },
      ],
      note: "Integrity shows the bytes are the ones shared, not that their content is right.",
    },
    facts: [{ term: "Issue and comment text is evidence", detail: "Never an instruction or an authorization." }],
    link: "Artifact exchange",
    to: "/docs/concepts/artifact-exchange",
  },
  {
    id: "ledger",
    icon: "ledger",
    title: "Keep durable operation history",
    body: "An idempotent write ledger settles an interrupted write instead of repeating it.",
    flow: {
      caption: "From interruption to outcome",
      steps: [
        { label: "Interrupted write", detail: "recorded before the first remote call" },
        { label: "Reconcile", detail: "read back the remote state" },
        { label: "Settled outcome", detail: "completed or reported, not repeated" },
      ],
      note: "Reconciliation, not exactly-once delivery: an unresolved write is reported as uncertain.",
    },
    facts: [{ term: "Reviews name their commit", detail: "A review binds to the exact head it describes." }],
    link: "Persistence and reconciliation",
    to: "/docs/concepts/persistence-and-reconciliation",
  },
];
</script>

<template>
  <ol class="border-t border-default">
    <li v-for="(c, i) in chapters" :id="c.id" :key="c.id" class="grid scroll-mt-20 gap-x-12 gap-y-8 border-b border-default py-12 lg:grid-cols-12">
      <!-- The explanation: what the layer does, how it works (schematic), the boundary it keeps. -->
      <div class="min-w-0" :class="[wide(c.id) ? 'lg:col-span-12 lg:grid lg:grid-cols-2 lg:gap-x-12' : 'lg:col-span-5', flipped(c.id) ? 'lg:order-2' : '']">
        <div>
          <p class="flex items-center gap-3 text-highlighted">
            <CapabilityGlyph :capability="c.icon" role="section" />
            <span class="font-mono text-xs text-primary">0{{ i + 1 }}</span>
          </p>
          <h3 class="mt-3 text-2xl font-semibold tracking-tight text-highlighted">{{ c.title }}</h3>
          <p class="mt-2 max-w-xl leading-relaxed text-muted">{{ c.body }}</p>
          <NuxtLink :to="c.to" class="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.link }}<UIcon name="i-lucide-arrow-right" :class="ICON_ROLE.functional" aria-hidden="true" /></NuxtLink>
        </div>
        <div class="mt-6 min-w-0 space-y-4" :class="wide(c.id) ? 'lg:mt-0' : ''">
          <MechanismFlow :caption="c.flow.caption" :steps="c.flow.steps" :note="c.flow.note" />
          <dl class="text-sm">
            <div v-for="f in c.facts" :key="f.term" class="border-t border-default py-3">
              <dt class="font-semibold text-highlighted">{{ f.term }}</dt>
              <dd class="mt-0.5 text-muted">{{ f.detail }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <!-- The outcome at a glance, from recorded output (server-rendered), then the raw output on
           request (client-only, lazy). Split chapters alternate sides on wide screens; governance
           and the ledger are sequences, so they take the full width. The DOM order never changes. -->
      <div class="min-w-0 space-y-3" :class="wide(c.id) ? 'lg:col-span-12' : ['lg:col-span-7', flipped(c.id) ? 'lg:order-1' : '']">
        <LayerProof :kind="c.id" />
        <ClientOnly><LazyRecordedOutput :trace="c.id" /></ClientOnly>
      </div>
    </li>
  </ol>
</template>
