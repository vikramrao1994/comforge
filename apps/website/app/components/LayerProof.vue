<script setup lang="ts">
// One layer's mechanism and outcome at a glance, drawn from typed facts that scripts/sync.ts
// parses out of the recorded output of the guide that owns the task (lib/proofs.ts). Rendered on
// the server: the visual reads the same without JavaScript. Nothing here is a simulation and
// nothing is typed by hand; the raw output stays one click away (RecordedOutput).
import proofs from "../../.generated/data/proofs.json";
import { CAPABILITY_ICONS, ICON_ROLE } from "~/utils/capabilities";

const props = defineProps<{ kind: "knowledge" | "governance" | "artifacts" | "ledger" }>();
const k = proofs.knowledge;
const g = proofs.governance;
const a = proofs.artifacts;
const l = proofs.ledger;
// One link per guide, however many of its blocks the visual uses.
const refs = computed(() => [...new Map(proofs[props.kind].refs.map((r) => [r.source, r])).values()]);
const short = (sha: string) => sha.slice(0, 7);
const tone = {
  ok: "text-success",
  no: "text-error",
  open: "text-warning",
};
const label = "font-mono text-[0.6875rem] uppercase tracking-wide text-toned";
const panel = "rounded-md border border-default bg-default";
</script>

<template>
  <figure class="min-w-0" :data-testid="`layer-proof-${kind}`">
    <!-- Knowledge: a question, the committed decision it found, and the section read back. -->
    <div v-if="kind === 'knowledge'" class="space-y-3">
      <p class="flex items-start gap-2 text-sm">
        <UIcon :name="CAPABILITY_ICONS.retrieval" :class="[ICON_ROLE.functional, 'mt-0.5 shrink-0 text-muted']" aria-hidden="true" />
        <span><span :class="label">Question</span><br /><span class="font-medium text-highlighted">“{{ k.query }}”</span></span>
      </p>
      <div :class="panel" class="p-4">
        <p :class="label">Found in committed history</p>
        <p class="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
          <UIcon name="i-lucide-file-text" :class="ICON_ROLE.functional" aria-hidden="true" />{{ k.result.path }}
        </p>
        <p class="mt-1 text-base font-semibold text-highlighted">{{ k.result.title }}</p>
        <blockquote class="mt-3 border-l-2 border-(--ui-primary) pl-3 text-sm text-highlighted">{{ k.result.snippet }}</blockquote>
        <ul class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <li>section <span class="font-medium text-highlighted">{{ k.result.heading }}</span>, lines {{ k.result.lines[0] }}–{{ k.result.lines[1] }}</li>
          <li :class="k.result.committed ? tone.ok : tone.open">{{ k.result.committed ? "committed" : "not committed" }}</li>
          <li :class="k.freshness.current ? tone.ok : tone.open">index {{ k.freshness.status }} at {{ k.freshness.head }}</li>
        </ul>
      </div>
      <div class="border-l border-default pl-4">
        <p :class="label">Then read only that section · {{ k.section.bytes }} bytes</p>
        <p class="mt-1 text-sm"><span class="font-medium text-highlighted">{{ k.section.heading }}</span> <span class="text-muted">(lines {{ k.section.lines[0] }}–{{ k.section.lines[1] }})</span></p>
        <p class="mt-1 text-sm text-muted">{{ k.section.text }}</p>
      </div>
    </div>

    <!-- Governance: what is trusted, what was checked, what was refused, what was accepted. -->
    <ol v-else-if="kind === 'governance'" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <li :class="panel" class="p-4">
        <p :class="label">1 · Trusted base</p>
        <p class="mt-2 flex items-center gap-2 text-sm font-semibold" :class="tone.ok"><UIcon name="i-lucide-circle-check" :class="ICON_ROLE.functional" aria-hidden="true" />trusted configuration: {{ g.trustedBase.status }}</p>
        <p class="mt-1 text-sm text-muted">{{ g.trustedBase.detail }}: the policy as merged, not the checkout's</p>
      </li>
      <li :class="panel" class="p-4">
        <p :class="label">2 · Candidate commit</p>
        <p class="mt-2 font-mono text-sm text-highlighted">{{ short(g.candidate.commit) }}</p>
        <p class="mt-1 flex items-center gap-2 text-sm font-semibold" :class="g.candidate.status === 'PASS' ? tone.ok : tone.no"><UIcon name="i-lucide-circle-check" :class="ICON_ROLE.functional" aria-hidden="true" />verify {{ g.candidate.status }}</p>
        <p class="mt-1 text-xs text-muted"><span v-for="c in g.candidate.checks" :key="c.name">{{ c.name }}: exit {{ c.exit }} </span></p>
      </li>
      <li :class="panel" class="p-4">
        <p :class="label">3 · A direct push</p>
        <p class="mt-2 font-mono text-sm text-highlighted">$ {{ g.denied.command }}</p>
        <p class="mt-1 flex items-center gap-2 text-sm font-semibold" :class="tone.no"><UIcon name="i-lucide-circle-x" :class="ICON_ROLE.functional" aria-hidden="true" />denied before it ran</p>
        <p class="mt-1 text-xs text-muted">rule {{ g.denied.rule }}, hook in {{ g.denied.mode }} mode; instead: {{ g.denied.route }}</p>
      </li>
      <li :class="panel" class="p-4">
        <p :class="label">4 · Accepted for that exact head</p>
        <p class="mt-2 font-mono text-sm text-highlighted">{{ short(g.accepted.commit) }} → PR #{{ g.accepted.pullRequest }}</p>
        <p class="mt-1 flex items-center gap-2 text-sm font-semibold" :class="g.accepted.commit === g.candidate.commit ? tone.ok : tone.no"><UIcon name="i-lucide-circle-check" :class="ICON_ROLE.functional" aria-hidden="true" />{{ g.accepted.commit === g.candidate.commit ? "same commit as verified" : "a different commit" }}</p>
        <p class="mt-1 text-xs text-muted">completion record: {{ g.accepted.outcome }}; the merge stays a person's decision</p>
      </li>
    </ol>

    <!-- Artifacts: the files, their manifests, and what each read verified. -->
    <div v-else-if="kind === 'artifacts'" :class="panel" class="divide-y divide-(--ui-border)">
      <div v-for="f in a.files" :key="f.name" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <span class="row-span-2 grid size-12 place-items-center rounded-md border border-default bg-muted text-muted" aria-hidden="true">
          <UIcon :name="f.name.endsWith('.png') ? 'i-lucide-image' : 'i-lucide-file-text'" :class="ICON_ROLE.feature" />
        </span>
        <p class="font-mono text-sm font-semibold text-highlighted">{{ f.name }}</p>
        <p class="col-start-2 font-mono text-xs text-muted">{{ f.bytes }} bytes · sha256 {{ f.sha256 }}… · listed by {{ f.by }}</p>
        <p v-if="f.name === a.read.name" class="col-span-2 flex items-center gap-2 text-sm font-semibold sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1" :class="tone.ok">
          <UIcon name="i-lucide-circle-check" :class="ICON_ROLE.functional" aria-hidden="true" />read: {{ a.read.presentation }}, {{ a.read.bytes }} bytes
        </p>
        <p v-else-if="f.name === a.verify.name" class="col-span-2 flex items-center gap-2 text-sm font-semibold sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1" :class="a.verify.verified ? tone.ok : tone.no">
          <UIcon :name="a.verify.verified ? 'i-lucide-circle-check' : 'i-lucide-circle-x'" :class="ICON_ROLE.functional" aria-hidden="true" />verified={{ a.verify.verified }}{{ a.verify.code ? ` (${a.verify.code})` : "" }}
        </p>
      </div>
      <p class="p-4 text-xs text-muted">The example altered the stored mockup after publishing it, so its bytes no longer match the manifest and the read is refused. Integrity shows the bytes are the ones shared, not that their content is right.</p>
    </div>

    <!-- Ledger: each recorded write's state, and what recovery plans for the unresolved one. -->
    <div v-else-if="kind === 'ledger'" class="space-y-3">
      <ol :class="panel" class="divide-y divide-(--ui-border)">
        <li v-for="op in l.operations" :key="op.kind" class="grid gap-3 p-4 sm:grid-cols-[13rem_minmax(0,1fr)_9rem] sm:items-center sm:gap-6">
          <p class="font-mono text-sm font-semibold text-highlighted">{{ op.kind }}<span class="block font-sans text-[0.6875rem] font-normal uppercase tracking-wide text-toned">path: schematic · state: recorded</span></p>
          <ol class="flex items-center text-[0.6875rem] text-muted" :aria-label="`${op.kind}: recorded, sent, ${op.state === 'indeterminate' ? 'answer lost' : 'answered'} (schematic path)`">
            <li v-for="(step, si) in ['recorded', 'sent', op.state === 'indeterminate' ? 'answer lost' : 'answered']" :key="step" class="flex flex-1 items-center gap-2 last:flex-none" aria-hidden="true">
              <span class="flex flex-col items-center gap-1">
                <span class="size-2.5 rounded-full" :class="si < 2 ? 'bg-(--ui-text-muted)' : op.state === 'succeeded' ? 'bg-(--ui-success)' : 'bg-(--ui-warning)'" />
                <span class="whitespace-nowrap">{{ step }}</span>
              </span>
              <span v-if="si < 2" class="mb-4 h-px flex-1 bg-(--ui-border-accented)" />
            </li>
          </ol>
          <p class="flex items-center gap-2 text-sm font-semibold" :class="op.state === 'succeeded' ? tone.ok : op.state === 'failed' ? tone.no : tone.open">
            <UIcon :name="op.state === 'succeeded' ? 'i-lucide-circle-check' : 'i-lucide-circle-help'" :class="ICON_ROLE.functional" aria-hidden="true" />{{ op.state }}
          </p>
          <p v-if="op.operationId" class="font-mono text-[0.6875rem] break-all text-muted sm:col-span-3">{{ op.operationId }}</p>
        </li>
      </ol>
      <p class="flex items-start gap-2 border-l border-default pl-4 text-sm">
        <UIcon name="i-lucide-refresh-cw" :class="[ICON_ROLE.functional, 'mt-0.5 shrink-0 text-muted']" aria-hidden="true" />
        <span><span class="font-medium text-highlighted">recover {{ l.initiative }}</span> <span class="text-muted">(plan, {{ l.executed ? "executed" : "nothing sent" }}): {{ l.unresolved.length }} unresolved write, never resent on its own. <code class="font-mono text-xs">--execute</code> searches GitHub for it; <code class="font-mono text-xs">--abandon</code> gives it up after a complete search.</span></span>
      </p>
    </div>

    <figcaption class="mt-3 text-xs text-muted">
      <span class="font-mono uppercase tracking-wide text-toned">Recorded</span> · output of the published CLI, from
      <template v-for="(r, i) in refs" :key="`${r.source}:${r.line}`"><template v-if="i"> and </template><NuxtLink :to="r.page" class="underline underline-offset-2">{{ r.source.split("/").at(-1) }}</NuxtLink></template>
    </figcaption>
  </figure>
</template>
