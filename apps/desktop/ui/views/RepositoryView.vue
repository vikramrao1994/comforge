<script setup lang="ts">
/**
 * One repository, routed to the dispatcher or only a folder on this computer (issue #223): Overview (the
 * one next step, and six things to do), Architecture (who imports whom), Readiness (can a
 * job's checks run here), Environment (the values its jobs get), Capabilities (what the agent may
 * do, and what is in force), Governance (its committed policies, and this computer's test-first
 * default; at its end, a model checker's report that the person opens, issue #232) and Automation (this
 * computer's route, after delivery, after merge). Environment,
 * Capabilities, Governance and Automation edit one draft of the local dispatch configuration,
 * reviewed and saved once; saving authorizes no job. A known description is shown at once from the
 * store and read again in the background.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import AppNotice from "../components/AppNotice.vue";
import EmptyState from "../components/EmptyState.vue";
import FoldSection from "../components/FoldSection.vue";
import StatusTag from "../components/StatusTag.vue";
import { AUDIT_LABEL, auditScopes, supportsAudits } from "../audits.ts";
import { type Label, clockTime } from "../model.ts";
import { supportsOnboarding } from "../onboarding.ts";
import { readiness } from "../presentation.ts";
import { localName, type Place, useWorkspace } from "../workspaceStore.ts";
import { provideRepositoryDraft } from "../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";
import RepositoryArchitecture from "./repository/RepositoryArchitecture.vue";
import RepositoryAutomation from "./repository/RepositoryAutomation.vue";
import RepositoryCapabilities from "./repository/RepositoryCapabilities.vue";
import RepositoryEnvironment from "./repository/RepositoryEnvironment.vue";
import RepositoryGovernance from "./repository/RepositoryGovernance.vue";
import RepositoryReadiness from "./repository/RepositoryReadiness.vue";
import RepositoryRules from "./repository/RepositoryRules.vue";
import RepositoryVerification from "./repository/RepositoryVerification.vue";
import WorkspaceHome from "./repository/WorkspaceHome.vue";

const store = useDispatcher();
const bridge = useBridge();
const workspace = useWorkspace();
const TABS = [
  { value: "overview", label: "Overview", icon: "i-lucide-layout-dashboard" },
  { value: "architecture", label: "Architecture", icon: "i-lucide-network" },
  { value: "readiness", label: "Readiness", icon: "i-lucide-list-checks" },
  { value: "environment", label: "Environment", icon: "i-lucide-key-round" },
  { value: "capabilities", label: "Capabilities", icon: "i-lucide-shield-check" },
  { value: "governance", label: "Governance", icon: "i-lucide-scale" },
  { value: "automation", label: "Automation", icon: "i-lucide-workflow" },
] as const;
type Tab = (typeof TABS)[number]["value"];
/** Routes of 0.1.5 keep working: Permissions is now Capabilities (its values: Environment). */
const LEGACY: Record<string, Tab> = { permissions: "capabilities" };
const key = ref<string | null>(store.route.repositoryKey ?? null);
/** `governance:validation`: a tab, and what to look at in it. */
const [askedTab, askedFocus] = (store.route.query ?? "").split(":") as [string, string | undefined];
const asked = askedTab ? (LEGACY[askedTab] ?? askedTab) : (workspace.tabs[key.value ?? ""] ?? workspace.localTabs[store.route.handle ?? ""] ?? null);
const tab = ref<Tab>(TABS.some((t) => t.value === asked) ? (asked as Tab) : "overview");
const focus = ref<string | undefined>(askedFocus);
/** Where this page's facts are kept, for as long as it is open: a folder that is routed from here keeps them. */
const place: Place = { key: key.value, handle: key.value ? null : (store.route.handle ?? null) };
const known = computed(() => workspace.of(place));
const repo = provideRepositoryDraft(key);
const cached = key.value ? (store.repositories[key.value] ?? null) : null;
const handle = ref<RepositoryHandle | null>(cached?.handle ?? known.value.handle ?? workspace.localBy(place.handle));
const onboarding = ref<Onboarding | null>(cached?.onboarding ?? known.value.onboarding);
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
    Object.assign(known.value, { onboarding: doctor.onboarding, handle: handle.value });
    if (entry) Object.assign(entry, { handle: handle.value, onboarding: doctor.onboarding, problem: null, readAt: readAt.value });
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be read.";
  }
}
onMounted(async () => {
  repo.reload();
  if (key.value) {
    void repo.readPolicy();
    void repo.readCapabilities();
    void repo.readCredentials();
  }
  try {
    if (key.value) handle.value = await bridge.repositoryOpen(key.value);
    else {
      // A local folder: the native side names it again, with its branch and head as they are now.
      await workspace.loadLocal(true);
      handle.value = workspace.localBy(place.handle) ?? handle.value;
      if (!handle.value) problem.value = "This folder is not open any more. Choose it again under Repositories.";
    }
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be opened.";
  }
  if (!handle.value) return;
  known.value.handle = handle.value;
  // Its own files first: they are read in a moment, and the page is of use with them alone.
  await workspace.look(place, handle.value.handle, supportsAudits(store.boot?.engine?.versions));
  await describe();
  await repo.readCommitted(handle.value.handle);
});
watch(tab, (now) => workspace.visited({ key: key.value, handle: place.handle }, now), { immediate: true });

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
async function openTab(next: string, at?: string) {
  if (!TABS.some((t) => t.value === next)) return;
  focus.value = at;
  tab.value = next as Tab;
  await nextTick();
  document.getElementById(`tab-${next}`)?.focus();
}
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const routed = computed(() => (repo.identity.value.ok ? repo.identity.value.repository : null));
const baseline = computed(() => onboarding.value?.trustedBaseline?.status ?? null);

const health = computed(() => ({
  name: "health" as const,
  ...(key.value ? { repositoryKey: key.value } : { handle: place.handle ?? "" }),
}));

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

/** After a write of the repository's own files: what they say now. */
async function refreshSetup() {
  await describe();
  if (handle.value) await workspace.look(place, handle.value.handle, false);
}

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
</script>

<template>
  <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-arrow-left" class="back" @click="store.go({ name: 'repositories' })">Repositories</UButton>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">{{ routed ?? (handle ? localName(handle) : null) ?? "Repository" }}</h1>
      <p v-if="handle || onboarding" class="lead">
        <template v-if="handle">{{ handle.branch ?? "no branch" }} · <code>{{ handle.head?.slice(0, 7) ?? "no commit" }}</code></template><template v-if="onboarding"> · {{ onboarding.repository.languages.join(", ") || "No language detected" }}<template v-if="inferred"> · base {{ onboarding.repository.defaultBranch }} (inferred, not confirmed by the remote)</template></template><template v-if="readAt"> · read {{ clockTime(new Date(readAt).toISOString()) }}</template>
      </p>
    </div>
    <div class="bar">
      <StatusTag v-if="key || onboarding" :label="stateLabel" />
      <!-- Issue #216: the audit starts from where the person is; the scope is preselected, never widened. -->
      <UButton v-if="tab !== 'overview' && (key || handle)" color="neutral" variant="outline" icon="i-lucide-stethoscope" @click="store.go({ ...health, query: auditScopes(tab) })">{{ AUDIT_LABEL[tab] ?? "Audit repository" }}</UButton>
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
    <WorkspaceHome :place="place" :handle="handle" @open="openTab" />
    <section class="pref-section" aria-labelledby="readiness-heading">
      <h2 id="readiness-heading" class="pref-heading">Setup</h2>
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
            <UButton v-if="supportsOnboarding(store.boot?.engine?.versions)" size="sm" color="neutral" variant="outline" @click="store.go({ name: 'onboarding', ...(key ? { repositoryKey: key } : { handle: place.handle ?? '' }) })">Setup steps</UButton>
            <UButton v-else-if="ready.action.tab !== 'overview'" size="sm" color="neutral" variant="outline" @click="openTab(ready.action.tab)">{{ ready.action.label }}</UButton>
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
  <div v-else-if="tab === 'architecture'" id="panel-architecture" role="tabpanel" aria-labelledby="tab-architecture">
    <RepositoryArchitecture v-if="handle" :place="place" :handle="handle" @open="openTab" />
  </div>
  <div v-else-if="tab === 'readiness'" id="panel-readiness" role="tabpanel" aria-labelledby="tab-readiness">
    <RepositoryReadiness v-if="key" @open="openTab" />
    <EmptyState v-else title="Only for agent jobs" body="Whether a job's checks can run here is asked for a routed repository. Its declared checks are under Governance. A local folder needs none of this." icon="i-lucide-workflow">
      <UButton color="neutral" variant="outline" @click="openTab('automation')">Route it to the dispatcher</UButton>
    </EmptyState>
  </div>
  <div v-else-if="tab === 'environment'" id="panel-environment" role="tabpanel" aria-labelledby="tab-environment">
    <RepositoryEnvironment v-if="repo.entry.value" />
    <EmptyState v-else title="Only for agent jobs" body="Values are given to the jobs of a routed repository. A local folder needs none of this." icon="i-lucide-workflow">
      <UButton color="neutral" variant="outline" @click="openTab('automation')">Route it to the dispatcher</UButton>
    </EmptyState>
  </div>
  <div v-else-if="tab === 'capabilities'" id="panel-capabilities" role="tabpanel" aria-labelledby="tab-capabilities">
    <RepositoryCapabilities v-if="repo.entry.value" @open="openTab" />
    <EmptyState v-else title="Only for agent jobs" body="What an agent may do is set for the jobs of a routed repository. A local folder needs none of this." icon="i-lucide-workflow">
      <UButton color="neutral" variant="outline" @click="openTab('automation')">Route it to the dispatcher</UButton>
    </EmptyState>
  </div>
  <div v-else-if="tab === 'governance'" id="panel-governance" role="tabpanel" aria-labelledby="tab-governance">
    <RepositoryRules :place="place" :handle="handle" :focus="focus" />
    <RepositoryGovernance :handle="handle" :onboarding="onboarding" :focus="focus" @refresh="refreshSetup" />
    <!-- Issue #232: optional and experimental, so closed, and no tab of its own. -->
    <FoldSection id="verification-title" title="Verification" note="Experimental: a model checker's report, opened from a file" :open="focus === 'verification'" data-testid="model-checking">
      <RepositoryVerification :place="place" :handle="handle" />
    </FoldSection>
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
