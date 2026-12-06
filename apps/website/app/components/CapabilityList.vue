<script setup lang="ts">
// Six capabilities as a numbered reading list: typography and hairlines, not cards.
const caps = [
  { title: "Discover relevant context", body: "Committed decisions and docs, with file, section and freshness; task routing from a committed manifest; hybrid ranking through the SDK.", to: "/docs/concepts/engineering-knowledge" },
  { title: "Govern repository operations", body: "Deterministic code decides every write: operator mode or owner-signed grants, capability allowlists, and hooks that deny direct pushes in supported clients.", to: "/docs/security/authorization-and-trust" },
  { title: "Exchange and verify artifacts", body: "Specifications, mockups and screenshots on issues and pull requests, each with a manifest whose SHA-256 is verified on every read.", to: "/docs/concepts/artifact-exchange" },
  { title: "Reconcile durable operations", body: "An idempotent write ledger settles an interrupted write instead of repeating it; reviews bind to the exact head they describe.", to: "/docs/concepts/persistence-and-reconciliation" },
  { title: "Connect existing coding agents", body: "One workflow through a CLI, an MCP server with least-privileged tool profiles, and TypeScript SDK packages.", to: "/integrations" },
  { title: "Inspect measured outcomes", body: "Every number comes from committed evidence with its method and limits, including where Comforge costs more.", to: "/benchmarks" },
];
</script>

<template>
  <ol class="grid border-t border-default sm:grid-cols-2 lg:grid-cols-3">
    <li v-for="(c, i) in caps" :key="c.title" class="border-b border-default py-6 sm:pr-8">
      <p class="font-mono text-xs text-primary">0{{ i + 1 }}</p>
      <h3 class="mt-2 font-semibold text-highlighted">
        <NuxtLink :to="c.to" class="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.title }}</NuxtLink>
      </h3>
      <p class="mt-2 text-sm leading-relaxed text-muted">{{ c.body }}</p>
    </li>
  </ol>
</template>
