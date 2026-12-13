<script setup lang="ts">
// The four layers' recorded outcomes in one line each, early on the page: what happened, not what
// the layer is called. The same facts LayerProof draws in full (lib/proofs.ts), each linking to its
// chapter; server-rendered, no motion.
import proofs from "../../.generated/data/proofs.json";

const k = proofs.knowledge;
const g = proofs.governance;
const a = proofs.artifacts;
const l = proofs.ledger;
const uncertain = l.stages[1]?.states.filter((o) => o.state === "indeterminate").length ?? 0;
const items = [
  { to: "#knowledge", layer: "Context", outcome: `cited ${k.result.path.split("/").at(-1)} › ${k.result.heading}` },
  { to: "#governance", layer: "Governance", outcome: `${g.denied.command}: ${g.denied.decision === "deny" ? "denied before it ran" : g.denied.decision}` },
  { to: "#artifacts", layer: "Evidence", outcome: `altered ${a.refused.name}: refused (${a.refused.code})` },
  { to: "#ledger", layer: "Ledger", outcome: `${uncertain === 1 ? "a lost write" : `${uncertain} lost writes`} left uncertain, not resent` },
];
</script>

<template>
  <div class="mt-8">
    <p class="font-mono text-[0.6875rem] uppercase tracking-wide text-toned">Recorded with the published CLI</p>
    <ol class="mt-2 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-4" data-testid="proof-strip">
      <li v-for="i in items" :key="i.to" class="border-t border-default">
        <a :href="i.to" class="block min-h-11 py-3 text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
          <span class="font-semibold text-highlighted">{{ i.layer }}</span>
          <span class="block font-mono text-xs text-muted">{{ i.outcome }}</span>
        </a>
      </li>
    </ol>
  </div>
</template>
