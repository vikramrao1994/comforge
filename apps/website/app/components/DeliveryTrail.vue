<script setup lang="ts">
/**
 * Delivery (#162): one recorded initiative from its specification to its pull request, each stage
 * with the artifact it left (the first-workflow demo's transcript, lib/session.ts), then the two
 * recorded runs that carry work between agents and through a lost connection (lib/proofs.ts).
 * Server-rendered and static: the stages are a sequence, not an animation.
 */
import proofs from "../../.generated/data/proofs.json";
import session from "../../.generated/data/session.json";

const d = session.delivery;
const short = (sha: string) => sha.slice(0, 7);
const STAGES = [
  { label: "Specification", value: `issue #${d.issue}`, detail: `digest ${short(d.digest)}…, checked again at start` },
  { label: "Implementation", value: d.branch, detail: `its own checkout, ${d.checkout}` },
  { label: "Evidence", value: `verify ${d.status}`, detail: `${d.checks} on commit ${short(d.commit)}` },
  { label: "Pull request", value: `#${d.pullRequest}`, detail: `opened for ${short(d.commit)} only; a person merges` },
];
const a = proofs.artifacts;
const ledger = proofs.ledger;
const page = (session.pages as Record<string, string>)["first-workflow"] ?? "/docs/demos";
</script>

<template>
  <div data-testid="delivery-trail">
    <ol class="trail grid gap-px overflow-hidden rounded-xl border border-default bg-(--ui-border) sm:grid-cols-2 xl:grid-cols-4">
      <li v-for="(s, i) in STAGES" :key="s.label" class="trail-stage bg-default p-5 sm:p-6">
        <p class="font-mono text-xs text-muted">0{{ i + 1 }} · {{ s.label }}</p>
        <p class="mt-3 break-all font-mono text-xl font-semibold tracking-tight text-highlighted sm:text-2xl">{{ s.value }}</p>
        <p class="mt-2 text-sm text-muted">{{ s.detail }}</p>
      </li>
    </ol>
    <p class="mt-3 text-sm text-muted">
      {{ d.ticket }}, recorded with the published CLI against a local synthetic GitHub.
      <NuxtLink :to="page" class="text-primary underline underline-offset-2">The transcript</NuxtLink>.
    </p>
    <div class="mt-10 grid gap-x-12 gap-y-6 border-t border-default pt-6 md:grid-cols-2">
      <div id="artifacts" class="scroll-mt-24">
        <h3 class="text-lg font-semibold text-highlighted">Handed between agents, verified on read</h3>
        <p class="mt-1 text-sm text-muted">
          Files are pulled only when their SHA-256 matches: <span class="font-mono">{{ a.refused.name }}</span> was refused
          (<span class="font-mono">{{ a.refused.detail }}</span>).
          <NuxtLink :to="a.refs[0]?.page ?? '/docs/demos'" class="text-primary underline underline-offset-2">Recorded run</NuxtLink>.
        </p>
      </div>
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
