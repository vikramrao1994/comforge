<script setup lang="ts">
/**
 * Repository Health (issue #216): what one commit's checks and, when asked, an agent's reading of a
 * snapshot found; what was not looked at; and the way from a finding to a specification the person
 * edits and publishes. It starts an audit and nothing else: no job, no change, no approval.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppNotice from "../components/AppNotice.vue";
import CopyForAgent from "../components/CopyForAgent.vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorNotice from "../components/ErrorNotice.vue";
import FocusFrame from "../components/FocusFrame.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { auditActor } from "../actorSources.ts";
import { identity } from "../agents.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import StatusTag from "../components/StatusTag.vue";
import {
  askedScopes,
  AUDIT_NEEDS,
  CHECK_LABEL,
  category,
  checkName,
  filtered,
  notSelectable,
  place,
  reasonWords,
  RUN_LABEL,
  SCOPES,
  type Scope,
  scopeName,
  severities,
  severityLabel,
  supportsAudits,
} from "../audits.ts";
import { type AuditTab, saveChoices } from "../auditSession.ts";
import { MOST_SELECTED, useAudits } from "../auditStore.ts";
import { shortTime } from "../model.ts";
import { usageWords } from "../profiles.ts";
import { useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";
import AuditCompare from "./health/AuditCompare.vue";
import AuditProgress from "./health/AuditProgress.vue";
import AuditRemediation from "./health/AuditRemediation.vue";
import AuditSetup from "./health/AuditSetup.vue";
import FindingInspector from "./health/FindingInspector.vue";
import HealthMatrix from "./health/HealthMatrix.vue";

const store = useDispatcher();
const audits = useAudits();
const workspace = useWorkspace();
/** Every repository this window knows: the configured ones and the local folders opened in it. */
const repositories = computed(() => [
  ...Object.entries(store.config?.config?.repositories ?? {}).map(([value, r]) => ({ label: r.repository, value: `key:${value}` })),
  ...workspace.unrouted.map((l) => ({ label: `${localName(l)} · local`, value: `local:${l.handle}` })),
]);
const chosen = computed({
  get: () => {
    if (store.route.repositoryKey) return `key:${store.route.repositoryKey}`;
    if (store.route.handle) return `local:${store.route.handle}`;
    const known = repositories.value.map((r) => r.value);
    return audits.place && known.includes(audits.place) ? audits.place : known[0];
  },
  set: (v) => {
    if (v?.startsWith("key:")) store.go({ name: "health", repositoryKey: v.slice(4) });
    else if (v) store.go({ name: "health", handle: v.slice(6) });
  },
});
/** The engine this window talks to has no audits yet: said before anything is asked of it. */
const engineReady = computed(() => !store.boot?.engine || supportsAudits(store.boot.engine.versions));
const asked = askedScopes(store.route.query);
const setup = ref(asked !== null);
const initial = ref<Scope[]>(asked ?? SCOPES.map((s) => s.value));

watch(
  [chosen, engineReady, () => workspace.local],
  ([at, ready]) => {
    if (!at || !ready) return;
    if (at.startsWith("key:")) void audits.show(at.slice(4));
    else {
      const folder = workspace.localBy(at.slice(6));
      if (folder) void audits.show(null, folder);
    }
  },
  { immediate: true },
);
// Followed while it runs, whatever screen is open: the timer is the store's, one at a time.
onMounted(() => {
  void workspace.loadLocal();
  if (audits.running) audits.poll(0);
});

const run = computed(() => audits.run);
const live = computed(() => audits.running && run.value?.planId === audits.startedPlan);
/** Started, and its record has not been seen yet. */
const starting = computed(() => audits.planning || (audits.running && !live.value));
const report = computed(() => audits.report);
const findings = computed(() => report.value?.findings ?? null);
// Who audited (#227): fixed checks on this computer, and an agent only where its investigation was recorded.
// The agent is named only where the report names the client it used.
const auditor = computed(() => auditActor(run.value ? { ...run.value, client: report.value?.usage?.client ?? null, findings: report.value ? report.value.findings.length : null } : null));
const auditorWords = computed(() =>
  run.value?.mode !== "deep" ? "fixed checks on this computer, not AI" : auditor.value.kind === "agent" ? `fixed checks and an agent${auditor.value.actualClient ? ` (${identity(auditor.value.actualClient).name})` : ""}` : "fixed checks; no agent investigation is recorded",
);
const covered = computed(
  () => SCOPES.filter((s) => (run.value?.checks ?? []).some((c) => c.scope === s.value && (c.state === "pass" || c.state === "findings"))).length,
);

const shown = computed(() => filtered(findings.value ?? [], audits.filter));
const SCOPE_ITEMS = [{ label: "All categories", value: "all" }, ...SCOPES.map((s) => ({ label: s.label, value: s.value }))];
const found = computed(() => severities(filtered(findings.value ?? [], { ...audits.filter, severity: "all" })));
const evidence = computed(() => new Map((report.value?.evidence ?? []).map((e) => [e.id, e])));
/** The inspected finding: the one chosen, or the worst of those shown. */
const current = computed(() => shown.value.find((f) => f.fingerprint === audits.finding) ?? shown.value[0] ?? null);
const evidenceOf = (f: { evidenceIds: string[] }) => f.evidenceIds.flatMap((id) => evidence.value.get(id) ?? []);
async function onFindingKey(event: KeyboardEvent) {
  const at = shown.value.findIndex((f) => f.fingerprint === current.value?.fingerprint);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.value.length - 1 }[event.key];
  const next = to === undefined ? undefined : shown.value[to];
  if (!next || !(event.target as HTMLElement).classList.contains("finding-open")) return;
  event.preventDefault();
  audits.finding = next.fingerprint;
  await nextTick();
  document.getElementById(`finding-${next.fingerprint}`)?.focus();
}
// An audit that ended while it was watched: its findings arrive, once. Coming back shows them at rest.
const arriving = computed(() => audits.arrived !== null && audits.arrived === run.value?.runId);
/** Said to who cannot see the screen change: the end of an audit that was watched here. */
const ended = ref("");
watch(live, async (now, was) => {
  if (now) {
    ended.value = "";
    await focusOn("audit-progress");
  } else if (was && run.value) {
    const n = Object.values(run.value.counts).reduce((a, b) => a + b, 0);
    ended.value = `Audit ${run.value.state}: ${n} finding${n === 1 ? "" : "s"}.`;
    // Only if the person was at what just went away.
    const at = document.activeElement;
    if (at === document.body || at?.closest('[aria-labelledby="audit-progress"]')) await focusOn("audit-result");
  }
});
/** Moves focus to what replaced the control that was pressed, so that it never falls to the page. */
async function focusOn(id: string) {
  await nextTick();
  document.getElementById(id)?.focus();
}

const remediating = ref(audits.drafting !== null);
// A draft that came back with its repository (another one chosen, or a reload) is shown again.
watch(() => audits.place, () => {
  remediating.value = audits.drafting !== null;
});
// Choices and words only, for a reload of the window: kept while this screen can change them.
watch(() => JSON.stringify(audits.choices()), () => saveChoices(audits.choices()), { flush: "post" });
const preview = () => {
  remediating.value = true;
  return focusOn("remediation-title");
};
function closeDraft() {
  remediating.value = false;
  audits.drafting = null;
  void focusOn(focusing.value ? "finding-inspector-title" : current.value ? `finding-${current.value.fingerprint}` : "audit-tab-findings");
}
function clearSelection() {
  audits.selected = [];
  void focusOn(current.value ? `finding-${current.value.fingerprint}` : "audit-tab-findings");
}
function closeSetup() {
  setup.value = false;
  void focusOn(focusing.value ? "finding-inspector-title" : "choose-checks");
}
const full = computed(() => audits.selected.length >= MOST_SELECTED);
/** The repository's own page, whose tasks led here. */
const home = computed(() => {
  const { repositoryKey, handle } = audits.route();
  return { name: "repository" as const, query: "overview", ...(repositoryKey ? { repositoryKey } : { handle }) };
});
const missing = computed(() => Boolean(workspace.local && store.route.handle && !workspace.localBy(store.route.handle)));
/** This finding, with whatever was selected beside it. */
function draft(fingerprint: string) {
  if (!audits.selected.includes(fingerprint)) {
    // A full selection has no room for it: then it is drafted alone.
    if (full.value) audits.selected = [];
    audits.toggle(fingerprint);
  }
  void preview();
}
async function openSetup(scopes?: Scope[]) {
  if (scopes) initial.value = scopes;
  setup.value = true;
  await nextTick();
  document.getElementById("audit-setup-title")?.focus();
}
/** The same scopes at what the ref names now. */
const again = () => openSetup(run.value?.scopes);
// ── One finding at a time (issue #223, R1): the same list, filter and choice ────────────────────
const place0 = computed(() => shown.value.findIndex((f) => f.fingerprint === current.value?.fingerprint));
const focusing = computed(() => audits.focus && !live.value && current.value !== null);
const step = (by: -1 | 1) => {
  const next = shown.value[place0.value + by];
  if (next) audits.finding = next.fingerprint;
};
function oneAtATime() {
  audits.finding = current.value?.fingerprint ?? null;
  audits.tab = "findings";
  audits.focus = true;
}
async function leaveFocus() {
  audits.focus = false;
  await nextTick();
  if (current.value) await focusOn(`finding-${current.value.fingerprint}`);
}
// From the palette, as often as it is asked.
watch(
  () => store.route,
  (route) => {
    if (route.name === "health" && route.query === "focus") audits.focus = true;
  },
  { immediate: true },
);
// Nothing to look at one by one, once that is known: it is not kept to open by itself later.
watch(
  () => audits.focus && audits.listed && !audits.loading && !current.value && (!run.value?.hasReport || report.value !== null),
  (none) => {
    if (none) audits.focus = false;
  },
  { immediate: true },
);
/** Drafted together with this one, which the list's own bar says and this view has to. */
const beside = computed(() => audits.selected.filter((f) => f !== current.value?.fingerprint).length);
const omitted = computed(() => {
  const n = report.value?.omitted;
  return n ? `${n} more finding${n === 1 ? " was" : "s were"} left out of the report by the engine's limit. Audit fewer categories to see them.` : null;
});
/** Whose button is the solid one: one task at a time has it, and the others are drawn quietly. */
const lead = computed<"draft" | "setup" | "selection" | "audit" | "finding" | null>(() => {
  if (remediating.value) return "draft";
  if (setup.value) return "setup";
  if (live.value || starting.value) return null;
  if (focusing.value) return "finding";
  if (audits.selected.length) return "selection";
  if (!run.value?.hasReport || !run.value.current) return "audit";
  return audits.tab === "findings" && current.value ? "finding" : null;
});
const busy = computed(() => audits.running || audits.planning || audits.elsewhere !== null || !audits.handle);
const ready = computed(() => Boolean(chosen.value) && engineReady.value && !audits.unsupported);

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
async function choose() {
  const picked = await workspace.choose();
  if (picked) store.go({ name: "health", handle: picked.handle });
}
onBeforeUnmount(() => {
  // Gone somewhere else: the way back is to the list, at the same finding. A reload keeps it.
  audits.focus = false;
  audits.arrived = null;
  if (!audits.running && !audits.elsewhere) audits.stop();
});
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Repository Health</h1>
      <p class="lead">
        <template v-if="run">{{ audits.name }} · {{ run.ref }} · <code>{{ run.commit.slice(0, 12) }}</code></template>
        <template v-else>What a repository's own commit shows, with evidence. No score.</template>
      </p>
    </div>
    <div class="bar">
      <UButton v-if="audits.handle" color="neutral" variant="ghost" icon="i-lucide-folder-git-2" @click="store.go(home)">Open repository</UButton>
      <USelect v-if="repositories.length > 1" v-model="chosen" :items="repositories" aria-label="Repository" />
      <template v-if="ready && !setup && !focusing">
        <UButton id="choose-checks" color="neutral" variant="outline" icon="i-lucide-scan-search" :disabled="busy" @click="openSetup()">Choose checks</UButton>
        <UButton icon="i-lucide-play" :color="lead === 'audit' ? 'primary' : 'neutral'" :variant="lead === 'audit' ? 'solid' : 'outline'" :loading="starting" :disabled="busy" @click="audits.quick()">Run quick audit</UButton>
      </template>
    </div>
  </div>

  <EmptyState v-if="workspace.local && !repositories.length" title="No repository to audit yet" body="Choose the folder of a repository on this computer. Nothing in it is run or changed, and no account is needed." icon="i-lucide-folder-git-2">
    <UButton icon="i-lucide-folder-open" :disabled="store.busy !== null" @click="choose">Choose a folder</UButton>
  </EmptyState>
  <AppNotice v-else-if="!engineReady || audits.unsupported" tone="warn">
    This version's bundled engine has no repository audits. They need @comforge/cli {{ AUDIT_NEEDS.cli }} and @comforge/dispatch {{ AUDIT_NEEDS.dispatch }}, which a later version of Comforge Studio bundles.
  </AppNotice>
  <template v-else>
    <p class="sr-only" role="status">{{ ended }}</p>
    <ErrorNotice :error="audits.problem" />
    <AppNotice v-if="missing" tone="error">This folder is not open any more. Choose it again under Repositories.</AppNotice>
    <AppNotice v-if="audits.elsewhere">The audit of {{ audits.elsewhere.name }} is still running. One runs at a time. <UButton size="xs" color="neutral" variant="outline" @click="store.go(audits.elsewhere.route)">Open it</UButton></AppNotice>
    <AppNotice v-if="run && audits.dirtyPlan === run.planId">The folder has uncommitted changes. They are not part of this audit.</AppNotice>
    <AuditSetup v-if="setup && audits.handle" :initial="initial" @close="closeSetup" @started="setup = false" />

    <SkeletonRows v-if="audits.loading" label="Reading this repository's audits…" />
    <EmptyState
      v-else-if="!run && !setup && !starting && audits.listed"
      title="This repository has not been audited"
      body="A quick audit reads one commit with fixed checks, usually in seconds. It runs nothing of the repository and changes nothing. A deep audit is under Choose checks: it starts an agent, and asks first."
      icon="i-lucide-heart-pulse"
    />

    <p v-if="starting && !live" class="audit-line" role="status"><UIcon name="i-lucide-loader" class="size-4" aria-hidden="true" />{{ audits.planning ? "Pinning the commit…" : "Starting…" }}</p>
    <AuditProgress v-if="run && live" :run="run" @cancel="audits.cancel()" />

    <template v-else-if="run">
      <div id="audit-result" class="audit-line" tabindex="-1">
        <ActorAvatar :actor="auditor" :size="24" still />
        <StatusTag :label="RUN_LABEL[run.state]" />
        <span>{{ shortTime(run.startedAt) }} · {{ run.mode === "deep" ? "Deep audit" : "Quick audit" }} · {{ auditorWords }} · {{ covered }} of {{ SCOPES.length }} categories checked</span>
      </div>
      <AppNotice v-if="!run.current" tone="warn">
        This is about an older commit: {{ run.ref }} {{ run.refCommit ? `is now at ${run.refCommit.slice(0, 12)}` : "is gone" }}.
        <UButton size="xs" color="neutral" variant="outline" :disabled="audits.running" @click="again">Audit it again</UButton>
      </AppNotice>
      <AppNotice v-if="run.reasonCode" :tone="run.state === 'failed' ? 'error' : 'warn'">
        {{ reasonWords(run.reasonCode) }}
        <template v-if="!run.hasReport"> It has no report.</template>
      </AppNotice>

      <FocusFrame v-if="focusing && current" name="Findings" :at="place0" :total="shown.length" :item="current.fingerprint" :title="current.title" :still="remediating" :before="place0 > 0" :after="place0 < shown.length - 1" @previous="step(-1)" @next="step(1)" @leave="leaveFocus">
        <p v-if="shown.length !== findings?.length" class="pref-note">Only those the filter shows, of {{ findings?.length }}.</p>
        <p v-if="omitted" class="pref-note">{{ omitted }}</p>
        <AuditRemediation v-if="remediating" @close="closeDraft" />
        <FindingInspector v-else :key="current.fingerprint" :finding="current" :run="run" :evidence="evidenceOf(current)" :lead="lead === 'finding'" :beside="full && !audits.selected.includes(current.fingerprint) ? 0 : beside" @draft="draft(current.fingerprint)" />
      </FocusFrame>
      <template v-else>
      <HealthMatrix :run="run" :findings="findings" :chosen="audits.filter.scope" @choose="(s) => { audits.filter.scope = audits.filter.scope === s ? 'all' : s; audits.tab = 'findings'; }" />

      <AuditRemediation v-if="remediating" @close="closeDraft" />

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
              <UInput v-model="audits.filter.query" class="search" type="search" icon="i-lucide-search" placeholder="Filter findings" aria-label="Filter findings" maxlength="100" />
              <USelect v-model="audits.filter.scope" :items="SCOPE_ITEMS" aria-label="Category" />
              <div v-if="found.length" class="segmented" role="group" aria-label="Severity">
                <UButton
                  v-for="s in found"
                  :key="s.severity"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  :aria-pressed="audits.filter.severity === s.severity"
                  @click="audits.filter.severity = audits.filter.severity === s.severity ? 'all' : s.severity"
                >{{ severityLabel(s.severity).text }} <span class="tab-count">{{ s.count }}</span></UButton>
              </div>
              <UButton v-if="shown.length > 1" color="neutral" variant="outline" size="sm" icon="i-lucide-eye" @click="oneAtATime">One at a time</UButton>
            </div>
            <p v-if="omitted" class="pref-note">{{ omitted }}</p>
            <p v-if="!report" class="muted">{{ run.hasReport ? "Reading the report…" : "There is no report to show." }}</p>
            <p v-else-if="!shown.length" class="muted">
              {{ findings?.length ? "No finding matches." : "The checks that finished reported nothing. See Checks for what did not run." }}
            </p>
            <div v-else class="finding-split">
              <TransitionGroup tag="ul" name="arrive" @leave="leaveAtOnce" :appear="arriving" :css="arriving" class="finding-list" aria-label="Findings" @after-enter="audits.arrived = null" @keydown="onFindingKey">
                <li v-for="f in shown" :key="f.fingerprint" class="finding" :data-current="current?.fingerprint === f.fingerprint || undefined">
                  <UCheckbox
                    :model-value="audits.selected.includes(f.fingerprint)"
                    :disabled="notSelectable(f) !== null || (full && !audits.selected.includes(f.fingerprint))"
                    :title="notSelectable(f) ?? undefined"
                    :aria-label="`Select: ${f.title}`"
                    @update:model-value="audits.toggle(f.fingerprint)"
                  />
                  <button
                    :id="`finding-${f.fingerprint}`"
                    type="button"
                    class="finding-open"
                    :aria-current="current?.fingerprint === f.fingerprint ? 'true' : undefined"
                    :tabindex="current?.fingerprint === f.fingerprint ? 0 : -1"
                    @click="audits.finding = f.fingerprint"
                  >
                    <span class="finding-title">{{ f.title }}</span>
                    <span class="finding-meta">{{ scopeName(f.scope) }}<template v-if="f.assurance !== 'deterministic'"> · {{ f.assurance === "confirmed" ? "confirmed" : f.assurance === "unverified" ? "unverified" : "agent reported" }}</template><template v-if="f.advisory"> · advisory</template><template v-if="place(evidenceOf(f)[0])"> · {{ place(evidenceOf(f)[0]) }}</template></span>
                  </button>
                  <StatusTag :label="severityLabel(f.severity)" still />
                </li>
              </TransitionGroup>
              <FindingInspector v-if="current" :key="current.fingerprint" :finding="current" :run="run" :evidence="evidenceOf(current)" :lead="lead === 'finding'" @draft="draft(current.fingerprint)" />
            </div>
            <div v-if="audits.selected.length" class="save-bar" role="region" aria-label="Selected findings">
              <p><strong>{{ audits.selected.length }} finding{{ audits.selected.length === 1 ? "" : "s" }} selected</strong><template v-if="full">, the most one draft takes</template></p>
              <UButton color="neutral" variant="ghost" @click="clearSelection">Clear</UButton>
              <UButton icon="i-lucide-file-text" :color="lead === 'selection' ? 'primary' : 'neutral'" :variant="lead === 'selection' ? 'solid' : 'outline'" @click="preview">Draft from selection</UButton>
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
            <CopyForAgent v-if="run.hasReport" id="audit-handoff" class="group-block" label="Look into this audit yourself" note="A read-only prompt over this audit's findings, made by the engine. Copying starts no agent and allows nothing." :make="(client) => audits.handoff(client)" />
          </div>
        </Transition>
      </section>
      </template>
    </template>
  </template>
</template>
