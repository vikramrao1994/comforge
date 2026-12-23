<script setup lang="ts">
/**
 * One repository (issues #201, #206): Overview (its state and the one next step), Readiness (can a
 * job's checks run here), Environment (the values its jobs get), Capabilities (what the agent may
 * do, and what is in force), Governance (its committed policies, and this computer's test-first
 * default) and Automation (this computer's route, after delivery, after merge). Environment,
 * Capabilities, Governance and Automation edit one draft of the local dispatch configuration,
 * reviewed and saved once; saving authorizes no job. A known description is shown at once from the
 * store and read again in the background.
 */
import { computed, nextTick, onMounted, ref } from "vue";
import AppNotice from "../components/AppNotice.vue";
import StatusTag from "../components/StatusTag.vue";
import { AUDIT_LABEL, auditScopes } from "../audits.ts";
import { type Label, clockTime } from "../model.ts";
import { readiness } from "../presentation.ts";
import { provideRepositoryDraft } from "../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";
import RepositoryAutomation from "./repository/RepositoryAutomation.vue";
import RepositoryCapabilities from "./repository/RepositoryCapabilities.vue";
import RepositoryEnvironment from "./repository/RepositoryEnvironment.vue";
import RepositoryGovernance from "./repository/RepositoryGovernance.vue";
import RepositoryReadiness from "./repository/RepositoryReadiness.vue";

const store = useDispatcher();
const bridge = useBridge();
const TABS = [
  { value: "overview", label: "Overview", icon: "i-lucide-layout-dashboard" },
  { value: "readiness", label: "Readiness", icon: "i-lucide-list-checks" },
  { value: "environment", label: "Environment", icon: "i-lucide-key-round" },
  { value: "capabilities", label: "Capabilities", icon: "i-lucide-shield-check" },
  { value: "governance", label: "Governance", icon: "i-lucide-scale" },
  { value: "automation", label: "Automation", icon: "i-lucide-workflow" },
] as const;
type Tab = (typeof TABS)[number]["value"];
/** Routes of 0.1.5 keep working: Permissions is now Capabilities (its values: Environment). */
const LEGACY: Record<string, Tab> = { permissions: "capabilities" };
const asked = store.route.query ? (LEGACY[store.route.query] ?? store.route.query) : null;
const tab = ref<Tab>(TABS.some((t) => t.value === asked) ? (asked as Tab) : "overview");
const key = ref<string | null>(store.route.repositoryKey ?? null);
const repo = provideRepositoryDraft(key);
const cached = key.value ? (store.repositories[key.value] ?? null) : null;
const handle = ref<RepositoryHandle | null>(cached?.handle ?? null);
const onboarding = ref<Onboarding | null>(cached?.onboarding ?? null);
const problem = ref<string | null>(cached?.problem ?? null);
const readAt = ref<number | null>(cached?.readAt ?? null);

async function describe() {
  if (!handle.value) return;
  try {
    const doctor = await bridge.repositoryRead<{ onboarding: Onboarding }>(handle.value.handle, "repositoryDoctor", { offline: true });
    onboarding.value = doctor.onboarding;
    problem.value = null;
    readAt.value = Date.now();
    const entry = key.value ? store.repositories[key.value] : undefined;
    if (entry) Object.assign(entry, { handle: handle.value, onboarding: doctor.onboarding, problem: null, readAt: readAt.value });
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be read.";
  }
}
onMounted(async () => {
  repo.reload();
  void repo.readPolicy();
  void repo.readCapabilities();
  void repo.readCredentials();
  try {
    if (key.value) handle.value = await bridge.repositoryOpen(key.value);
    else if (store.route.handle) {
      // Chosen in the native picker a moment ago: ask for its description again by handle.
      const doctor = await bridge.repositoryRead<{ onboarding: Onboarding }>(store.route.handle, "repositoryDoctor", { offline: true });
      handle.value = { handle: store.route.handle, path: "", repository: null, remote: "none", head: null, branch: null };
      onboarding.value = doctor.onboarding;
      readAt.value = Date.now();
      return;
    }
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be opened.";
  }
  await describe();
  await repo.readCommitted(handle.value?.handle);
});

const ready = computed(() => readiness(onboarding.value, problem.value));
const STATE_DETAIL: Record<string, string> = {
  "ready-governed": "Trusted baseline verified · ready",
  "ready-read-only": "On the base branch · a blocker remains",
  "awaiting-owner-authorization": "Awaiting the owner's authorization",
  "awaiting-trusted-baseline": "Committed locally · not on the base branch yet",
  "local-plan": "Local draft · not committed",
};
const stateLabel = computed(() => ({ ...ready.value.label, text: STATE_DETAIL[onboarding.value?.state ?? ""] ?? ready.value.label.text }));
async function onTabKey(event: KeyboardEvent) {
  const at = TABS.findIndex((t) => t.value === tab.value);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  tab.value = TABS[(to + TABS.length) % TABS.length]?.value ?? tab.value;
  await nextTick();
  document.getElementById(`tab-${tab.value}`)?.focus();
}
/** Switches tab from a button inside a panel (which goes away with it): focus moves to the tab. */
async function openTab(next: Tab) {
  tab.value = next;
  await nextTick();
  document.getElementById(`tab-${next}`)?.focus();
}
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const routed = computed(() => (repo.identity.value.ok ? repo.identity.value.repository : null));
const baseline = computed(() => onboarding.value?.trustedBaseline?.status ?? null);

// ── Overview: each area's state at a glance, and where it is changed ────────────────────────
const attention = computed(() => repo.bindings.value.filter((b) => repo.credentialOf(b.from) !== "present").length);
const environmentLabel = computed<Label>(() =>
  repo.bindings.value.length === 0
    ? { text: "None", tone: "neutral" }
    : attention.value
      ? { text: `${attention.value} need attention`, tone: "warn" }
      : { text: `${repo.bindings.value.length} available`, tone: "ok" },
);
const policyLabel = computed<Label>(() => {
  const p = repo.policy.value;
  if (p.status === "ready") return p.policies.some((x) => x.launchable === false) ? { text: "An agent cannot launch", tone: "error" } : { text: "Read · can launch", tone: "ok" };
  if (p.status === "failed") return { text: "Could not be read", tone: "error" };
  if (p.status === "not-configured") return { text: "Not routed", tone: "neutral" };
  return { text: "Reading", tone: "neutral" };
});
const policyDetail = computed(() => {
  const p = repo.policy.value;
  if (p.status === "failed") return `${p.message} ${p.recovery}`;
  if (p.status === "not-configured") return p.reason;
  if (p.status === "ready" || p.status === "stale") {
    const enforced = p.policies.filter((x) => x.mode === "enforce").length;
    return `${enforced ? "Enforced" : "The clients' own settings"} for ${p.policies.length} agent${p.policies.length === 1 ? "" : "s"}, from the saved configuration.`;
  }
  return "From the saved configuration.";
});
const follow = computed(() => repo.entry.value?.followUp ?? {});
const automationDetail = computed(() =>
  !key.value
    ? "Not routed: no dispatcher takes work from it."
    : `CI after delivery: ${follow.value.ci ?? "off"} · reviews: ${follow.value.reviews === "authorized" ? "from the budget" : "ask each time"}`,
);

// ── Save ─────────────────────────────────────────────────────────────────────────────────
const widenCount = computed(() => repo.changes.value.filter((c) => c.widens).length);
const reviewing = ref(false);
async function save() {
  if (await repo.save()) reviewing.value = false;
}
function discard() {
  repo.reload();
  reviewing.value = false;
}
// A tab chosen anew: its panel rises in; the old one leaves at once (#201, R15).
const leaveAtOnce = (_el: Element, done: () => void) => done();
</script>

<template>
  <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-arrow-left" class="back" @click="store.go({ name: 'repositories' })">Repositories</UButton>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">{{ routed ?? handle?.repository ?? "Repository" }}</h1>
      <p v-if="onboarding" class="lead">
        {{ onboarding.repository.languages.join(", ") || "No language detected" }} ·
        {{ onboarding.repository.defaultBranch ?? "base branch unknown" }}<template v-if="inferred"> (inferred, not confirmed by the remote)</template>
      </p>
    </div>
    <div class="bar">
      <StatusTag :label="stateLabel" />
      <!-- Issue #216: the audit starts from where the person is; the scope is preselected, never widened. -->
      <UButton v-if="key" color="neutral" variant="outline" icon="i-lucide-stethoscope" @click="store.go({ name: 'health', repositoryKey: key, query: auditScopes(tab) })">{{ AUDIT_LABEL[tab] ?? "Audit repository" }}</UButton>
    </div>
  </div>
  <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>
  <AppNotice v-if="key && !repo.identity.value.ok" tone="error">{{ repo.identity.value.message }} {{ repo.identity.value.recovery }}</AppNotice>

  <!-- Tabs with the keyboard of the ARIA pattern: one tab stop, arrows, Home and End. -->
  <div class="tabs" role="tablist" aria-label="Repository" @keydown="onTabKey">
    <UButton
      v-for="t in TABS"
      :id="`tab-${t.value}`"
      :key="t.value"
      color="neutral"
      variant="ghost"
      role="tab"
      :icon="t.icon"
      :aria-selected="tab === t.value"
      :aria-controls="`panel-${t.value}`"
      :tabindex="tab === t.value ? 0 : -1"
      @click="tab = t.value"
    >
      {{ t.label }}
    </UButton>
  </div>

  <Transition name="panel" @leave="leaveAtOnce">
  <div v-if="tab === 'overview'" id="panel-overview" role="tabpanel" aria-labelledby="tab-overview">
    <section class="pref-section" aria-labelledby="readiness-heading">
      <h2 id="readiness-heading" class="pref-heading">At a glance</h2>
      <div class="pref-group">
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Repository setup</span>
            <span class="pref-description">
              {{ ready.detail }} Trusted baseline: {{ problem ? "unknown (the repository could not be read)" : !onboarding ? "not read yet" : (baseline ?? (onboarding.state === "ready-governed" ? "verified" : "not verified")) }}<template v-if="readAt"> · read {{ clockTime(new Date(readAt).toISOString()) }}</template>
            </span>
          </div>
          <div class="pref-control">
            <StatusTag :label="ready.label" />
            <UButton v-if="ready.action.tab !== 'overview'" size="sm" :color="ready.action.primary ? 'primary' : 'neutral'" :variant="ready.action.primary ? 'solid' : 'outline'" @click="openTab(ready.action.tab)">{{ ready.action.label }}</UButton>
          </div>
        </div>
        <template v-if="key">
          <button type="button" class="pref-row glance" @click="openTab('environment')">
            <UIcon name="i-lucide-key-round" class="size-4 glance-icon" aria-hidden="true" />
            <span class="pref-text">
              <span class="pref-label">Environment</span>
              <span class="pref-description">{{ repo.bindings.value.length ? `${repo.bindings.value.length} value${repo.bindings.value.length === 1 ? "" : "s"} for this repository's jobs.` : "No value is given to this repository's jobs." }}</span>
            </span>
            <StatusTag :label="environmentLabel" />
          </button>
          <button type="button" class="pref-row glance" @click="openTab('capabilities')">
            <UIcon name="i-lucide-shield-check" class="size-4 glance-icon" aria-hidden="true" />
            <span class="pref-text">
              <span class="pref-label">Effective policy</span>
              <span class="pref-description">{{ policyDetail }}</span>
            </span>
            <StatusTag :label="policyLabel" />
          </button>
          <button type="button" class="pref-row glance" @click="openTab('readiness')">
            <UIcon name="i-lucide-list-checks" class="size-4 glance-icon" aria-hidden="true" />
            <span class="pref-text">
              <span class="pref-label">Readiness</span>
              <span class="pref-description">Whether the repository's checks can run in a job here, before you approve one.</span>
            </span>
            <UIcon name="i-lucide-chevron-right" class="size-4" aria-hidden="true" />
          </button>
        </template>
        <button type="button" class="pref-row glance" @click="openTab('automation')">
          <UIcon name="i-lucide-workflow" class="size-4 glance-icon" aria-hidden="true" />
          <span class="pref-text">
            <span class="pref-label">Dispatch on this computer</span>
            <span class="pref-description">{{ automationDetail }}</span>
          </span>
          <StatusTag :label="key ? { text: 'Routed', tone: 'ok' } : { text: 'Route it', tone: 'neutral' }" />
        </button>
      </div>
      <AppNotice v-if="onboarding?.next?.length">
        Next, from the repository's own setup:
        <ul>
          <li v-for="step in onboarding.next" :key="step">{{ step }}</li>
        </ul>
      </AppNotice>
    </section>
    <details class="pref-section">
      <summary>Advanced: local path, head and detection</summary>
      <dl class="facts">
        <dt>Folder</dt>
        <dd><code>{{ handle?.path || "unavailable" }}</code></dd>
        <dt>Branch and head</dt>
        <dd>{{ handle?.branch ?? "?" }} · <code>{{ handle?.head ?? "?" }}</code></dd>
        <dt>Remote</dt>
        <dd>{{ handle?.remote ?? "?" }}</dd>
        <template v-if="onboarding?.repository.ambiguity?.length">
          <dt>Detection</dt>
          <dd>{{ onboarding.repository.ambiguity.join("; ") }}</dd>
        </template>
      </dl>
    </details>
  </div>
  <div v-else-if="tab === 'readiness'" id="panel-readiness" role="tabpanel" aria-labelledby="tab-readiness">
    <RepositoryReadiness v-if="key" @open="openTab" />
    <AppNotice v-else>Readiness belongs to a routed repository. Add its route under Automation first.</AppNotice>
  </div>
  <div v-else-if="tab === 'environment'" id="panel-environment" role="tabpanel" aria-labelledby="tab-environment">
    <RepositoryEnvironment v-if="repo.entry.value" />
    <AppNotice v-else>Values belong to a routed repository. Add its route under Automation first.</AppNotice>
  </div>
  <div v-else-if="tab === 'capabilities'" id="panel-capabilities" role="tabpanel" aria-labelledby="tab-capabilities">
    <RepositoryCapabilities v-if="repo.entry.value" @open="openTab" />
    <AppNotice v-else>Capabilities belong to a routed repository. Add its route under Automation first.</AppNotice>
  </div>
  <div v-else-if="tab === 'governance'" id="panel-governance" role="tabpanel" aria-labelledby="tab-governance">
    <RepositoryGovernance :handle="handle" :onboarding="onboarding" @refresh="describe" />
  </div>
  <div v-else id="panel-automation" role="tabpanel" aria-labelledby="tab-automation">
    <RepositoryAutomation v-model:repository-key="key" :handle="handle" />
  </div>
  </Transition>

  <!-- One review for every tab's changes; the native confirmation still names each widening. -->
  <div v-if="repo.dirty.value" class="save-bar" role="region" aria-label="Unsaved repository settings">
    <p>
      <strong>{{ repo.changes.value.length }} unsaved change{{ repo.changes.value.length === 1 ? "" : "s" }}</strong>
      <span v-if="widenCount" class="widens"> · {{ widenCount }} widen{{ widenCount === 1 ? "s" : "" }} what may run</span>
    </p>
    <UButton color="neutral" variant="ghost" :aria-expanded="reviewing" aria-controls="save-review" @click="reviewing = !reviewing">{{ reviewing ? "Hide" : "Review" }}</UButton>
    <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="discard">Discard</UButton>
    <UButton :disabled="store.busy !== null" icon="i-lucide-save" @click="save">Save</UButton>
    <ul v-if="reviewing" id="save-review" class="changes save-review">
      <li v-for="c in repo.changes.value" :key="c.text" :data-widens="c.widens || undefined">
        <UIcon v-if="c.widens" name="i-lucide-triangle-alert" class="size-4" aria-hidden="true" />
        {{ c.text }}<span v-if="c.widens" class="sr-only"> (widens what may run)</span>
      </li>
      <li class="pref-description">Saving authorizes no job. A job approved before keeps what it was approved for; a changed policy needs a new approval.</li>
    </ul>
  </div>
</template>
