<script setup lang="ts">
/**
 * Repository Health (issue #216): what one commit's checks and, when asked, an agent's reading of a
 * snapshot found; what was not looked at; and the way from a finding to a specification the person
 * edits and publishes. It starts an audit and nothing else: no job, no change, no approval.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppNotice from "../components/AppNotice.vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorNotice from "../components/ErrorNotice.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StatusTag from "../components/StatusTag.vue";
import {
  ASSURANCE,
  askedScopes,
  AUDIT_NEEDS,
  category,
  CHECK_LABEL,
  checkName,
  type Finding,
  filtered,
  type FindingFilter,
  notSelectable,
  place,
  reasonWords,
  RUN_LABEL,
  SCOPES,
  type Scope,
  scopeName,
  severityLabel,
  supportsAudits,
} from "../audits.ts";
import { type AuditTab, useAudits } from "../auditStore.ts";
import { shortTime } from "../model.ts";
import { usageWords } from "../profiles.ts";
import { useDispatcher } from "../store.ts";
import AuditCompare from "./health/AuditCompare.vue";
import AuditProgress from "./health/AuditProgress.vue";
import AuditRemediation from "./health/AuditRemediation.vue";
import AuditSetup from "./health/AuditSetup.vue";

const store = useDispatcher();
const audits = useAudits();
const repositories = computed(() =>
  Object.entries(store.config?.config?.repositories ?? {}).map(([value, r]) => ({ label: r.repository, value })),
);
const key = computed({
  get: () => store.route.repositoryKey ?? audits.key ?? repositories.value[0]?.value ?? undefined,
  set: (v) => {
    if (v) store.go({ name: "health", repositoryKey: v });
  },
});
/** The engine this window talks to has no audits yet: said before anything is asked of it. */
const engineReady = computed(() => !store.boot?.engine || supportsAudits(store.boot.engine.versions));
const asked = askedScopes(store.route.query);
const setup = ref(asked !== null);
const initial = ref<Scope[]>(asked ?? SCOPES.map((s) => s.value));

watch(
  [key, engineReady],
  ([k, ready]) => {
    if (k && ready) void audits.show(k);
  },
  { immediate: true },
);
// Followed while it runs, whatever screen is open: the timer is the store's, one at a time.
onMounted(() => {
  if (audits.running) audits.poll(0);
});

const run = computed(() => audits.run);
const live = computed(() => audits.running && run.value?.planId === audits.startedPlan);
const report = computed(() => audits.report);
const findings = computed(() => report.value?.findings ?? null);
const tiles = computed(() => SCOPES.map((s) => ({ ...s, ...category(s.value, run.value, findings.value) })));
const covered = computed(() => tiles.value.filter((t) => !["Not checked", "Not applicable"].includes(t.label.text)).length);

const filter = ref<FindingFilter>({ scope: "all", query: "" });
const shown = computed(() => filtered(findings.value ?? [], filter.value));
const SCOPE_ITEMS = [{ label: "All categories", value: "all" }, ...SCOPES.map((s) => ({ label: s.label, value: s.value }))];
const evidence = computed(() => new Map((report.value?.evidence ?? []).map((e) => [e.id, e])));
const expanded = ref<string | null>(null);
watch(
  () => audits.open,
  () => {
    expanded.value = null;
    remediating.value = false;
  },
);
const evidenceOf = (f: Finding) => f.evidenceIds.flatMap((id) => evidence.value.get(id) ?? []);

const remediating = ref(false);
async function preview() {
  remediating.value = true;
  await nextTick();
  document.getElementById("remediation-title")?.focus();
}
async function openSetup(scopes?: Scope[]) {
  if (scopes) initial.value = scopes;
  setup.value = true;
  await nextTick();
  document.getElementById("audit-setup-title")?.focus();
}
/** The same scopes at what the ref names now. */
const again = () => openSetup(run.value?.scopes);

const TABS = computed<{ value: AuditTab; label: string; icon: string; count?: number }[]>(() => [
  { value: "findings", label: "Findings", icon: "i-lucide-triangle-alert", count: findings.value?.length },
  { value: "checks", label: "Checks", icon: "i-lucide-list-checks" },
  { value: "evidence", label: "Evidence", icon: "i-lucide-shield-check", count: report.value?.evidence.length },
  { value: "history", label: "History", icon: "i-lucide-clock", count: audits.total },
]);
async function onTabKey(event: KeyboardEvent) {
  const at = TABS.value.findIndex((t) => t.value === audits.tab);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.value.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  audits.tab = TABS.value[(to + TABS.value.length) % TABS.value.length]?.value ?? audits.tab;
  await nextTick();
  document.getElementById(`audit-tab-${audits.tab}`)?.focus();
}
const leaveAtOnce = (_el: Element, done: () => void) => done();
onBeforeUnmount(() => {
  if (!audits.running) audits.stop();
});
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Repository Health</h1>
      <p class="lead">
        <template v-if="run">{{ run.ref }} · <code>{{ run.commit.slice(0, 12) }}</code></template>
        <template v-else>What a repository's own commit shows, with evidence. No score.</template>
      </p>
    </div>
    <div class="bar">
      <USelect v-if="repositories.length > 1" v-model="key" :items="repositories" aria-label="Repository" />
      <UButton v-if="key && engineReady && !audits.unsupported && !setup" icon="i-lucide-scan-search" :disabled="audits.running || !audits.handle" @click="openSetup()">Audit repository</UButton>
    </div>
  </div>

  <EmptyState v-if="!repositories.length" title="No repository to audit yet" body="An audit reads a repository this application routes. Add one in Repositories." icon="i-lucide-folder-git-2">
    <UButton @click="store.go({ name: 'repositories' })">Open Repositories</UButton>
  </EmptyState>
  <AppNotice v-else-if="!engineReady || audits.unsupported" tone="warn">
    This version's bundled engine has no repository audits. They need @comforge/cli {{ AUDIT_NEEDS.cli }} and @comforge/dispatch {{ AUDIT_NEEDS.dispatch }}, which a later version of Comforge Studio bundles.
  </AppNotice>
  <template v-else>
    <ErrorNotice :error="audits.problem" />
    <AuditSetup v-if="setup && audits.handle" :initial="initial" @close="setup = false" @started="setup = false" />

    <SkeletonRows v-if="audits.loading" label="Reading this repository's audits…" />
    <EmptyState
      v-else-if="!run && !setup"
      title="This repository has not been audited"
      body="A quick audit reads one commit with fixed checks, usually in seconds. It runs nothing of the repository and changes nothing."
      icon="i-lucide-stethoscope"
    >
      <UButton icon="i-lucide-scan-search" :disabled="!audits.handle" @click="openSetup()">Audit repository</UButton>
    </EmptyState>

    <AuditProgress v-if="run && live" :run="run" @cancel="audits.cancel()" />

    <template v-else-if="run">
      <div class="audit-line">
        <StatusTag :label="RUN_LABEL[run.state]" />
        <span>{{ shortTime(run.startedAt) }} · {{ run.mode === "deep" ? "Deep audit" : "Quick audit" }} · {{ covered }} of {{ SCOPES.length }} categories checked</span>
      </div>
      <AppNotice v-if="!run.current" tone="warn">
        This is about an older commit: {{ run.ref }} {{ run.refCommit ? `is now at ${run.refCommit.slice(0, 12)}` : "is gone" }}.
        <UButton size="xs" color="neutral" variant="outline" :disabled="audits.running" @click="again">Audit it again</UButton>
      </AppNotice>
      <AppNotice v-if="run.reasonCode" :tone="run.state === 'failed' ? 'error' : 'warn'">
        {{ reasonWords(run.reasonCode) }}
        <template v-if="!run.hasReport"> It has no report.</template>
      </AppNotice>

      <ul class="health-tiles" aria-label="Categories">
        <li v-for="t in tiles" :key="t.value">
          <button type="button" class="health-tile" :aria-pressed="filter.scope === t.value" @click="filter.scope = filter.scope === t.value ? 'all' : t.value; audits.tab = 'findings'">
            <span class="health-tile-name"><UIcon :name="t.icon" class="size-4" aria-hidden="true" />{{ scopeName(t.value) }}</span>
            <StatusTag :label="t.label" still />
            <small>{{ t.detail }}</small>
          </button>
        </li>
      </ul>

      <AuditRemediation v-if="remediating" @close="remediating = false" />

      <section class="inspector" aria-label="Audit">
        <div class="tabs" role="tablist" aria-label="Audit" @keydown="onTabKey">
          <UButton
            v-for="t in TABS"
            :id="`audit-tab-${t.value}`"
            :key="t.value"
            color="neutral"
            variant="ghost"
            role="tab"
            :icon="t.icon"
            :aria-selected="audits.tab === t.value"
            :aria-controls="`audit-panel-${t.value}`"
            :tabindex="audits.tab === t.value ? 0 : -1"
            @click="audits.tab = t.value"
          >
            {{ t.label }}<span v-if="t.count" class="tab-count" aria-hidden="true">{{ t.count }}</span><span v-if="t.count" class="sr-only">, {{ t.count }}</span>
          </UButton>
        </div>
        <Transition name="panel" @leave="leaveAtOnce">
          <div v-if="audits.tab === 'findings'" id="audit-panel-findings" key="findings" role="tabpanel" aria-labelledby="audit-tab-findings" class="inspector-panel">
            <div class="toolbar">
              <UInput v-model="filter.query" class="search" type="search" icon="i-lucide-search" placeholder="Filter findings" aria-label="Filter findings" maxlength="100" />
              <USelect v-model="filter.scope" :items="SCOPE_ITEMS" aria-label="Category" />
            </div>
            <p v-if="!report" class="muted">{{ run.hasReport ? "Reading the report…" : "There is no report to show." }}</p>
            <p v-else-if="!shown.length" class="muted">
              {{ findings?.length ? "No finding matches." : "The checks that finished reported nothing. See Checks for what did not run." }}
            </p>
            <ul v-else class="finding-list">
              <li v-for="f in shown" :key="f.fingerprint" class="finding" :data-open="expanded === f.fingerprint || undefined">
                <UCheckbox
                  :model-value="audits.selected.includes(f.fingerprint)"
                  :disabled="notSelectable(f) !== null"
                  :title="notSelectable(f) ?? undefined"
                  :aria-label="`Select: ${f.title}`"
                  @update:model-value="audits.toggle(f.fingerprint)"
                />
                <button type="button" class="finding-open" :aria-expanded="expanded === f.fingerprint" :aria-controls="`finding-${f.fingerprint}`" @click="expanded = expanded === f.fingerprint ? null : f.fingerprint">
                  <span class="finding-title">{{ f.title }}</span>
                  <span class="finding-meta">{{ scopeName(f.scope) }} · {{ ASSURANCE[f.assurance].label.text }}<template v-if="f.advisory"> · advisory</template><template v-if="place(evidenceOf(f)[0])"> · {{ place(evidenceOf(f)[0]) }}</template></span>
                </button>
                <StatusTag :label="severityLabel(f.severity)" still />
                <div v-if="expanded === f.fingerprint" :id="`finding-${f.fingerprint}`" class="finding-body">
                  <p>{{ f.explanation }}</p>
                  <div v-for="e in evidenceOf(f)" :key="e.id" class="finding-evidence">
                    <code>{{ place(e) ?? checkName(e.adapterId) }}</code>
                    <pre v-if="e.excerpt" class="code-surface">{{ e.excerpt }}</pre>
                    <small v-else-if="e.redacted" class="muted">The lines are not shown: they may hold a credential.</small>
                  </div>
                  <p><strong>Suggested change.</strong> {{ f.remediation }}</p>
                  <small class="muted">{{ ASSURANCE[f.assurance].detail }}<template v-if="f.confidence"> Confidence: {{ f.confidence }}.</template> Rule <code>{{ f.ruleId }}</code></small>
                </div>
              </li>
            </ul>
            <div v-if="audits.selected.length" class="save-bar" role="region" aria-label="Selected findings">
              <p><strong>{{ audits.selected.length }} finding{{ audits.selected.length === 1 ? "" : "s" }} selected</strong></p>
              <UButton color="neutral" variant="ghost" @click="audits.selected = []">Clear</UButton>
              <UButton icon="i-lucide-file-text" @click="preview">Preview remediation</UButton>
            </div>
          </div>
          <div v-else-if="audits.tab === 'checks'" id="audit-panel-checks" key="checks" role="tabpanel" aria-labelledby="audit-tab-checks" class="inspector-panel">
            <ul class="evidence-list">
              <li v-for="c in run.checks" :key="c.id" class="evidence-row">
                <span class="evidence-title">{{ checkName(c.id) }}</span>
                <StatusTag :label="CHECK_LABEL[c.state]" still />
                <small class="muted evidence-detail">
                  {{ c.id === "deep.investigation" ? "Selected categories" : scopeName(c.scope) }}<template v-if="c.coverage"> · {{ c.coverage.checked }} of {{ c.coverage.expected }} read</template><template v-if="c.cached"> · same as an earlier audit of this commit</template><template v-if="reasonWords(c.reasonCode)"> · {{ reasonWords(c.reasonCode) }}</template><template v-if="c.note"> {{ c.note }}</template>
                </small>
              </li>
            </ul>
            <p v-for="l in report?.limitations ?? []" :key="l" class="pref-note">{{ l }}</p>
            <p v-if="report?.usage" class="pref-note">Agent: {{ report.usage.models.join(", ") || report.usage.client }}. {{ usageWords(report.usage as never) }}.</p>
            <p v-if="report?.rejected" class="pref-note">Agent claims refused because their evidence did not hold: {{ Object.values(report.rejected).reduce((a, b) => a + b, 0) }}.</p>
          </div>
          <div v-else-if="audits.tab === 'evidence'" id="audit-panel-evidence" key="evidence" role="tabpanel" aria-labelledby="audit-tab-evidence" class="inspector-panel">
            <p class="evidence-summary">Made on this computer from commit <code>{{ run.commit.slice(0, 12) }}</code>. Not a published or signed artifact.</p>
            <ul class="evidence-list">
              <li v-for="e in (report?.evidence ?? []).slice(0, 200)" :key="e.id" class="evidence-row">
                <span class="evidence-title"><code>{{ place(e) ?? checkName(e.adapterId) }}</code></span>
                <small class="muted">{{ e.redacted ? "masked" : e.kind }}</small>
                <small class="muted evidence-detail">{{ checkName(e.adapterId) }} · SHA-256 {{ e.digest.slice(0, 16) }}…</small>
              </li>
            </ul>
            <p v-if="(report?.evidence.length ?? 0) > 200" class="pref-note">The first 200 of {{ report?.evidence.length }}.</p>
          </div>
          <div v-else id="audit-panel-history" key="history" role="tabpanel" aria-labelledby="audit-tab-history" class="inspector-panel">
            <AuditCompare />
          </div>
        </Transition>
      </section>
    </template>
  </template>
</template>
