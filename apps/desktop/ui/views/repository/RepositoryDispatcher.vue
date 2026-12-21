<script setup lang="ts">
/** This computer's route for dispatching one repository; its permissions have their own tab. */
import { computed, ref } from "vue";
import StatusTag from "../../components/StatusTag.vue";
import { addRepository, removeRepository } from "../../draft.ts";
import { byKey } from "../../identity.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DoctorResult, RepositoryHandle } from "../../types.ts";

const props = defineProps<{ handle: RepositoryHandle | null }>();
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
  // The route's configuration key, which the engine looks up (issue #206): never owner/name.
  const routed = byKey(store.config?.config, key.value);
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor", routed.ok ? { repositoryKey: routed.key } : {}));
}
</script>

<template>
  <section class="pref-section" aria-labelledby="route-heading">
    <h2 id="route-heading" class="pref-heading">Dispatch on this computer</h2>
    <div v-if="!entry" class="pref-group">
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">Not routed</span>
          <span class="pref-description">{{ handle && !handle.repository ? "The folder needs a GitHub remote named origin." : "Add a route so the dispatcher may take this repository's authorized work from this folder." }}</span>
        </div>
        <div class="pref-control">
          <UButton size="sm" :disabled="store.busy !== null || !handle?.repository" icon="i-lucide-link" @click="addRoute">Add route</UButton>
        </div>
      </div>
    </div>
    <div v-else class="pref-group">
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">{{ entry.repository }}</span>
          <span class="pref-description">Route key <code>{{ key }}</code> · GitHub id {{ entry.repositoryId }} · your local dispatch configuration, not the repository</span>
        </div>
        <div class="pref-control"><StatusTag :label="{ text: 'Routed', tone: 'ok' }" /></div>
      </div>
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">Doctor</span>
          <span class="pref-description">{{ doctor ? `${doctor.checks.filter((c) => c.status === "pass").length} of ${doctor.checks.length} checks pass` : "Checks agents, isolation and values for this route. Reads only." }}</span>
        </div>
        <div class="pref-control">
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-stethoscope" :disabled="store.busy !== null" @click="runDoctor">Run doctor</UButton>
        </div>
      </div>
      <div v-for="check in doctor?.checks ?? []" :key="check.id" class="pref-row doctor-row">
        <div class="pref-text">
          <span class="pref-label">{{ check.id }}</span>
          <span class="pref-description">{{ check.detail }}</span>
        </div>
        <div class="pref-control">
          <StatusTag :label="check.status === 'pass' ? { text: 'Pass', tone: 'ok' } : check.status === 'warn' ? { text: 'Warning', tone: 'warn' } : { text: 'Fails', tone: 'error' }" />
        </div>
      </div>
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">Remove route</span>
          <span class="pref-description">The dispatcher stops taking work from this repository. Its jobs and files stay.</span>
        </div>
        <div class="pref-control">
          <UButton size="sm" color="error" variant="outline" icon="i-lucide-trash-2" :disabled="store.busy !== null" @click="removeRoute">Remove</UButton>
        </div>
      </div>
    </div>
  </section>
</template>
