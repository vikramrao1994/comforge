<script setup lang="ts">
/** This computer's settings for dispatching one repository: its route, commands and secrets. */
import IconAction from "../../components/IconAction.vue";
import { computed, onMounted, ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import { addRepository, changed, removeRepository, removeSecretBinding, setCommands, setSecretBinding } from "../../draft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DispatchConfig, DoctorResult, RepositoryHandle } from "../../types.ts";

const props = defineProps<{ handle: RepositoryHandle | null }>();
const key = defineModel<string | null>("repositoryKey", { required: true });
const store = useDispatcher();
const bridge = useBridge();
const handle = computed(() => props.handle);
onMounted(() => loadDraft());

// ── Dispatcher: this computer's route, permissions and secret bindings ───────────────────
const draft = ref<DispatchConfig | null>(null);
const commandsText = ref("");
const secretName = ref("");
const phaseAgent = ref(false);
const phaseVerify = ref(true);
const stored = ref<Record<string, boolean>>({});
const doctor = ref<DoctorResult | null>(null);
const entry = computed(() => (key.value && draft.value ? (draft.value.repositories[key.value] ?? null) : null));
const bindings = computed(() => entry.value?.agentPolicy?.secrets?.pass ?? []);
const dirty = computed(() => changed(draft.value, store.config?.config));

function loadDraft() {
  draft.value = store.config?.config ? (JSON.parse(JSON.stringify(store.config.config)) as DispatchConfig) : null;
  commandsText.value = (entry.value?.agentPolicy?.commands ?? []).join("\n");
  void refreshStored();
}
async function refreshStored() {
  const accounts = bindings.value.map((b) => b.from).filter((a): a is string => Boolean(a));
  stored.value = accounts.length ? await bridge.secretStatus(accounts).catch(() => ({})) : {};
}
function applyCommands() {
  if (draft.value && key.value) draft.value = setCommands(draft.value, key.value, commandsText.value);
}
async function addBinding() {
  if (!draft.value || !key.value) return;
  const phases = [...(phaseAgent.value ? ["agent"] : []), ...(phaseVerify.value ? ["verify"] : [])];
  if (phases.length === 0) return;
  // The value is typed into a system prompt and goes straight to the credential store.
  const set = await store.run("secret", () => bridge.secretSet(key.value!, secretName.value.trim()));
  if (!set) return;
  draft.value = setSecretBinding(draft.value, key.value, { name: secretName.value.trim(), account: set.account, phases });
  secretName.value = "";
  await refreshStored();
}
async function removeBinding(name: string, account?: string) {
  if (!draft.value || !key.value) return;
  draft.value = removeSecretBinding(draft.value, key.value, name);
  if (account) await store.run("secret", () => bridge.secretDelete(account));
  await refreshStored();
}
async function save() {
  applyCommands();
  const saved = await store.run("save", () => bridge.configSave(draft.value as unknown as Record<string, unknown>, store.config?.revision ?? null));
  if (saved) {
    store.notice = saved.restartRequired ? "Saved. The running dispatcher uses it after its next start." : "Saved.";
    loadDraft();
  }
}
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
  loadDraft();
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
    <UButton :disabled="store.busy !== null || !handle?.repository" @click="addRoute">Add route…</UButton>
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
      <h2>Execution policy</h2>
      <label for="commands">Allowed commands (one per line; empty inherits the agent client's own defaults)</label>
      <UTextarea class="w-full" id="commands" v-model="commandsText" :rows="4" spellcheck="false" placeholder="bun run test" @change="applyCommands" />
      <small>Plain words only: the engine refuses shell syntax. A listed command switches this repository's policy to enforced.</small>

      <div class="row">
        <h2>Secret access</h2>
      </div>
      <p v-if="bindings.length === 0" class="muted">No secret is given to this repository's jobs.</p>
      <div class="list">
        <div v-for="binding in bindings" :key="binding.name" class="row">
          <div>
            <strong>{{ binding.name }}</strong><br />
            <small>System credential store · {{ (binding.phases ?? []).join(" and ") || "all phases" }} only</small>
          </div>
          <div class="bar">
            <StatusTag :label="binding.from && stored[binding.from] ? { text: 'Stored', tone: 'ok' } : { text: 'No value stored', tone: 'warn' }" />
            <IconAction action="delete" :label="`Remove the binding ${binding.name}…`" :pending="store.busy === 'secret'" @click="removeBinding(binding.name, binding.from)" />
          </div>
        </div>
      </div>
      <div class="grid">
        <div>
          <label for="secret-name">Secret name</label>
          <UInput class="w-full" id="secret-name" v-model="secretName" placeholder="API_KEY" spellcheck="false" autocomplete="off" />
        </div>
        <div>
          <span class="label">Given to</span>
          <UCheckbox v-model="phaseVerify" label="Verification" class="my-1" />
          <UCheckbox v-model="phaseAgent" label="The agent" class="my-1" />
        </div>
      </div>
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !/^[A-Z][A-Z0-9_]*$/.test(secretName.trim()) || (!phaseAgent && !phaseVerify)" @click="addBinding">Add binding…</UButton>
      <AppNotice>
        Allowed commands may access the network. A bound secret is readable by the code in its approved phase; only grant what this repository needs. Each job's authorization must name the secrets it may use.
      </AppNotice>
      <div class="bar">
        <UButton :disabled="store.busy !== null || !dirty" @click="save">Validate and save…</UButton>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="runDoctor">Run doctor</UButton>
        <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="removeRoute">Remove route…</UButton>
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
