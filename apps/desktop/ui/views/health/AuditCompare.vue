<script setup lang="ts">
/**
 * Earlier audits, and what changed between two. "Resolved" is the engine's word, given only when the
 * same check finished again under the same rules; everything else it could not decide is unknown.
 */
import { computed } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import { checkName, RUN_LABEL, severityLabel } from "../../audits.ts";
import { useAudits } from "../../auditStore.ts";
import { shortTime } from "../../model.ts";

const audits = useAudits();
const GROUPS = [
  { key: "resolved", label: "Resolved", detail: "The same check finished again and no longer reports it." },
  { key: "persistent", label: "Persistent", detail: "Reported by both." },
  { key: "introduced", label: "Introduced", detail: "Reported only by the newer one." },
  { key: "unknown", label: "Unknown", detail: "The two audits cannot tell." },
] as const;
const REASONS: Record<string, string> = {
  CHECK_NOT_IN_CURRENT: "not in the newer audit",
  CHECK_NOT_IN_PREVIOUS: "not in the older audit",
  CURRENT_INCOMPLETE: "did not finish in the newer audit",
  PREVIOUS_INCOMPLETE: "did not finish in the older audit",
  RULES_DIFFER: "its rules changed between the two",
  CONFIGURATION_DIFFERS: "its policy or configuration changed between the two",
  NOT_DETERMINISTIC: "an agent may report differently each time",
};
const c = computed(() => audits.comparison?.comparison ?? null);
const reasons = computed(() => Object.entries(c.value?.reasons ?? {}));
/** Always older to newer, whichever row was clicked. */
function compare(other: string) {
  const at = (id: string | null) => audits.runs.findIndex((r) => r.runId === id);
  const [older, newer] = at(other) > at(audits.open) ? [other, audits.open] : [audits.open, other];
  if (older && newer) void audits.compare(older, newer);
}
</script>

<template>
  <ul class="evidence-list">
    <li v-for="r in audits.runs" :key="r.runId" class="evidence-row" :aria-current="r.runId === audits.open || undefined">
      <button type="button" class="finding-open" @click="audits.choose(r.runId)">
        <span class="finding-title">{{ shortTime(r.startedAt) }} · <code>{{ r.commit.slice(0, 12) }}</code></span>
        <span class="finding-meta">{{ r.mode === "deep" ? "Deep" : "Quick" }} · {{ r.scopes.length }} categor{{ r.scopes.length === 1 ? "y" : "ies" }} · {{ Object.values(r.counts).reduce((a, b) => a + b, 0) }} findings{{ r.runId === audits.open ? " · shown" : "" }}</span>
      </button>
      <span class="bar">
        <StatusTag :label="RUN_LABEL[r.state]" still />
        <UButton v-if="r.runId !== audits.open && r.hasReport && audits.run?.hasReport" size="xs" color="neutral" variant="outline" icon="i-lucide-file-diff" :aria-label="`Compare with ${shortTime(r.startedAt)}`" @click="compare(r.runId)">Compare</UButton>
      </span>
    </li>
  </ul>
  <section v-if="c && audits.comparison" class="group-block" aria-labelledby="comparison">
    <div class="section-head">
      <h3 id="comparison">{{ c.previousCommit.slice(0, 12) }} → {{ c.currentCommit.slice(0, 12) }}</h3>
      <StatusTag :label="c.comparable ? { text: 'Same checks', tone: 'ok' } : { text: 'Partly comparable', tone: 'warn' }" still />
    </div>
    <AppNotice v-if="reasons.length" tone="warn">
      Not every check can be compared:
      <ul>
        <li v-for="[id, code] in reasons" :key="id">{{ checkName(id) }}: {{ REASONS[code] ?? code }}</li>
      </ul>
    </AppNotice>
    <div class="health-tiles">
      <div v-for="g in GROUPS" :key="g.key" class="health-tile">
        <span class="health-tile-name">{{ c[g.key].length }} {{ g.label.toLowerCase() }}</span>
        <small>{{ g.detail }}</small>
      </div>
    </div>
    <template v-for="g in GROUPS" :key="g.key">
      <details v-if="c[g.key].length" :open="g.key !== 'persistent'">
        <summary>{{ g.label }}</summary>
        <ul class="evidence-list">
          <li v-for="f in c[g.key]" :key="f" class="evidence-row">
            <span class="evidence-title">{{ audits.comparison.findings[f]?.title ?? f.slice(0, 12) }}</span>
            <StatusTag v-if="audits.comparison.findings[f]" :label="severityLabel(audits.comparison.findings[f]!.severity)" still />
          </li>
        </ul>
      </details>
    </template>
  </section>
</template>
