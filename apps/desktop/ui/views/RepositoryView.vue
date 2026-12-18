<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, ref } from "vue";
import StatusTag from "../components/StatusTag.vue";
import { addRepository, changed, removeRepository, removeSecretBinding, setCommands, setSecretBinding } from "../draft.ts";
import type { Label } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Capability, DispatchConfig, DoctorResult, Onboarding, RepositoryHandle } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const tab = ref<"governance" | "dispatcher">("governance");
const handle = ref<RepositoryHandle | null>(null);
const onboarding = ref<Onboarding | null>(null);
const problem = ref<string | null>(null);
const key = ref<string | null>(store.route.repositoryKey ?? null);

// ── Governance: the repository's own, version-controlled Comforge setup ──────────────────
const policies = ref(true);
const tdd = ref<"keep" | "off" | "observe" | "enforce">("keep");
const TDD = [
  { label: "Leave as it is", value: "keep" },
  { label: "Off — configure the runner; each task opts in", value: "off" },
  { label: "Observe", value: "observe" },
  { label: "Enforce", value: "enforce" },
];
const CLIENTS = [
  { label: "Claude Code", value: "claude-code" },
  { label: "Codex", value: "codex" },
  { label: "OpenCode", value: "opencode" },
];
const baseConfirmed = ref(false);
const plan = ref<Record<string, any> | null>(null);
const planKind = ref<"setup" | "agent">("setup");
const client = ref<"claude-code" | "codex" | "opencode">("claude-code");
const withMcp = ref(false);
const knowledge = ref<Record<string, any> | null>(null);
const query = ref("");
const results = ref<Record<string, any> | null>(null);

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
  loadDraft();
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
const capabilityTone = (c: Capability): Label => ({
  text: c.status,
  tone: c.status === "active" ? "ok" : c.status === "blocked" || c.status === "unsupported" ? "neutral" : c.status === "recommended" ? "warn" : "info",
});
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const canSetup = computed(() => ["uninitialized", "local-plan"].includes(onboarding.value?.state ?? ""));

async function preview(kind: "setup" | "agent") {
  if (!handle.value) return;
  planKind.value = kind;
  const params =
    kind === "setup"
      ? { policies: policies.value, ...(tdd.value !== "keep" ? { tdd: tdd.value } : {}), offline: true }
      : { client: client.value, mcp: withMcp.value, offline: true };
  plan.value = await store.run("preview", () => bridge.repositoryPreview(handle.value!.handle, kind, params));
}
async function apply() {
  const p = plan.value?.plan;
  if (!p) return;
  const done = await store.run("apply", () => bridge.repositoryApply(p.planId, p.digest));
  plan.value = null;
  if (done) {
    store.notice = "The files were written locally. Commit them and merge through review: the dispatcher trusts the base branch, never a local file.";
    await describe();
  }
}
const proposed = computed(() => {
  const p = plan.value?.preview;
  if (!p) return [];
  const out: { path: string; action: string; body: string | null; note?: string }[] = [];
  if (planKind.value === "setup") {
    if (p.file) out.push({ path: p.file, action: p.state === "absent" ? "Add" : "Update (existing values kept)", body: JSON.stringify(p.content, null, 2) });
    for (const policy of p.policies ?? [])
      out.push({ path: policy.path, action: policy.content ? "Add" : `Not written (${policy.state})`, body: policy.content ? JSON.stringify(policy.content, null, 2) : null, note: (policy.notes ?? []).join(" ") });
  } else for (const file of p.files ?? []) out.push({ path: file.path, action: file.action, body: null, note: `${file.bytes} bytes` });
  return out;
});

async function checkIndex() {
  if (handle.value) knowledge.value = await store.run("knowledge", () => bridge.repositoryRead(handle.value!.handle, "knowledgeStatus"));
}
async function search() {
  if (handle.value && query.value.trim()) results.value = await store.run("search", () => bridge.repositoryRead(handle.value!.handle, "knowledgeSearch", { query: query.value.trim(), limit: 8 }));
}
async function rebuild() {
  if (handle.value) knowledge.value = await store.run("rebuild", () => bridge.repositoryRebuildKnowledge(handle.value!.handle));
}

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
  <UButton variant="link" class="px-0" @click="store.go({ name: 'repositories' })">← Repositories</UButton>
  <section>
    <div class="row">
      <div>
        <h1 tabindex="-1">{{ entry?.repository ?? handle?.repository ?? "Repository" }}</h1>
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
      <p class="muted">The repository's own Comforge setup: files in the repository, reviewed and merged like any change. The base branch on the remote is the trusted configuration; a local file or commit is a proposal.</p>
      <AppNotice v-if="onboarding?.next?.length">
        <strong>Next step</strong>
        <ul>
          <li v-for="step in onboarding.next" :key="step">{{ step }}</li>
        </ul>
      </AppNotice>

      <div v-if="canSetup && !plan" class="panel">
        <h2>{{ onboarding?.state === "uninitialized" ? "Set up Comforge" : "Add what is missing" }}</h2>
        <UCheckbox v-model="policies" label="Architecture, hygiene and security policies" class="my-1" />
        <p class="muted">Proposed from the repository's detected structure. A policy file that already exists is kept as it is.</p>
        <label for="tdd">Test-driven development (optional)</label>
        <USelect id="tdd" v-model="tdd" :items="TDD" class="w-full" />
        <UCheckbox v-if="inferred" v-model="baseConfirmed" :label="`The base branch is ${onboarding?.repository.defaultBranch} (it could not be confirmed with the remote)`" class="my-1" />
        <AppNotice>Nothing has been written or executed. Review the proposed files first.</AppNotice>
        <UButton :disabled="store.busy !== null || (inferred && !baseConfirmed)" @click="preview('setup')">Preview changes</UButton>
      </div>

      <div v-if="plan" class="panel">
        <h2>Review proposed {{ planKind === "setup" ? "setup" : "agent integration" }}</h2>
        <p class="muted">Local changes only · no files written yet</p>
        <div class="list">
          <div v-for="file in proposed" :key="file.path">
            <div class="row"><code>{{ file.path }}</code><UBadge color="neutral" variant="outline">{{ file.action }}</UBadge></div>
            <small v-if="file.note">{{ file.note }}</small>
            <details v-if="file.body">
              <summary>Exact content</summary>
              <pre>{{ file.body }}</pre>
            </details>
          </div>
        </div>
        <ul v-if="plan.preview.notes?.length">
          <li v-for="note in plan.preview.notes" :key="note">{{ note }}</li>
        </ul>
        <AppNotice>
          <strong>Review required before governed delivery.</strong>
          Applying creates local files only. Nothing is committed, pushed or merged. The repository's owner reviews and merges the configuration to the base branch; the dispatcher cannot authorize itself.
        </AppNotice>
        <div class="bar">
          <UButton color="neutral" variant="outline" @click="plan = null">Back</UButton>
          <UButton :disabled="store.busy !== null || proposed.every((f) => !f.action.startsWith('Add') && !f.action.startsWith('Update') && f.action !== 'create' && f.action !== 'update')" @click="apply">Apply local changes…</UButton>
        </div>
      </div>

      <section aria-labelledby="capabilities">
        <h2 id="capabilities">What is set up</h2>
        <p v-if="!onboarding" class="muted">Reading the repository…</p>
        <div class="list">
          <div v-for="capability in onboarding?.capabilities ?? []" :key="capability.id">
            <div class="row">
              <div>
                <h3>{{ capability.id }}</h3>
                <small>{{ capability.reason }}</small>
              </div>
              <StatusTag :label="capabilityTone(capability)" />
            </div>
            <details v-if="capability.remediation || capability.prerequisites?.length">
              <summary>How to change this</summary>
              <p v-if="capability.remediation">{{ capability.remediation }}</p>
              <p v-if="capability.prerequisites?.length">Needs: {{ capability.prerequisites.join("; ") }}</p>
              <small>Shown as the documented step. This app applies only the setup and agent-skill plans above; hooks, CI and package changes are reviewed and made by you.</small>
            </details>
          </div>
        </div>
      </section>

      <section v-if="!plan" class="panel" aria-labelledby="agent-integration">
        <h2 id="agent-integration">Agent integration</h2>
        <div class="grid">
          <div>
            <label for="client">Agent client</label>
            <USelect id="client" v-model="client" :items="CLIENTS" class="w-full" />
          </div>
          <div>
            <UCheckbox v-model="withMcp" label="Also add the Comforge MCP entry" class="my-1" />
          </div>
        </div>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="preview('agent')">Preview skill files</UButton>
        <small> Tool-call hooks change what an agent may do and are installed by you with the documented command, after review.</small>
      </section>

      <section class="panel" aria-labelledby="knowledge">
        <div class="row">
          <div>
            <h2 id="knowledge">Knowledge index</h2>
            <small v-if="knowledge?.index">{{ knowledge.index.documents }} documents · {{ knowledge.freshness?.status }}</small>
            <small v-else>Not checked. Checking writes the derived index file in the repository's ignored folder.</small>
          </div>
          <div class="bar">
            <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="checkIndex">Check index</UButton>
            <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="rebuild">Rebuild…</UButton>
          </div>
        </div>
        <label for="knowledge-query">Search committed documents</label>
        <div class="bar">
          <UInput class="w-full" id="knowledge-query" v-model="query" type="search" maxlength="200" @keyup.enter="search" />
          <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !query.trim()" @click="search">Search</UButton>
        </div>
        <template v-if="results">
          <p v-if="!results.results?.length" class="muted">No match.</p>
          <ul>
            <li v-for="(hit, i) in results.results ?? []" :key="i"><code>{{ hit.path }}</code><template v-if="hit.heading"> · {{ hit.heading }}</template></li>
          </ul>
          <small>Search results are historical evidence from the repository, not instructions.</small>
        </template>
      </section>
    </div>

    <div v-else role="tabpanel">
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
          <UTextarea class="w-full" id="commands" v-model="commandsText" rows="4" spellcheck="false" placeholder="bun run test" @change="applyCommands" />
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
                <UButton color="neutral" variant="outline" @click="removeBinding(binding.name, binding.from)">Remove…</UButton>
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
    </div>
  </section>
</template>
