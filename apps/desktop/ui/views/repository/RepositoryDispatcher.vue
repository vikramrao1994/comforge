<script setup lang="ts">
/** This computer's route for dispatching one repository; its permissions have their own tab. */
import { computed, ref } from "vue";
import StatusTag from "../../components/StatusTag.vue";
import { addRepository, removeRepository } from "../../draft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DoctorResult, RepositoryHandle } from "../../types.ts";

const props = defineProps<{ handle: RepositoryHandle | null }>();
const emit = defineEmits<{ "open-permissions": [] }>();
const key = defineModel<string | null>("repositoryKey", { required: true });
const store = useDispatcher();
const bridge = useBridge();
const handle = computed(() => props.handle);

// ── Dispatcher: this computer's route ─────────────────────────────────────────────────────
const doctor = ref<DoctorResult | null>(null);
const entry = computed(() => (key.value && store.config?.config ? (store.config.config.repositories[key.value] ?? null) : null));

async function addRoute() {
  if (!handle.value) return;
  await store.run("add", async () => {
    const identity = await bridge.repositoryIdentity(handle.value!.handle);
    const current = await store.loadConfig();
    const next = addRepository(current.config, { repository: identity.repository, repositoryId: identity.repositoryId, checkout: handle.value!.path });
    if (!next.ok) {
      store.lastError = { code: "duplicate", message: next.reason, detail: {} };
      return;
    }
    await bridge.configSave(next.draft as unknown as Record<string, unknown>, current.revision);
    key.value = next.key;
  });
}
async function removeRoute() {
  if (!store.config?.config || !key.value) return;
  const next = removeRepository(store.config.config, key.value);
  const saved = await store.run("remove", () => bridge.configSave(next as unknown as Record<string, unknown>, store.config?.revision ?? null));
  if (saved) store.go({ name: "repositories" });
}
async function runDoctor() {
  const name = entry.value?.repository;
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor", name ? { repository: name } : {}));
}
</script>

<template>
  <p class="muted">This computer's settings for dispatching this repository. They live in your local dispatch configuration, not in the repository.</p>
  <div v-if="!entry" class="panel">
    <h2>Not routed yet</h2>
    <p>Add a route so the dispatcher may work on this repository from this folder.</p>
    <UButton :disabled="store.busy !== null || !handle?.repository" @click="addRoute" icon="i-lucide-link">Add route</UButton>
    <small v-if="handle && !handle.repository"> The folder needs a GitHub remote named origin.</small>
  </div>
  <template v-else>
    <div class="panel row">
      <div>
        <h3>{{ entry.repository }}</h3>
        <small><code>{{ entry.checkout }}</code> · repository id {{ entry.repositoryId }}</small>
      </div>
      <StatusTag :label="{ text: 'Routed', tone: 'ok' }" />
    </div>
    <div class="panel">
      <h2>Permissions</h2>
      <p>Commands, research tools, development values, test-first mode and limits for this repository's jobs are under Permissions.</p>
      <div class="bar">
        <UButton color="neutral" variant="outline" @click="emit('open-permissions')">Open permissions</UButton>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="runDoctor" icon="i-lucide-stethoscope">Run doctor</UButton>
        <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="removeRoute" icon="i-lucide-trash-2">Remove route</UButton>
      </div>
    </div>
    <ul v-if="doctor">
      <li v-for="check in doctor.checks" :key="check.id"><code>{{ check.status }}</code> {{ check.id }} — {{ check.detail }}</li>
    </ul>
    <details>
      <summary>Workspace and routing details</summary>
      <dl class="facts">
        <dt>Route key</dt>
        <dd><code>{{ key }}</code></dd>
        <dt>Configuration revision</dt>
        <dd><code>{{ store.config?.revision }}</code></dd>
        <dt>Configuration file</dt>
        <dd><code>{{ store.config?.file }}</code></dd>
      </dl>
    </details>
  </template>
</template>
