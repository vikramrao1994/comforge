<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, nextTick, onMounted, ref } from "vue";
import StatusTag from "../components/StatusTag.vue";
import type { Label } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";
import RepositoryDispatcher from "./repository/RepositoryDispatcher.vue";
import RepositoryGovernance from "./repository/RepositoryGovernance.vue";
import RepositoryPermissions from "./repository/RepositoryPermissions.vue";

const store = useDispatcher();
const bridge = useBridge();
const tab = ref<"governance" | "permissions" | "dispatcher">(store.route.query === "permissions" ? "permissions" : "governance");
const handle = ref<RepositoryHandle | null>(null);
const onboarding = ref<Onboarding | null>(null);
const problem = ref<string | null>(null);
const key = ref<string | null>(store.route.repositoryKey ?? null);

async function describe() {
  if (!handle.value) return;
  try {
    const doctor = await bridge.repositoryRead<{ onboarding: Onboarding }>(handle.value.handle, "repositoryDoctor", { offline: true });
    onboarding.value = doctor.onboarding;
    problem.value = null;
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
    }
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be opened.";
  }
  await describe();
});

const stateLabel = computed<Label>(() => {
  switch (onboarding.value?.state) {
    case "ready-governed":
      return { text: "Trusted baseline verified · ready", tone: "ok" };
    case "ready-read-only":
      return { text: "On the base branch · a blocker remains", tone: "warn" };
    case "awaiting-owner-authorization":
      return { text: "Awaiting the owner's authorization", tone: "warn" };
    case "awaiting-trusted-baseline":
      return { text: "Committed locally · not on the base branch yet", tone: "warn" };
    case "local-plan":
      return { text: "Local draft · not committed", tone: "warn" };
    case "uninitialized":
      return { text: "Setup needed", tone: "warn" };
    default:
      return { text: onboarding.value?.state ?? "Checking…", tone: "neutral" };
  }
});
const TABS = [
  { value: "governance", label: "Governance" },
  { value: "permissions", label: "Permissions" },
  { value: "dispatcher", label: "Dispatcher" },
] as const;
async function onTabKey(event: KeyboardEvent) {
  const at = TABS.findIndex((t) => t.value === tab.value);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  tab.value = TABS[(to + TABS.length) % TABS.length]?.value ?? tab.value;
  await nextTick();
  document.getElementById(`tab-${tab.value}`)?.focus();
}
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const routed = computed(() => (key.value ? (store.config?.config?.repositories[key.value]?.repository ?? null) : null));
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
  <div class="tabs" role="tablist" aria-label="Repository settings" @keydown="onTabKey">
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

  <div v-if="tab === 'governance'" id="panel-governance" role="tabpanel" aria-labelledby="tab-governance">
    <RepositoryGovernance :handle="handle" :onboarding="onboarding" @refresh="describe" />
  </div>
  <div v-else-if="tab === 'permissions'" id="panel-permissions" role="tabpanel" aria-labelledby="tab-permissions">
    <RepositoryPermissions v-model:repository-key="key" :handle="handle" />
  </div>
  <div v-else id="panel-dispatcher" role="tabpanel" aria-labelledby="tab-dispatcher">
    <RepositoryDispatcher v-model:repository-key="key" :handle="handle" @open-permissions="tab = 'permissions'" />
  </div>
</template>
