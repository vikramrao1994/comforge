<script setup lang="ts">
// One layer's mechanism and outcome at a glance, from typed facts that lib/proofs.ts validates out
// of the demos' structured evidence (docs/demos/data/, recorded with the published packages
// against a synthetic GitHub, re-recorded in CI). Server-rendered: it reads the same without
// JavaScript. Every label follows the evidence (a FAIL is drawn as a failure; an unknown state
// cannot be built); the raw transcript is one link away.
import proofs from "../../.generated/data/proofs.json";
import { CAPABILITY_ICONS, ICON_ROLE } from "~/utils/capabilities";

const props = defineProps<{ kind: "knowledge" | "governance" | "artifacts" | "ledger" }>();
const k = proofs.knowledge;
const g = proofs.governance;
const a = proofs.artifacts;
const l = proofs.ledger;
// One link per demo, however many of its records the visual uses.
const refs = computed(() => [...new Map(proofs[props.kind].refs.map((r) => [r.demo, r])).values()]);
const short = (s: string) => s.slice(0, 7);
const pass = (s: string) => s === "pass" || s === "PASS";

/** How each recorded state is drawn: colour, glyph and words, never inferred from position. */
const STATE: Record<string, { cls: string; icon: string; label: string }> = {
  succeeded: { cls: "text-success", icon: "i-lucide-circle-check", label: "succeeded" },
  failed: { cls: "text-error", icon: "i-lucide-circle-x", label: "failed" },
  indeterminate: { cls: "text-warning", icon: "i-lucide-circle-help", label: "uncertain" },
  abandoned: { cls: "text-muted", icon: "i-lucide-circle-slash", label: "abandoned" },
  reserved: { cls: "text-muted", icon: "i-lucide-circle-dot", label: "reserved" },
  sending: { cls: "text-muted", icon: "i-lucide-circle-dot", label: "sending" },
};
const state = (s: string | undefined) => STATE[s ?? ""] ?? { cls: "text-warning", icon: "i-lucide-circle-help", label: s ?? "" };
const ok = { cls: "text-success", icon: "i-lucide-circle-check" };
const no = { cls: "text-error", icon: "i-lucide-circle-x" };
const label = "font-mono text-[0.6875rem] uppercase tracking-wide text-toned";
const panel = "rounded-md border border-default bg-default";
</script>

<template>
  <figure class="min-w-0" :data-testid="`layer-proof-${kind}`">
    <!-- Knowledge: the question, the committed decision found, and the one section read back. -->
    <div v-if="kind === 'knowledge'" class="space-y-3">
      <p class="flex items-start gap-2 text-sm">
        <UIcon :name="CAPABILITY_ICONS.retrieval" :class="[ICON_ROLE.functional, 'mt-0.5 shrink-0 text-muted']" aria-hidden="true" />
        <span><span :class="label">An agent asks</span><br /><span class="font-medium text-highlighted">“{{ k.query }}”</span></span>
      </p>
      <div :class="panel" class="p-4">
        <p :class="label">Found in committed history</p>
        <p class="mt-2 text-base font-semibold text-highlighted">{{ k.result.title }}</p>
        <p class="mt-1 font-mono text-xs break-all text-muted">{{ k.result.path }} › {{ k.result.heading }}, lines {{ k.result.lines[0] }}–{{ k.result.lines[1] }}</p>
        <blockquote class="mt-3 border-l-2 border-(--ui-primary) pl-3 text-sm whitespace-pre-line text-highlighted">{{ k.section.text }}</blockquote>
        <ul class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <li :class="k.result.committed ? ok.cls : 'text-warning'">{{ k.result.committed ? "committed" : "not committed" }}</li>
          <li :class="k.freshness.current ? ok.cls : 'text-warning'">index {{ k.freshness.status }} at {{ k.freshness.head }}</li>
          <li class="text-muted">section read alone: {{ k.section.bytes }} bytes</li>
        </ul>
      </div>
      <p v-if="k.others.length" class="text-xs text-muted">Also found: <span v-for="o in k.others" :key="o.path" class="font-mono break-all">{{ o.path }} › {{ o.heading }}</span></p>
    </div>

    <!-- Governance: one initiative from trusted base to an accepted head, then a separate run. -->
    <div v-else-if="kind === 'governance'" class="space-y-3">
      <ol class="grid gap-3 sm:grid-cols-3">
        <li :class="panel" class="p-4">
          <p :class="label">1 · Trusted base</p>
          <p class="mt-2 flex items-center gap-2 text-sm font-semibold" :class="(pass(g.trustedBase.status) ? ok : no).cls"><UIcon :name="(pass(g.trustedBase.status) ? ok : no).icon" :class="ICON_ROLE.functional" aria-hidden="true" />configuration {{ g.trustedBase.detail }}</p>
          <p class="mt-1 text-xs text-muted">the policy as merged, not the checkout's copy</p>
        </li>
        <li :class="panel" class="p-4">
          <p :class="label">2 · Candidate <span class="normal-case">{{ short(g.candidate.commit) }}</span></p>
          <p class="mt-2 flex items-center gap-2 text-sm font-semibold" :class="(pass(g.candidate.status) ? ok : no).cls"><UIcon :name="(pass(g.candidate.status) ? ok : no).icon" :class="ICON_ROLE.functional" aria-hidden="true" />verify {{ g.candidate.status }}</p>
          <p class="mt-1 text-xs text-muted">{{ g.candidate.checks.map((c) => `${c.name}: exit ${c.exit}`).join(", ") }}, on that exact commit</p>
        </li>
        <li :class="panel" class="p-4">
          <p :class="label">3 · Published <span class="normal-case">{{ short(g.accepted.commit) }}</span></p>
          <p class="mt-2 flex items-center gap-2 text-sm font-semibold" :class="ok.cls"><UIcon :name="ok.icon" :class="ICON_ROLE.functional" aria-hidden="true" />PR #{{ g.accepted.pullRequest }}, completion record {{ g.accepted.outcome }}</p>
          <p class="mt-1 text-xs text-muted">the commit verified; the merge stays a person's decision</p>
        </li>
      </ol>
      <p class="flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 border-(--ui-error) pl-3 text-sm">
        <span :class="label">Separate run · the hook</span>
        <span class="font-mono text-highlighted">$ {{ g.denied.command }}</span>
        <span class="flex items-center gap-1 font-semibold" :class="g.denied.decision === 'deny' ? no.cls : 'text-warning'"><UIcon :name="no.icon" :class="ICON_ROLE.functional" aria-hidden="true" />{{ g.denied.decision === "deny" ? "denied before it ran" : g.denied.decision }}</span>
        <span class="text-xs text-muted">rule {{ g.denied.rule }}, {{ g.denied.mode }} mode; instead {{ g.denied.route }}</span>
      </p>
    </div>

    <!-- Artifacts: each file, its manifest, and what happened when it was read. -->
    <ul v-else-if="kind === 'artifacts'" :class="panel" class="divide-y divide-(--ui-border)">
      <li v-for="f in a.files" :key="f.id" class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <span class="row-span-2 grid size-10 place-items-center rounded-md border border-default bg-muted text-muted" aria-hidden="true">
          <UIcon :name="f.name.endsWith('.png') ? 'i-lucide-image' : 'i-lucide-file-text'" :class="ICON_ROLE.feature" />
        </span>
        <p class="font-mono text-sm font-semibold text-highlighted">{{ f.name }} <span class="font-sans text-xs font-normal text-muted">{{ f.purpose }}{{ f.commit ? `, bound to commit ${f.commit}` : "" }}</span></p>
        <p class="col-start-2 font-mono text-xs text-muted">sha256 {{ f.sha256 }}…{{ f.bytes !== null ? ` · ${f.bytes} bytes` : "" }}</p>
        <p class="col-span-2 flex items-center gap-2 text-sm font-semibold sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1">
          <template v-if="f.id === a.refused.id"><UIcon :name="no.icon" :class="[ICON_ROLE.functional, no.cls]" aria-hidden="true" /><span :class="no.cls">refused: {{ a.refused.code }} ({{ a.refused.detail }})</span></template>
          <template v-else-if="f.supersededBy"><UIcon name="i-lucide-circle-slash" :class="[ICON_ROLE.functional, 'text-muted']" aria-hidden="true" /><span class="text-muted">superseded, not pulled</span></template>
          <template v-else-if="a.pulled.some((p) => p.id === f.id)"><UIcon :name="ok.icon" :class="[ICON_ROLE.functional, ok.cls]" aria-hidden="true" /><span :class="ok.cls">pulled, verified</span></template>
          <template v-else><span class="text-muted">attached</span></template>
        </p>
      </li>
    </ul>

    <!-- Ledger: one run, the state of each recorded write after every stage. -->
    <div v-else-if="kind === 'ledger'" class="space-y-3">
      <!-- On a phone, stage by stage; from sm up, one table (the same facts, one is display: none). -->
      <ol class="space-y-3 sm:hidden">
        <li v-for="(s, si) in l.stages" :key="s.label" class="border-t border-default pt-3">
          <p :class="label">{{ si + 1 }} · {{ s.label }}</p>
          <ul class="mt-2 space-y-1 text-sm">
            <li v-for="op in s.states" :key="op.operationId" class="flex items-center justify-between gap-3">
              <span class="font-mono text-highlighted">{{ op.kind }}</span>
              <span class="flex items-center gap-2 font-semibold" :class="state(op.state).cls"><UIcon :name="state(op.state).icon" :class="ICON_ROLE.functional" aria-hidden="true" />{{ state(op.state).label }}</span>
            </li>
          </ul>
          <p class="mt-1 text-xs text-muted">{{ s.note }}</p>
        </li>
      </ol>
      <div class="hidden sm:block">
        <table class="w-full text-sm">
          <caption class="sr-only">State of each recorded write of {{ l.initiative }} after every stage of one run</caption>
          <thead>
            <tr>
              <th scope="col" class="w-36 pb-2 text-left" :class="label">Write</th>
              <th v-for="(s, si) in l.stages" :key="s.label" scope="col" class="pb-2 text-left" :class="label">{{ si + 1 }} · {{ s.label }}</th>
            </tr>
          </thead>
          <tbody class="border-t border-default">
            <tr v-for="(op, oi) in l.stages[0]?.states ?? []" :key="op.operationId" class="border-b border-default">
              <th scope="row" class="py-3 pr-4 text-left font-mono text-sm font-semibold text-highlighted">{{ op.kind }}</th>
              <td v-for="s in l.stages" :key="s.label" class="py-3 pr-4">
                <span class="flex items-center gap-2 font-semibold" :class="state(s.states[oi]?.state).cls"><UIcon :name="state(s.states[oi]?.state).icon" :class="ICON_ROLE.functional" aria-hidden="true" />{{ state(s.states[oi]?.state).label }}</span>
              </td>
            </tr>
            <tr>
              <th scope="row" class="pt-2 pr-4 text-left align-top text-xs font-normal text-muted">what happened</th>
              <td v-for="s in l.stages" :key="s.label" class="pt-2 pr-4 align-top text-xs text-muted">{{ s.note }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-sm text-muted">Delivering again reused the pull request: {{ l.pullRequests.length === 1 ? "one" : l.pullRequests.length }} on the repository (<span class="font-mono">#{{ l.pullRequests.join(", #") }}</span>), not a duplicate.</p>
    </div>

    <figcaption class="mt-3 text-xs text-muted">
      <span class="font-mono uppercase tracking-wide text-toned">Recorded</span> · the published CLI against a local synthetic GitHub; transcript:
      <template v-for="(r, i) in refs" :key="r.demo"><template v-if="i"> and </template><NuxtLink :to="r.page" class="underline underline-offset-2">{{ r.demo }}</NuxtLink></template>
    </figcaption>
  </figure>
</template>
