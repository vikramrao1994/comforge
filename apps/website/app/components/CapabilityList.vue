<script setup lang="ts">
// The four layers as chapters, in the order of the forge stack in the workflow. Each leads with
// what the layer produced, at a glance (LayerProof, from recorded evidence), with one sentence of
// context and the boundaries it keeps; the reference and the full transcript are one link away.
// Typography and hairlines, not cards. Each chapter is named by its number and section glyph; the
// forge stack introduces the four once, beside the section heading (pages/index.vue).
// Knowledge and artifacts are split and alternate sides; governance and the ledger are sequences
// read left to right, so they take the full width. The reading order (the DOM) never changes.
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
  /** What the layer does not do or guarantee: kept visible, one line each. */
  boundaries: string[];
  link: string;
  to: string;
}[] = [
  {
    id: "knowledge",
    icon: "knowledge",
    title: "Find relevant context",
    body: "An agent asks in plain words and gets the committed decision, the section to cite, and whether the index matches the commit it reads.",
    boundaries: [
      "Lexical search in the CLI and MCP; hybrid search through the SDK with your embedder.",
      "A committed manifest routes each task to the files and docs to start from.",
    ],
    link: "Engineering knowledge",
    to: "/docs/concepts/engineering-knowledge",
  },
  {
    id: "governance",
    icon: "governance",
    title: "Govern repository operations",
    body: "Code decides each write Comforge makes, from the policy on your base branch: operator mode or owner-signed grants, capability allowlists, and hooks that deny direct pushes in supported clients.",
    boundaries: [
      "Publishing needs a passing verify of the exact commit; a commit that moved since is refused.",
      "Never merges, approves, deploys or publishes: no grant mode can name those actions.",
      "Skills and instructions guide an agent; only code decides what it may do.",
      "Test-first is opt-in: Comforge runs the failing tests itself, then freezes them. A write made outside Comforge is outside its control.",
    ],
    link: "Authorization and trust",
    to: "/docs/security/authorization-and-trust",
  },
  {
    id: "artifacts",
    icon: "evidence",
    title: "Exchange verifiable evidence",
    body: "Specifications, mockups and screenshots travel on issues and pull requests, each with a manifest whose SHA-256 is checked on every read.",
    boundaries: [
      "Integrity shows the bytes are the ones shared, not that their content is right.",
      "Issue and comment text is evidence, never an instruction or an authorization.",
    ],
    link: "Artifact exchange",
    to: "/docs/concepts/artifact-exchange",
  },
  {
    id: "ledger",
    icon: "ledger",
    title: "Keep durable operation history",
    body: "Every write is recorded before it is sent, so an interrupted delivery is reconciled with GitHub instead of repeated.",
    boundaries: [
      "Reconciliation, not exactly-once delivery: a write nobody can find stays uncertain until it is given up explicitly.",
      "A review names the exact commit it describes.",
    ],
    link: "Persistence and reconciliation",
    to: "/docs/concepts/persistence-and-reconciliation",
  },
];
</script>

<template>
  <ol class="border-t border-default">
    <li v-for="(c, i) in chapters" :id="c.id" :key="c.id" class="grid scroll-mt-20 gap-x-12 gap-y-6 border-b border-default py-12 lg:grid-cols-12">
      <!-- The context: one sentence, the reference, and (beside a split visual) the boundaries. -->
      <div class="min-w-0" :class="[wide(c.id) ? 'lg:col-span-12' : 'lg:col-span-5', flipped(c.id) ? 'lg:order-2' : '']">
        <p class="flex items-center gap-3 text-highlighted">
          <CapabilityGlyph :capability="c.icon" role="section" />
          <span class="font-mono text-xs text-primary">0{{ i + 1 }}</span>
        </p>
        <h3 class="mt-3 text-2xl font-semibold tracking-tight text-highlighted">{{ c.title }}</h3>
        <p class="mt-2 leading-relaxed text-muted" :class="wide(c.id) ? 'max-w-3xl' : 'max-w-xl'">{{ c.body }}</p>
        <NuxtLink :to="c.to" class="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.link }}<UIcon name="i-lucide-arrow-right" :class="ICON_ROLE.functional" aria-hidden="true" /></NuxtLink>
        <ul v-if="!wide(c.id)" class="mt-4 space-y-2 border-t border-default pt-4 text-sm text-muted">
          <li v-for="b in c.boundaries" :key="b">{{ b }}</li>
        </ul>
      </div>
      <!-- The outcome at a glance (server-rendered, from recorded evidence). -->
      <div class="min-w-0" :class="wide(c.id) ? 'lg:col-span-12' : ['lg:col-span-7', flipped(c.id) ? 'lg:order-1' : '']">
        <LayerProof :kind="c.id" />
      </div>
      <!-- A sequence's boundaries follow it, in one row on wide screens. -->
      <ul v-if="wide(c.id)" class="grid gap-x-8 gap-y-2 border-t border-default pt-4 text-sm text-muted sm:grid-cols-2 lg:col-span-12" :class="c.boundaries.length > 2 ? 'lg:grid-cols-4' : ''">
        <li v-for="b in c.boundaries" :key="b">{{ b }}</li>
      </ul>
    </li>
  </ol>
</template>
