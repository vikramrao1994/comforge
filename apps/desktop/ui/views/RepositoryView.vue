<script setup lang="ts">
/**
 * One repository (issue #201): Overview (readiness, trusted base against local draft, the one
 * next step, the dispatcher's route for it), Permissions, Governance and Automation (this
 * computer's dispatch route). A known description is shown at once from the store and read again
 * in the background; local paths, the head and detection notes are under Advanced.
 */
import { computed, nextTick, onMounted, ref } from "vue";
import AppNotice from "../components/AppNotice.vue";
import StatusTag from "../components/StatusTag.vue";
import { clockTime } from "../model.ts";
import { readiness } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";
import RepositoryDispatcher from "./repository/RepositoryDispatcher.vue";
import RepositoryGovernance from "./repository/RepositoryGovernance.vue";
import RepositoryPermissions from "./repository/RepositoryPermissions.vue";

const store = useDispatcher();
const bridge = useBridge();
const TABS = [
  { value: "overview", label: "Overview" },
  { value: "permissions", label: "Permissions" },
  { value: "governance", label: "Governance" },
  { value: "automation", label: "Automation" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const tab = ref<Tab>(TABS.some((t) => t.value === store.route.query) ? (store.route.query as Tab) : "overview");
const key = ref<string | null>(store.route.repositoryKey ?? null);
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
const routed = computed(() => (key.value ? (store.config?.config?.repositories[key.value]?.repository ?? null) : null));
const baseline = computed(() => onboarding.value?.trustedBaseline?.status ?? null);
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
    <StatusTag :label="stateLabel" />
  </div>
  <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>

  <!-- Tabs with the keyboard of the ARIA pattern: one tab stop, arrows, Home and End. -->
  <div class="tabs" role="tablist" aria-label="Repository" @keydown="onTabKey">
    <UButton
      v-for="t in TABS"
      :id="`tab-${t.value}`"
      :key="t.value"
      color="neutral"
      variant="ghost"
      role="tab"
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
      <h2 id="readiness-heading" class="pref-heading">Readiness</h2>
      <div class="pref-group">
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">{{ ready.detail }}</span>
            <span class="pref-description">
              Trusted baseline: {{ problem ? "unknown (the repository could not be read)" : !onboarding ? "not read yet" : (baseline ?? (onboarding.state === "ready-governed" ? "verified" : "not verified")) }}<template v-if="readAt"> · read {{ clockTime(new Date(readAt).toISOString()) }}</template>
            </span>
          </div>
          <div class="pref-control">
            <StatusTag :label="ready.label" />
            <UButton v-if="ready.action.tab !== 'overview'" size="sm" :color="ready.action.primary ? 'primary' : 'neutral'" :variant="ready.action.primary ? 'solid' : 'outline'" @click="openTab(ready.action.tab)">{{ ready.action.label }}</UButton>
          </div>
        </div>
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Dispatch on this computer</span>
            <span class="pref-description">{{ key ? "Routed: while a dispatcher listens, it takes authorized work from this repository (its state is in the top bar)." : "Not routed: no dispatcher takes work from it." }}</span>
          </div>
          <div class="pref-control">
            <UButton size="sm" color="neutral" variant="outline" :icon="key ? 'i-lucide-workflow' : 'i-lucide-link'" @click="openTab('automation')">{{ key ? "Automation" : "Route it" }}</UButton>
          </div>
        </div>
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
  <div v-else-if="tab === 'governance'" id="panel-governance" role="tabpanel" aria-labelledby="tab-governance">
    <RepositoryGovernance :handle="handle" :onboarding="onboarding" @refresh="describe" />
  </div>
  <div v-else-if="tab === 'permissions'" id="panel-permissions" role="tabpanel" aria-labelledby="tab-permissions">
    <RepositoryPermissions v-model:repository-key="key" :handle="handle" />
  </div>
  <div v-else id="panel-automation" role="tabpanel" aria-labelledby="tab-automation">
    <RepositoryDispatcher v-model:repository-key="key" :handle="handle" @open-permissions="openTab('permissions')" />
  </div>
  </Transition>
</template>
