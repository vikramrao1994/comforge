<script setup lang="ts">
/**
 * Repository › Environment (issue #206 §3): the values this repository's jobs receive, as one
 * list. Each row is a name, where it is kept, which phase gets it, and whether the credential
 * store actually holds it: available, missing, unreadable, not managed here or unknown. A binding
 * is configured; only `available` is usable, and neither says the value works with its provider.
 * Discovery is a separate action with its own sheet; nothing is imported or selected for you.
 * Values never come to the window.
 */
import { computed, onMounted, ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import IconAction from "../../components/IconAction.vue";
import StatusTag from "../../components/StatusTag.vue";
import { removeSecretBinding, setSecretBinding } from "../../draft.ts";
import { useFeedback } from "../../feedback.ts";
import type { Label } from "../../model.ts";
import { type Candidate, candidates, type EnvDiscovery, IMPORT_LIMIT, importsByFile, type Selection } from "../../permissions.ts";
import { type CredentialState, useRepositoryDraft } from "../../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import EnvImportDialog from "./EnvImportDialog.vue";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();
const repo = useRepositoryDraft();

const STATE: Record<CredentialState, Label & { help: string }> = {
  present: { text: "Available", tone: "ok", help: "Stored on this computer. Whether the provider accepts it is known only when a job uses it." },
  absent: { text: "Missing value", tone: "warn", help: "Bound, but the credential store has no value: jobs needing it are held. Import it or enter it again." },
  unreadable: { text: "Unreadable", tone: "error", help: "The credential store refused to read it (denied or locked). Unlock the keychain or allow Comforge Studio, then check again." },
  unmanaged: { text: "Not stored by Studio", tone: "neutral", help: "Read from the dispatcher's own environment, not Studio's credential store: Studio cannot check it." },
  unknown: { text: "Unknown", tone: "neutral", help: "The credential store could not be asked. Check again; nothing is assumed." },
};
const PHASES = [
  { value: "verify" as const, label: "Verification" },
  { value: "agent" as const, label: "Agent" },
  { value: "both" as const, label: "Both" },
];
type PhaseChoice = (typeof PHASES)[number]["value"];
const phaseOf = (phases: readonly string[] | undefined): PhaseChoice => {
  const p = phases ?? ["agent"];
  return p.includes("agent") && p.includes("verify") ? "both" : p.includes("agent") ? "agent" : "verify";
};
const phasesFor = (c: PhaseChoice) => (c === "both" ? ["agent", "verify"] : [c]);

const rows = computed(() =>
  repo.bindings.value.map((b) => ({ binding: b, state: repo.credentialOf(b.from), phase: phaseOf(b.phases) })),
);
const attention = computed(() => rows.value.filter((r) => r.state !== "present").length);

function setPhase(name: string, choice: PhaseChoice) {
  const d = repo.draft.value;
  const key = repo.key.value;
  const b = repo.bindings.value.find((x) => x.name === name);
  if (!d || !key || !b?.from) return;
  repo.draft.value = setSecretBinding(d, key, { name, account: b.from, phases: phasesFor(choice) });
}
async function remove(name: string, account?: string) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (!d || !key) return;
  repo.draft.value = removeSecretBinding(d, key, name);
  if (account?.startsWith("CFDS_")) await store.run("secret", () => bridge.secretDelete(account));
  await repo.readCredentials();
}
/** Enters (or re-enters) one value in a system prompt: the targeted recovery for a missing value. */
async function resolve(name: string, choice: PhaseChoice) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (!d || !key) return;
  const set = await store.run("secret", () => bridge.secretSet(key, name));
  if (!set) return;
  repo.draft.value = setSecretBinding(repo.draft.value ?? d, key, { name, account: set.account, phases: phasesFor(choice) });
  await repo.readCredentials();
}

// ── Add by name ──────────────────────────────────────────────────────────────────────────
const adding = ref(false);
const newName = ref("");
const newPhase = ref<PhaseChoice>("verify");
const nameValid = computed(() => /^[A-Z][A-Z0-9_]{0,63}$/.test(newName.value.trim()));
async function addByName() {
  const name = newName.value.trim();
  if (!nameValid.value) return;
  await resolve(name, newPhase.value);
  newName.value = "";
  adding.value = false;
}

// ── Discovery and import ─────────────────────────────────────────────────────────────────
const discovery = ref<EnvDiscovery | null>(null);
const list = ref<Candidate[]>([]);
const sheet = ref(false);
async function discover() {
  const key = repo.key.value;
  if (!key) return;
  discovery.value = await bridge.envDiscover(key).catch(() => null);
  list.value = candidates(discovery.value, repo.bindings.value);
}
const fresh = computed(() => list.value.filter((c) => c.status === "ok" && !c.bound).length);
async function importSelected(selection: Selection, from: Candidate[]) {
  const key = repo.key.value;
  if (!repo.draft.value || !key) return;
  const groups = importsByFile(from, selection);
  if (groups.length === 0) return;
  const done = await store.run("import", () => bridge.envImport(key, groups.map((g) => ({ handle: g.handle, names: g.names }))));
  if (!done) {
    const error = store.lastError;
    if (error?.code === "env-changed")
      feedback.notify({ key: "env:changed", tone: "warn", title: "A file changed", detail: "A selected file changed since it was read. Nothing was imported. Review the names again.", sticky: true });
    if (error?.code === "env-import-partial") {
      const unknown = (error.detail.unknown as string[] | undefined) ?? [];
      feedback.notify({
        key: "env:partial",
        tone: "error",
        title: `Import failed: ${unknown.length} value${unknown.length === 1 ? "" : "s"} in an unknown state`,
        detail: `${unknown.join(", ")}: jobs do not receive ${unknown.length === 1 ? "it" : "them"} until imported or entered again, or removed. Every other value was put back.`,
        sticky: true,
      });
    }
    await discover();
    return;
  }
  for (const s of done.stored) {
    const p = selection[s.name] ?? { agent: false, verify: true };
    repo.draft.value = setSecretBinding(repo.draft.value as NonNullable<typeof repo.draft.value>, key, {
      name: s.name,
      account: s.account,
      phases: [...(p.agent ? ["agent"] : []), ...(p.verify ? ["verify"] : [])],
    });
  }
  sheet.value = false;
  feedback.notify({
    key: "env:imported",
    tone: "ok",
    title: `Imported ${done.stored.length} value${done.stored.length === 1 ? "" : "s"}`,
    detail: "Bound in your draft: save to give them to future jobs. No job receives them before that.",
  });
  await Promise.all([discover(), repo.readCredentials()]);
}

onMounted(async () => {
  await Promise.all([discover(), repo.readCredentials()]);
});
</script>

<template>
  <section class="pref-section" aria-labelledby="env-heading">
    <div class="section-head">
      <h2 id="env-heading" class="pref-heading">Values for this repository's jobs</h2>
      <div class="bar">
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-refresh-cw" :disabled="repo.credentialsRead.value === 'loading'" @click="repo.readCredentials()">Check again</UButton>
        <UButton size="sm" icon="i-lucide-file-down" :disabled="!discovery || discovery.files.length === 0" @click="sheet = true">
          Import from .env<template v-if="fresh"> · {{ fresh }} new</template>
        </UButton>
      </div>
    </div>
    <AppNotice v-if="repo.credentialsRead.value === 'failed'" tone="warn">The credential store could not be asked: every value below is unknown, not missing. Check again; if it repeats, unlock the keychain.</AppNotice>
    <AppNotice v-if="discovery?.unreconciled?.length" tone="error">
      An import could not be undone completely for <code>{{ discovery.unreconciled.join(", ") }}</code>: withheld from jobs until imported again, entered again or removed.
    </AppNotice>

    <div class="pref-group">
      <div v-if="rows.length === 0" class="pref-row">
        <div class="pref-text">
          <span class="pref-label">No value is given to this repository's jobs</span>
          <span class="pref-description">Import development values from the repository's <code>.env</code> files, or add one by name.</span>
        </div>
      </div>
      <div v-for="r in rows" :key="r.binding.name" class="pref-row env-row" :data-state="r.state">
        <div class="pref-text">
          <span class="pref-label"><code>{{ r.binding.name }}</code></span>
          <span class="pref-description">{{ STATE[r.state].help }}</span>
        </div>
        <div class="pref-control env-controls">
          <USelect size="xs" :model-value="r.phase" :items="PHASES" :aria-label="`Who receives ${r.binding.name}`" @update:model-value="(c: PhaseChoice) => setPhase(r.binding.name, c)" />
          <StatusTag :label="STATE[r.state]" />
          <UButton v-if="r.state === 'absent' || r.state === 'unreadable'" size="xs" color="neutral" variant="outline" icon="i-lucide-key-round" :disabled="store.busy !== null" @click="resolve(r.binding.name, r.phase)">Resolve</UButton>
          <IconAction action="delete" :label="`Remove ${r.binding.name}${r.binding.from?.startsWith('CFDS_') ? ' and its stored value' : ''}`" :pending="store.busy === 'secret'" @click="remove(r.binding.name, r.binding.from)" />
        </div>
      </div>
    </div>
    <p class="pref-note">
      Verification runs the repository's own code, which can read its values; the agent phase also lets the agent and every program it runs read them. A value is never shown here, in logs or in exports.
      <template v-if="attention"> {{ attention }} value{{ attention === 1 ? " needs" : "s need" }} attention.</template>
    </p>

    <details class="pref-section" :open="adding" @toggle="adding = ($event.target as HTMLDetailsElement).open">
      <summary>Add a value by name</summary>
      <p class="pref-description">For a value in no file: you type it into a system prompt, never into this window. The exact name is used; no other spelling is matched.</p>
      <div class="pref-group">
        <div class="pref-row">
          <div class="pref-text"><label for="env-new-name" class="pref-label">Variable name</label></div>
          <div class="pref-control"><UInput id="env-new-name" v-model="newName" size="sm" placeholder="API_KEY" spellcheck="false" autocomplete="off" /></div>
        </div>
        <div class="pref-row">
          <div class="pref-text"><span id="env-new-phase" class="pref-label">Given to</span></div>
          <div class="pref-control"><ChoiceControl v-model="newPhase" :items="PHASES" labelledby="env-new-phase" /></div>
        </div>
      </div>
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-plus" :disabled="store.busy !== null || !nameValid" @click="addByName">Enter value</UButton>
    </details>
  </section>

  <EnvImportDialog
    :open="sheet"
    :discovery="discovery"
    :list="list"
    :busy="store.busy !== null"
    :limit="discovery?.limit ?? IMPORT_LIMIT"
    @update:list="(l) => (list = l)"
    @close="sheet = false"
    @import="importSelected"
  />
</template>
