<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, ref } from "vue";
import StatusTag from "../components/StatusTag.vue";
import type { Label } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";
import RepositoryDispatcher from "./repository/RepositoryDispatcher.vue";
import RepositoryGovernance from "./repository/RepositoryGovernance.vue";

const store = useDispatcher();
const bridge = useBridge();
const tab = ref<"governance" | "dispatcher">("governance");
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
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const routed = computed(() => (key.value ? (store.config?.config?.repositories[key.value]?.repository ?? null) : null));
</script>

<template>
  <UButton variant="link" class="px-0" @click="store.go({ name: 'repositories' })">← Repositories</UButton>
  <section>
    <div class="row">
      <div>
        <h1 tabindex="-1">{{ routed ?? handle?.repository ?? "Repository" }}</h1>
        <p v-if="onboarding">
          {{ onboarding.repository.languages.join(", ") || "No language detected" }} ·
          {{ onboarding.repository.defaultBranch ?? "base branch unknown" }}<template v-if="inferred"> (inferred, not confirmed by the remote)</template>
        </p>
      </div>
      <StatusTag :label="stateLabel" />
    </div>
    <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>

    <div class="tabs" role="tablist" aria-label="Repository settings">
      <UButton color="neutral" variant="ghost" role="tab" :aria-selected="tab === 'governance'" @click="tab = 'governance'">Governance</UButton>
      <UButton color="neutral" variant="ghost" role="tab" :aria-selected="tab === 'dispatcher'" @click="tab = 'dispatcher'">Dispatcher</UButton>
    </div>

    <div v-if="tab === 'governance'" role="tabpanel">
      <RepositoryGovernance :handle="handle" :onboarding="onboarding" @refresh="describe" />
    </div>
    <div v-else role="tabpanel">
      <RepositoryDispatcher v-model:repository-key="key" :handle="handle" />
    </div>
  </section>
</template>
