<script setup lang="ts">
const caps = [
  { icon: "i-lucide-search", title: "Hybrid context retrieval", body: "Search what your repository already decided: committed docs with file, section and freshness, task routing from a committed manifest, and hybrid ranking through the SDK.", to: "/docs/concepts/engineering-knowledge" },
  { icon: "i-lucide-shield-check", title: "Governance and security", body: "Deterministic code decides every write. Operator mode or owner-signed grants, capability allowlists, and tool-call hooks that deny direct pushes before they run.", to: "/docs/security/authorization-and-trust" },
  { icon: "i-lucide-plug", title: "Interoperability", body: "One workflow through a CLI, an MCP server with least-privileged tool profiles, and TypeScript SDK packages, for the agents you already use.", to: "/integrations" },
  { icon: "i-lucide-file-check", title: "Artifact exchange", body: "Hand specifications, mockups and screenshots between people and agents on issues and PRs, with a manifest whose SHA-256 is verified on every read.", to: "/docs/concepts/artifact-exchange" },
  { icon: "i-lucide-history", title: "Durable, verifiable operations", body: "An idempotent write ledger reconciles an interrupted write instead of repeating it; evidence and reviews bind to the exact head they describe.", to: "/docs/concepts/persistence-and-reconciliation" },
  { icon: "i-lucide-gauge", title: "Measured efficiency", body: "Every number comes from committed evidence with its method and limits, including the measurements where Comforge costs more.", to: "/benchmarks" },
];
</script>

<template>
  <ul class="grid gap-px overflow-hidden rounded-xl border border-default bg-(--ui-border) sm:grid-cols-2 lg:grid-cols-3">
    <li v-for="c in caps" :key="c.title" class="group relative bg-default p-6 transition-colors hover:bg-elevated">
      <UIcon :name="c.icon" class="size-6 text-primary" aria-hidden="true" />
      <h3 class="mt-4 font-semibold text-highlighted">
        <NuxtLink :to="c.to" class="after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-(--ui-primary)">{{ c.title }}</NuxtLink>
      </h3>
      <p class="mt-2 text-sm leading-relaxed text-muted">{{ c.body }}</p>
    </li>
  </ul>
</template>
