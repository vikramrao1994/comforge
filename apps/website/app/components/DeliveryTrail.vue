<script setup lang="ts">
/**
 * Delivery (#162): one recorded initiative from its specification to its pull request, each stage
 * with the artifact it left (the first-workflow demo's transcript, lib/session.ts), then the
 * recorded run that carries a delivery through a lost connection (lib/proofs.ts). Files handed
 * between agents moved to the connected-agents chapter (#165, AgentRelay).
 * Each stage is the object it left, drawn as what it is (#165, revision 1): the specification as a
 * sheet, the change as the lines the recorded commit added, the verification as a seal on the
 * exact commit, the pull request as the thing a person merges. Every value is the recorded one.
 * Server-rendered and static: the stages are a sequence, not an animation.
 */
import proofs from "../../.generated/data/proofs.json";
import session from "../../.generated/data/session.json";

const d = session.delivery;
const short = (sha: string) => sha.slice(0, 7);
const ledger = proofs.ledger;
const page = (session.pages as Record<string, string>)["first-workflow"] ?? "/docs/demos";
</script>

<template>
  <div data-testid="delivery-trail">
    <ol class="objects" aria-label="What each stage left">
      <li class="object">
        <p class="object-step">01 · Specification</p>
        <div class="sheet">
          <p class="font-mono text-lg font-semibold text-highlighted">issue #{{ d.issue }}</p>
          <span class="sheet-lines" aria-hidden="true" />
          <p class="mt-3"><span class="packet" data-bound>digest <b>{{ short(d.digest) }}…</b></span></p>
        </div>
        <p class="object-note">checked again at start</p>
      </li>
      <li class="object">
        <p class="object-step">02 · Change</p>
        <div class="code-surface overflow-hidden rounded-lg">
          <p class="border-b border-(--site-code-border) px-3 py-1.5 font-mono text-xs text-(--site-code-muted)">{{ d.change.file }} · {{ d.branch }}</p>
          <pre class="px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed"><span v-for="(l, i) in d.change.added" :key="i" class="block text-(--site-code-success)">+ {{ l }}</span></pre>
        </div>
        <p class="object-note">{{ d.change.subject }}, in its own checkout</p>
      </li>
      <li class="object">
        <p class="object-step">03 · Verification</p>
        <div class="flex items-center gap-4">
          <span class="seal" aria-hidden="true"><span>{{ d.status }}</span></span>
          <p class="min-w-0">
            <span class="block font-mono text-lg font-semibold text-highlighted">verify {{ d.status }}</span>
            <span class="packet mt-2" data-bound>commit <b>{{ short(d.commit) }}</b></span>
          </p>
        </div>
        <p class="object-note">{{ d.checks }}</p>
      </li>
      <li class="object">
        <p class="object-step">04 · Pull request</p>
        <div class="pull">
          <p class="font-mono text-lg font-semibold text-highlighted">#{{ d.pullRequest }}</p>
          <p class="mt-2"><span class="packet" data-bound>for <b>{{ short(d.commit) }}</b> only</span></p>
        </div>
        <p class="object-note">a person merges</p>
      </li>
    </ol>
    <p class="mt-8 text-sm text-muted">
      {{ d.ticket }}, recorded with the published CLI on a synthetic GitHub.
      <NuxtLink :to="page" class="text-primary underline underline-offset-2">The transcript</NuxtLink>.
    </p>
    <div id="ledger" class="mt-8 scroll-mt-24 border-t border-default pt-6">
      <h3 class="text-lg font-semibold text-highlighted">Interrupted, never sent twice</h3>
      <p class="mt-1 text-sm text-muted">
        A write whose answer was lost is checked against GitHub, not resent.
        <NuxtLink :to="ledger.refs[0]?.page ?? '/docs/demos'" class="text-primary underline underline-offset-2">Recorded run</NuxtLink>.
      </p>
    </div>
  </div>
</template>

<style scoped>
/* Four objects on one rail: a hairline joins them in order; each hangs from its node. */
.objects {
  display: grid;
  gap: 2.5rem 2rem;
}
@media (min-width: 640px) { .objects { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 1280px) { .objects { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0 2.5rem; } }
.object {
  position: relative;
  min-width: 0;
  border-top: 1px solid var(--site-connector);
  padding-top: 1.25rem;
}
.object::before {
  content: "";
  position: absolute;
  left: 0;
  top: -0.3125rem;
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 9999px;
  background: var(--site-node);
}
.object-step { margin-bottom: 1rem; font-family: var(--font-mono); font-size: 0.75rem; color: var(--ui-text-muted); }
.object-note { margin-top: 0.875rem; font-size: 0.875rem; color: var(--ui-text-muted); }
/* The specification: a sheet with a folded corner and ruled lines. */
.sheet {
  position: relative;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg);
  padding: 0.875rem 1rem 1rem;
  clip-path: polygon(0 0, calc(100% - 1.25rem) 0, 100% 1.25rem, 100% 100%, 0 100%);
}
.sheet::after {
  content: "";
  position: absolute;
  right: 0;
  top: 0;
  border-style: solid;
  border-width: 0 0 1.25rem 1.25rem;
  border-color: transparent transparent var(--ui-border-accented) transparent;
}
.sheet-lines {
  display: block;
  height: 1.75rem;
  margin-top: 0.625rem;
  background: repeating-linear-gradient(to bottom, var(--ui-border) 0 2px, transparent 2px 10px);
  mask-image: linear-gradient(to right, black 70%, transparent);
}
/* The verification: a seal, two rings around the recorded status. */
.seal {
  display: grid;
  width: 4.5rem;
  height: 4.5rem;
  flex: none;
  place-items: center;
  border: 2px solid var(--ui-success);
  border-radius: 9999px;
  outline: 1px dashed var(--ui-success);
  outline-offset: 3px;
  margin: 4px;
  font-family: var(--font-mono);
  font-size: 0.875rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--ui-success);
  transform: rotate(-8deg);
}
/* The pull request: a card with a branch line joining the base on its left edge. */
.pull {
  border: 1px solid var(--ui-border-accented);
  border-left: 3px solid var(--site-node);
  border-radius: var(--ui-radius);
  background: var(--ui-bg);
  padding: 0.875rem 1rem 1rem;
}
</style>
