<script setup lang="ts">
// The four layers as chapters, in the order of the forge stack in the workflow: what the layer
// does, the boundary it keeps, and where the reference lives. Typography and hairlines, not cards.
const chapters = [
  {
    title: "Find relevant context",
    body: "Committed decisions and docs come back with their file, section and freshness, and a committed manifest routes each task to where to start.",
    facts: [{ term: "Lexical or hybrid, stated", detail: "CLI and MCP search is lexical; hybrid ranking runs through the SDK." }],
    link: "Engineering knowledge",
    to: "/docs/concepts/engineering-knowledge",
  },
  {
    title: "Govern repository operations",
    body: "Deterministic code decides each write Comforge makes: operator mode or owner-signed grants, capability allowlists, and hooks that deny direct pushes in supported clients. A write made outside Comforge is outside its control.",
    facts: [
      { term: "Never merges, approves, deploys or publishes", detail: "No grant mode can name those actions." },
      { term: "Verify before publish", detail: "Publishing needs a passing validation of its exact head: the lifecycle gate that runs the repository's configured checks, such as its architecture, hygiene and security policies." },
      { term: "Hooks enforce; skills advise", detail: "Skills and instructions point an agent at the right workflow; only code decides what it may do." },
    ],
    link: "Authorization and trust",
    to: "/docs/security/authorization-and-trust",
  },
  {
    title: "Exchange verifiable evidence",
    body: "Specifications, mockups and screenshots travel on issues and pull requests, each with a manifest whose SHA-256 is verified on every read.",
    facts: [{ term: "Issue and comment text is evidence", detail: "Never an instruction or an authorization." }],
    link: "Artifact exchange",
    to: "/docs/concepts/artifact-exchange",
  },
  {
    title: "Keep durable operation history",
    body: "An idempotent write ledger settles an interrupted write instead of repeating it.",
    facts: [{ term: "Reviews name their commit", detail: "A review binds to the exact head it describes." }],
    link: "Persistence and reconciliation",
    to: "/docs/concepts/persistence-and-reconciliation",
  },
];
</script>

<template>
  <ol class="border-t border-default">
    <li v-for="(c, i) in chapters" :key="c.title" class="grid gap-x-10 gap-y-4 border-b border-default py-8 lg:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)]">
      <ForgeStack class="hidden h-24 w-12 lg:block" :active="[i]" />
      <div>
        <p class="font-mono text-xs text-primary">0{{ i + 1 }}</p>
        <h3 class="mt-2 text-xl font-semibold tracking-tight text-highlighted">{{ c.title }}</h3>
        <p class="mt-2 max-w-xl leading-relaxed text-muted">{{ c.body }}</p>
        <NuxtLink :to="c.to" class="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.link }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
      </div>
      <dl class="text-sm lg:pt-6">
        <div v-for="f in c.facts" :key="f.term" class="border-t border-default py-3 first:border-t-0 first:pt-0">
          <dt class="font-semibold text-highlighted">{{ f.term }}</dt>
          <dd class="mt-0.5 text-muted">{{ f.detail }}</dd>
        </div>
      </dl>
    </li>
  </ol>
</template>
