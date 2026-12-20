<script setup lang="ts">
/**
 * Optional outbound connections: event targets (`events.webhooks`) that receive signed facts about
 * jobs, and, per target, questions sealed to the host's key. Local dispatch never needs one.
 * Every change is a configuration save the engine validates and the native side confirms, naming
 * what it sends where; a signing secret goes from a native prompt to the OS credential store.
 */
import IconAction from "../../components/IconAction.vue";
import { computed, ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import { addWebhook, removeWebhook, setDetailSealing, setWebhookSecret } from "../../draft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DispatchConfig, Webhook } from "../../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const webhooks = computed<Webhook[]>(() => store.config?.config?.events?.webhooks ?? []);
const routed = computed(() => Object.values(store.config?.config?.repositories ?? {}).map((r) => r.repository));
const stored = ref<Record<string, boolean>>({});
const delivery = ref<Record<string, any> | null>(null);
const problem = ref<string | null>(null);

const form = ref({ id: "", url: "", repositories: [] as string[], lifecycle: false });
const sealing = ref<Record<string, { recipientKeyId: string; recipientPublicKeyPem: string; signingKeyFile: string }>>({});

async function refreshStored() {
  const accounts = webhooks.value.map((w) => w.secretEnv).filter((a): a is string => Boolean(a?.startsWith("CFDS_")));
  stored.value = accounts.length ? await bridge.secretStatus(accounts).catch(() => ({})) : {};
}
void refreshStored();

/** One confirmed, validated save of a new draft; the engine says whether it is valid. */
async function save(next: DispatchConfig, done: string) {
  const saved = await store.run("save", () => bridge.configSave(next as unknown as Record<string, unknown>, store.config?.revision ?? null));
  if (saved) {
    await store.loadConfig();
    await refreshStored();
    store.notice = saved.restartRequired ? `${done} The running dispatcher uses it after its next start.` : done;
  }
  return Boolean(saved);
}
async function add() {
  if (!store.config?.config) return;
  const r = addWebhook(store.config.config, form.value);
  if (!r.ok) {
    problem.value = r.reason;
    return;
  }
  problem.value = null;
  if (await save(r.draft, `Target ${form.value.id} added. Store its signing secret next: nothing is sent unsigned.`))
    form.value = { id: "", url: "", repositories: [], lifecycle: false };
}
async function remove(id: string) {
  if (store.config?.config) await save(removeWebhook(store.config.config, id), `Target ${id} removed.`);
}
async function storeSecret(id: string) {
  const set = await store.run("secret", () => bridge.webhookSecretSet(id));
  if (set && store.config?.config) await save(setWebhookSecret(store.config.config, id, set.account), `The signing secret of ${id} is stored.`);
}
function editSealing(hook: Webhook) {
  const id = hook.id ?? "";
  sealing.value[id] = {
    recipientKeyId: hook.interventionDetail?.recipientKeyId ?? "",
    recipientPublicKeyPem: hook.interventionDetail?.recipientPublicKeyPem ?? "",
    signingKeyFile: hook.interventionDetail?.signingKeyFile ?? "",
  };
}
async function saveSealing(id: string, on: boolean) {
  if (!store.config?.config) return;
  const r = setDetailSealing(store.config.config, id, on ? (sealing.value[id] ?? null) : null);
  if (!r.ok) {
    problem.value = r.reason;
    return;
  }
  problem.value = null;
  if (await save(r.draft, on ? `Questions are sealed to ${id}'s key.` : `Questions are no longer sent to ${id}.`)) delete sealing.value[id];
}
async function checkDelivery() {
  delivery.value = await store.run("delivery", () => bridge.read("deliveryStatus"));
}
const targetOf = (id?: string) => (delivery.value?.targets ?? []).find((t: { id?: string }) => t.id === id) ?? null;
</script>

<template>
  <div class="panel" aria-labelledby="remote-connections">
    <h2 id="remote-connections">Remote connections</h2>
    <p class="muted">
      Optional. An event target receives signed facts about the jobs of the repositories you choose (identifiers and states, never a prompt or output). Nothing a target answers is read as a
      command: a remote approval takes effect only when this dispatcher receives and verifies its signed grant.
    </p>
    <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>
    <p v-if="webhooks.length === 0">No event target. Local dispatch works on its own.</p>

    <div class="list">
      <div v-for="hook in webhooks" :key="hook.id">
        <div class="row">
          <div>
            <strong>{{ hook.id }}</strong> <code>{{ hook.url }}</code><br />
            <small>{{ (hook.repositories ?? []).join(", ") || "no repository" }}<template v-if="hook.lifecycle"> · with lifecycle events</template><template v-if="hook.interventionDetail"> · questions sealed to {{ hook.interventionDetail.recipientKeyId }}<template v-if="hook.interventionDetail.signingKeyFile">, signed</template></template></small>
          </div>
          <div class="bar">
            <StatusTag :label="hook.secretEnv && stored[hook.secretEnv] ? { text: 'Signing secret stored', tone: 'ok' } : hook.secretEnv ? { text: 'Secret named elsewhere', tone: 'neutral' } : { text: 'No signing secret', tone: 'warn' }" />
            <UButton color="neutral" variant="outline" :disabled="store.busy !== null" icon="i-lucide-key-round" @click="storeSecret(hook.id ?? '')">{{ hook.secretEnv && stored[hook.secretEnv] ? "Replace secret" : "Store signing secret" }}</UButton>
            <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="editSealing(hook)">Sealed questions</UButton>
            <IconAction action="delete" :label="`Remove the event target ${hook.id}`" :pending="store.busy === 'save'" :disabled="store.busy !== null && store.busy !== 'save'" @click="remove(hook.id ?? '')" />
          </div>
        </div>
        <template v-if="targetOf(hook.id)">
          <small>
            Delivery: {{ targetOf(hook.id).status ?? "pending" }}<template v-if="targetOf(hook.id).delivered !== undefined"> · {{ targetOf(hook.id).delivered }} delivered</template><template v-if="targetOf(hook.id).failures"> · {{ targetOf(hook.id).failures }} failed attempts</template><template v-if="targetOf(hook.id).nextAttempt"> · next try {{ targetOf(hook.id).nextAttempt }}</template>
          </small>
          <AppNotice v-if="targetOf(hook.id).lastRejected || targetOf(hook.id).status === 'error'" tone="warn">
            The target refused or could not be reached<template v-if="targetOf(hook.id).lastRejected?.status"> (HTTP {{ targetOf(hook.id).lastRejected.status }})</template>. Check its URL and that it verifies the same signing secret; delivery resumes at the same event, with backoff, by itself.
          </AppNotice>
        </template>
        <div v-if="sealing[hook.id ?? '']" class="panel">
          <h3>Questions sealed to {{ hook.id }}</h3>
          <p class="muted">A pending question's text goes to this target alone, sealed to the host's X25519 key. Only the host can open it.</p>
          <label :for="`key-id-${hook.id}`">Recipient key id</label>
          <UInput :id="`key-id-${hook.id}`" v-model="sealing[hook.id ?? '']!.recipientKeyId" class="w-full" spellcheck="false" />
          <label :for="`key-pem-${hook.id}`">The host's public key (PEM)</label>
          <UTextarea :id="`key-pem-${hook.id}`" v-model="sealing[hook.id ?? '']!.recipientPublicKeyPem" class="w-full font-mono" :rows="4" spellcheck="false" />
          <label :for="`signing-${hook.id}`">Dispatcher signing key file (optional, an absolute path)</label>
          <UInput :id="`signing-${hook.id}`" v-model="sealing[hook.id ?? '']!.signingKeyFile" class="w-full" spellcheck="false" placeholder="an absolute path to an Ed25519 key file" />
          <small>Set a signing key only after the host pins its public key and requires it (the guide's host-first order). It must be an Ed25519 key of its own, mode 600, outside every checkout; the engine refuses anything else and sends nothing.</small>
          <div class="bar">
            <UButton :disabled="store.busy !== null" @click="saveSealing(hook.id ?? '', true)" icon="i-lucide-save">Validate and save</UButton>
            <UButton v-if="hook.interventionDetail" color="error" variant="outline" :disabled="store.busy !== null" @click="saveSealing(hook.id ?? '', false)" icon="i-lucide-ban">Stop sending questions</UButton>
            <UButton color="neutral" variant="outline" @click="delete sealing[hook.id ?? '']">Close</UButton>
          </div>
        </div>
      </div>
    </div>

    <details>
      <summary>Add an event target</summary>
      <div class="grid">
        <div>
          <label for="target-id">Target id</label>
          <UInput id="target-id" v-model="form.id" class="w-full" spellcheck="false" placeholder="host" />
        </div>
        <div>
          <label for="target-url">URL (HTTPS)</label>
          <UInput id="target-url" v-model="form.url" class="w-full" spellcheck="false" placeholder="https://host.example/comforge/events" />
        </div>
      </div>
      <span class="label">Repositories whose events it receives</span>
      <UCheckbox
        v-for="name in routed"
        :key="name"
        :label="name"
        :model-value="form.repositories.includes(name)"
        class="my-1"
        @update:model-value="(on: boolean | 'indeterminate') => (form.repositories = on === true ? [...form.repositories, name] : form.repositories.filter((r) => r !== name))"
      />
      <p v-if="routed.length === 0" class="muted">Route a repository first.</p>
      <UCheckbox v-model="form.lifecycle" label="Also send lifecycle events (verification, delivery and their refusals)" class="my-1" />
      <UButton :disabled="store.busy !== null || !form.id || !form.url" @click="add" icon="i-lucide-plus">Validate and add</UButton>
    </details>

    <div class="bar">
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !store.configured" @click="checkDelivery">Check delivery status</UButton>
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || webhooks.length === 0" @click="store.control('deliverEvents', {})" icon="i-lucide-send">Deliver pending events now</UButton>
    </div>
    <small>Delivery is retried by the running dispatcher on its own; "Deliver pending events now" sends what is pending once, and shows the targets' answers in the status.</small>
  </div>
</template>
