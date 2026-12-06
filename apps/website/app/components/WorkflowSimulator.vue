<script setup lang="ts">
// A deterministic, labelled simulation: fixed steps, fixed text, no network and no repository.
// The commands are real `comforge` commands (docs/reference/cli.md); the outcomes are summaries.
const steps = [
  { id: "spec", title: "Specify", actor: "Owner, through the MCP host", command: "comforge_publish_specification (MCP) · comforge spec publish ACME-101 …", outcome: "A specification issue with a digest marker. Publishing it authorizes nothing; execution needs a separate owner decision.", evidence: "issue #12 · specification digest" },
  { id: "discover", title: "Discover", actor: "Agent", command: "npx comforge start ACME-101 --issue 12 --expect-digest <hex>\nnpx comforge artifacts pull --issue 12 --dir .inputs\nnpx comforge knowledge search \"widget cache\"", outcome: "One isolated checkout per ticket; the specification verified against its digest; attached inputs pulled and SHA-256 verified; prior decisions found in committed docs.", evidence: "checkout path · base SHA · verified artifact list" },
  { id: "implement", title: "Implement", actor: "Agent", command: "git commit -m \"feat: …\" (in the printed checkout)", outcome: "Work happens only in the ticket's checkout; the primary checkout is left untouched. A tool-call hook (where the client supports one) denies a direct git push.", evidence: "commits on agent/acme-101" },
  { id: "review", title: "Review", actor: "Reviewer agent or person", command: "comforge review publish --review-file review.json\ncomforge review get 43 latest", outcome: "An advisory review bound to the exact head it reviewed. A review of an older head is stale; a review is never an approval or a merge.", evidence: "review comment · reviewed head SHA" },
  { id: "verify", title: "Verify", actor: "Deterministic validation", command: "npx comforge verify ACME-101\nnpx comforge deliver ACME-101 --title \"…\" --result result.json   # plan\nnpx comforge deliver ACME-101 --title \"…\" --result result.json --execute", outcome: "The trusted validation commands run on the clean committed head; deliver publishes only that validated head and records every write in the ledger. A person merges.", evidence: "validation record · pull request · completion record" },
];
const current = ref(0);
const step = computed(() => steps[current.value]!);
function key(e: KeyboardEvent, i: number) {
  const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? steps.length - 1 : -1;
  if (next < 0 || next >= steps.length) return;
  e.preventDefault();
  current.value = next;
  (document.getElementById(`wf-tab-${next}`) as HTMLElement | null)?.focus();
}
</script>

<template>
  <div data-testid="workflow-simulator">
    <div role="tablist" aria-label="Workflow steps" class="grid grid-cols-5 gap-1 rounded-lg border border-default p-1">
      <button v-for="(s, i) in steps" :id="`wf-tab-${i}`" :key="s.id" role="tab" type="button" :aria-selected="i === current" :tabindex="i === current ? 0 : -1" aria-controls="wf-panel"
        class="rounded-md px-2 py-2 text-xs font-medium sm:text-sm focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
        :class="i === current ? 'bg-primary text-inverted' : 'text-muted hover:bg-elevated'" @click="current = i" @keydown="key($event, i)">
        <span class="font-mono">0{{ i + 1 }}</span> <span class="hidden sm:inline">{{ s.title }}</span><span class="sm:hidden sr-only">{{ s.title }}</span>
      </button>
    </div>
    <div id="wf-panel" role="tabpanel" :aria-labelledby="`wf-tab-${current}`" class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
      <pre class="overflow-x-auto rounded-lg bg-graphite-950 p-4 font-mono text-xs leading-relaxed text-graphite-100" tabindex="0" :aria-label="`${step.title} commands`"><span class="text-graphite-400"># {{ step.actor }}</span>
{{ step.command }}</pre>
      <div class="space-y-3 text-sm">
        <h3 class="text-lg font-semibold">{{ step.title }}</h3>
        <p>{{ step.outcome }}</p>
        <p class="text-muted"><span class="font-medium text-default">Evidence produced:</span> {{ step.evidence }}</p>
        <div class="flex gap-2 pt-2">
          <UButton size="sm" color="neutral" variant="outline" :disabled="current === 0" icon="i-lucide-arrow-left" @click="current--">Previous</UButton>
          <UButton size="sm" :disabled="current === steps.length - 1" trailing-icon="i-lucide-arrow-right" @click="current++">Next step</UButton>
        </div>
      </div>
    </div>
    <p class="mt-3 text-xs text-muted">Simulation with fixture identifiers (ACME-101, issue #12, PR #43). The commands are the documented CLI; no repository is touched.</p>
  </div>
</template>
