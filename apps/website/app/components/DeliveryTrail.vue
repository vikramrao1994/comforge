<script setup lang="ts">
/**
 * Delivery (#162): one recorded initiative from its specification to its pull request, each stage
 * with the artifact it left (the first-workflow demo's transcript, lib/session.ts), then the
 * recorded run that carries a delivery through a lost connection (lib/proofs.ts). Files handed
 * between agents moved to the connected-agents chapter (#165, AgentRelay).
 * Server-rendered and static: the stages are a sequence, not an animation.
 */
import proofs from "../../.generated/data/proofs.json";
import session from "../../.generated/data/session.json";

const d = session.delivery;
const short = (sha: string) => sha.slice(0, 7);
/** Each stage: what it is, and the value it left, as an evidence packet (the visual grammar). */
const STAGES = [
  { label: "Specification", value: `issue #${d.issue}`, packet: `digest ${short(d.digest)}…`, note: "checked again at start" },
  { label: "Implementation", value: d.branch, packet: "its own checkout", note: "" },
  { label: "Evidence", value: `verify ${d.status}`, packet: `commit ${short(d.commit)}`, note: d.checks },
  { label: "Pull request", value: `#${d.pullRequest}`, packet: `for ${short(d.commit)} only`, note: "a person merges" },
];
const ledger = proofs.ledger;
const page = (session.pages as Record<string, string>)["first-workflow"] ?? "/docs/demos";
</script>

<template>
  <div data-testid="delivery-trail">
    <!-- A rail of four nodes, one per stage, the same grammar as the connected-agents relay. -->
    <ol class="trail grid gap-x-6 gap-y-8 sm:grid-cols-2 xl:grid-cols-4">
      <li v-for="(s, i) in STAGES" :key="s.label" class="trail-stage">
        <span class="trail-node" aria-hidden="true" />
        <p class="font-mono text-xs text-muted">0{{ i + 1 }} · {{ s.label }}</p>
        <p class="mt-2 break-all font-mono text-xl font-semibold tracking-tight text-highlighted sm:text-2xl">{{ s.value }}</p>
        <p class="mt-3"><span class="packet" :data-bound="i !== 1 ? '' : undefined"><b>{{ s.packet }}</b></span></p>
        <p v-if="s.note" class="mt-2 text-sm text-muted">{{ s.note }}</p>
      </li>
    </ol>
    <p class="mt-6 text-sm text-muted">
      {{ d.ticket }}, recorded with the published CLI on a synthetic GitHub.
      <NuxtLink :to="page" class="text-primary underline underline-offset-2">The transcript</NuxtLink>.
    </p>
    <div class="mt-10 border-t border-default pt-6">
      <div id="ledger" class="scroll-mt-24">
        <h3 class="text-lg font-semibold text-highlighted">Interrupted, never sent twice</h3>
        <p class="mt-1 text-sm text-muted">
          A write whose answer was lost is checked against GitHub, not resent.
          <NuxtLink :to="ledger.refs[0]?.page ?? '/docs/demos'" class="text-primary underline underline-offset-2">Recorded run</NuxtLink>.
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The rail: a hairline through the stages' nodes, the stages hanging from it. */
.trail-stage {
  position: relative;
  border-top: 1px solid var(--site-connector);
  padding-top: 1.25rem;
}
.trail-node {
  position: absolute;
  left: 0;
  top: -0.3125rem;
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 9999px;
  background: var(--site-node);
}
</style>
