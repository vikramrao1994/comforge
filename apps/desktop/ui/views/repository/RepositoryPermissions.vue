<script setup lang="ts">
/**
 * Repository › Permissions (issue #198): defaults for this repository's future authorized jobs.
 * One draft of the local dispatch configuration and one review and save, through the native
 * confirmation that names what widens. Saving authorizes no job; a job's own authorization binds
 * what was in force when it was approved. Values never come to the window: `.env` discovery
 * shows names, an import moves values natively into the credential store.
 */
import { computed, onMounted, ref, watch } from "vue";
import { identity } from "../../agents.ts";
import AgentAvatar from "../../../../website/app/components/AgentAvatar.vue";
import AppNotice from "../../components/AppNotice.vue";
import IconAction from "../../components/IconAction.vue";
import StateBanner from "../../components/StateBanner.vue";
import StatusTag from "../../components/StatusTag.vue";
import { changed, removeSecretBinding, setCommands, setSecretBinding } from "../../draft.ts";
import { useFeedback } from "../../feedback.ts";
import type { Label } from "../../model.ts";
import {
  acknowledgedOf,
  applyProfile,
  atLeast,
  type Candidate,
  candidates,
  changesFor,
  chooseSource,
  chosen,
  type EnvDiscovery,
  eligible,
  IMPORT_LIMIT,
  importsByFile,
  LIMITS,
  type LimitField,
  limitOf,
  NEEDS,
  type Part,
  PROFILES,
  type ProfileId,
  researchOf,
  STATUS_TEXT,
  type Selection,
  selectEligible,
  setAcknowledged,
  setFollowUp,
  setLimit,
  setPolicyMode,
  setRepositoryTdd,
  setResearch,
  type TddDefault,
  tddOfEntry,
} from "../../permissions.ts";
import { tddOf } from "../../policyDraft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DispatchConfig, RepositoryHandle, FollowUpSetting } from "../../types.ts";

const props = defineProps<{ handle: RepositoryHandle | null }>();
const key = defineModel<string | null>("repositoryKey", { required: true });
const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();

const saved = computed(() => store.config?.config ?? null);
const draft = ref<DispatchConfig | null>(null);
const entry = computed(() => (key.value && draft.value ? (draft.value.repositories[key.value] ?? null) : null));
const savedEntry = computed(() => (key.value && saved.value ? (saved.value.repositories[key.value] ?? null) : null));
const dirty = computed(() => changed(draft.value, saved.value));
const changes = computed(() => (key.value ? changesFor(saved.value, draft.value, key.value) : []));
const widenCount = computed(() => changes.value.filter((c) => c.widens).length);
function showReview() {
  const heading = document.getElementById("perm-review");
  if (!heading) return;
  heading.setAttribute("tabindex", "-1");
  heading.scrollIntoView({ block: "start" });
  heading.focus({ preventScroll: true });
}
const widened = computed(() => changes.value.some((c) => c.widens));
const lastSave = ref<{ restartRequired: boolean } | null>(null);

// Feature gates: a setting the bundled engine would refuse (or ignore) is shown, never offered.
const versions = computed(() => store.boot?.engine?.versions ?? null);
const dispatchReady = computed(() => atLeast(versions.value?.dispatch, NEEDS.dispatch));
const agents = computed(() => draft.value?.agents?.allowed ?? ["claude-code"]);

function reload() {
  draft.value = saved.value ? (JSON.parse(JSON.stringify(saved.value)) as DispatchConfig) : null;
  commandsText.value = (entry.value?.agentPolicy?.commands ?? []).join("\n");
  void refreshStored();
}
onMounted(async () => {
  reload();
  await Promise.all([discover(), readEffective(), readCommitted()]);
});
// The configuration may arrive after this screen mounts; an unsaved draft is never replaced.
watch(saved, async (now, before) => {
  if (draft.value === null || !dirty.value) {
    reload();
    if (!before && now) await Promise.all([discover(), readEffective()]);
  }
});

// ── Status: what is a draft, saved, running and in force ─────────────────────────────────
const statusLabel = computed<Label>(() =>
  dirty.value
    ? { text: "Unsaved changes", tone: "warn" }
    : lastSave.value?.restartRequired
      ? { text: "Saved · used after the dispatcher restarts", tone: "warn" }
      : { text: "Saved", tone: "ok" },
);
const policyMode = computed(() => entry.value?.agentPolicy?.mode ?? "inherit");

// ── Effective policy, as the engine computes it for each agent ────────────────────────────
interface Effective {
  agent: string;
  mode: string;
  commands?: { allowed: string[]; enforcement: string };
  mcp?: { servers: { id: string; mode: string; tools: string[] }[]; enforcement: string };
  research?: { webSearch: boolean; webFetch: boolean; enforcement: string } | null;
  tdd?: string | null;
  secrets?: { names: string[]; verify: string[] };
  refusals?: { capability: string; agent: string }[];
  launchable?: boolean;
  digest?: string;
}
const effective = ref<Effective[]>([]);
async function readEffective() {
  if (!savedEntry.value) return;
  const r = await bridge.read<{ policies?: unknown }>("policy", { repository: savedEntry.value.repository }).catch(() => null);
  effective.value = Array.isArray(r?.policies) ? (r.policies as Effective[]).filter((p) => p && typeof p.agent === "string") : [];
}
const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
const words = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
const enforcementText: Record<string, string> = {
  enforced: "Enforced by the client",
  "acknowledged-unenforced": "Not enforced · you acknowledged it",
  inherited: "The client's own settings",
  unenforceable: "Cannot be enforced · launch refused",
};

// ── Environment: discovered files, selection, import ──────────────────────────────────────
const discovery = ref<EnvDiscovery | null>(null);
const list = ref<Candidate[]>([]);
const selection = ref<Selection>({});
const bindings = computed(() => entry.value?.agentPolicy?.secrets?.pass ?? []);
const stored = ref<Record<string, boolean>>({});
async function refreshStored() {
  const accounts = bindings.value.map((b) => b.from).filter((a): a is string => Boolean(a));
  stored.value = accounts.length ? await bridge.secretStatus(accounts).catch(() => ({})) : {};
}
async function discover() {
  if (!key.value) return;
  discovery.value = await bridge.envDiscover(key.value).catch(() => null);
  list.value = candidates(discovery.value, bindings.value);
  selection.value = {};
}
const fresh = computed(() => list.value.filter((c) => eligible(c) && !c.bound));
const eligibleCount = computed(() => list.value.filter(eligible).length);
function toggle(name: string, phase: "agent" | "verify", on: boolean) {
  const was = selection.value[name] ?? { agent: false, verify: false };
  selection.value = { ...selection.value, [name]: { ...was, [phase]: on } };
}
function selectAll(phase: "agent" | "verify" | "both") {
  selection.value = selectEligible(list.value, selection.value, phase);
}
const selectedCount = computed(() => chosen(selection.value).length);
const limit = computed(() => discovery.value?.limit ?? IMPORT_LIMIT);
const overLimit = computed(() => eligibleCount.value > limit.value);
async function importSelected() {
  if (!draft.value || !key.value || !discovery.value) return;
  const groups = importsByFile(list.value, selection.value);
  if (groups.length === 0) return;
  // One confirmation, one transaction, every selected file.
  const done = await store.run("import", () =>
    bridge.envImport(key.value as string, groups.map((g) => ({ handle: g.handle, names: g.names }))),
  );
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
    const phases = selection.value[s.name] ?? { agent: false, verify: true };
    draft.value = setSecretBinding(draft.value, key.value, {
      name: s.name,
      account: s.account,
      phases: [...(phases.agent ? ["agent"] : []), ...(phases.verify ? ["verify"] : [])],
    });
  }
  feedback.notify({
    key: "env:imported",
    tone: "ok",
    title: `Imported ${done.stored.length} value${done.stored.length === 1 ? "" : "s"} from ${done.files.join(", ")}`,
    detail: "Review the phases, then save the permissions. No job receives them before that.",
  });
  selection.value = {};
  await discover();
  await refreshStored();
}
async function removeBinding(name: string, account?: string) {
  if (!draft.value || !key.value) return;
  draft.value = removeSecretBinding(draft.value, key.value, name);
  if (account) await store.run("secret", () => bridge.secretDelete(account));
  await refreshStored();
}
const secretName = ref("");
const phaseAgent = ref(false);
const phaseVerify = ref(true);
async function addByName() {
  if (!draft.value || !key.value) return;
  const name = secretName.value.trim();
  const phases = [...(phaseAgent.value ? ["agent"] : []), ...(phaseVerify.value ? ["verify"] : [])];
  const set = await store.run("secret", () => bridge.secretSet(key.value as string, name));
  if (!set) return;
  draft.value = setSecretBinding(draft.value, key.value, { name, account: set.account, phases });
  secretName.value = "";
  await refreshStored();
}
function setPhase(name: string, phase: "agent" | "verify", on: boolean) {
  if (!draft.value || !key.value) return;
  const b = bindings.value.find((x) => x.name === name);
  if (!b?.from) return;
  const phases = new Set(b.phases ?? ["agent"]);
  if (on) phases.add(phase);
  else phases.delete(phase);
  if (phases.size === 0) return;
  draft.value = setSecretBinding(draft.value, key.value, { name, account: b.from, phases: [...phases] });
}

// ── Agent capabilities ───────────────────────────────────────────────────────────────────
const commandsText = ref("");
function applyCommands() {
  if (draft.value && key.value) draft.value = setCommands(draft.value, key.value, commandsText.value);
}
const research = computed(() => researchOf(entry.value) ?? { webSearch: false, webFetch: false });
function setTool(field: "webSearch" | "webFetch", on: boolean) {
  if (draft.value && key.value) draft.value = setResearch(draft.value, key.value, { ...research.value, [field]: on });
}
const mcpServers = computed(() => Object.entries((entry.value?.agentPolicy?.mcp as Record<string, { mode?: string; tools?: string[]; pins?: Record<string, string> }> | undefined) ?? {}));
function setMode(enforce: boolean) {
  if (draft.value && key.value) draft.value = setPolicyMode(draft.value, key.value, enforce ? "enforce" : "inherit");
}
function acknowledge(agent: string, part: Part, on: boolean) {
  if (draft.value && key.value) draft.value = setAcknowledged(draft.value, key.value, agent, part, on);
}

// ── Governance ───────────────────────────────────────────────────────────────────────────
const committedTdd = ref<string | null>(null);
async function readCommitted() {
  if (!props.handle) return;
  const file = await bridge.repositoryRead<{ value?: Record<string, unknown> }>(props.handle.handle, "policyRead", { kind: "config" }).catch(() => null);
  committedTdd.value = file?.value ? tddOf(file.value).mode : null;
}
const tddDefault = computed<TddDefault>(() => tddOfEntry(entry.value));
const TDD_ITEMS = [
  { label: "The repository's committed mode", value: "default" },
  { label: "Observe: record test-first evidence", value: "observe" },
  { label: "Enforce: refuse work out of phase", value: "enforce" },
];
function setTddDefault(value: string) {
  if (draft.value && key.value) draft.value = setRepositoryTdd(draft.value, key.value, value === "default" ? null : (value as TddDefault));
}

// ── After delivery (dispatch 0.7.0+, issue #198 second revision) ─────────────────────────
const followUpSetting = computed(() => entry.value?.followUp ?? {});
const CI_ITEMS = [
  { label: "Off: nothing after delivery", value: "off" },
  { label: "Observe: report the delivered head's checks", value: "observe" },
  { label: "Correct: within an approved follow-up budget", value: "correct" },
];
const REVIEW_ITEMS = [
  { label: "Manual: approve each revision yourself", value: "manual" },
  { label: "From an approved follow-up budget", value: "authorized" },
];
function setFollowUpPart(patch: Partial<FollowUpSetting>) {
  if (draft.value && key.value) draft.value = setFollowUp(draft.value, key.value, patch);
}
const requiredText = computed(() => (followUpSetting.value.requiredChecks ?? []).join(", "));
function setRequired(raw: string) {
  const names = raw
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && n.length <= 200)
    .slice(0, 32);
  setFollowUpPart({ requiredChecks: names });
}

// ── Execution limits (the whole dispatcher) ──────────────────────────────────────────────
function setLimitValue(field: LimitField, raw: string | number) {
  if (draft.value) draft.value = setLimit(draft.value, field, Number(raw));
}

// ── Profiles and save ────────────────────────────────────────────────────────────────────
function useProfile(id: ProfileId) {
  if (draft.value && key.value) draft.value = applyProfile(draft.value, key.value, id);
}
async function save() {
  applyCommands();
  const result = await store.run("save", () => bridge.configSave(draft.value as unknown as Record<string, unknown>, store.config?.revision ?? null));
  if (!result) {
    if (store.lastError?.code === "config-stale")
      feedback.notify({ key: "permissions:stale", tone: "warn", title: "The configuration changed elsewhere", detail: "Reload it and review your changes again.", sticky: true });
    return;
  }
  lastSave.value = { restartRequired: Boolean((result as { restartRequired?: boolean }).restartRequired) };
  feedback.notify({
    key: "permissions:saved",
    tone: lastSave.value.restartRequired ? "warn" : "ok",
    title: "Permissions saved",
    detail: lastSave.value.restartRequired
      ? "The running dispatcher uses them after its next start. Jobs approved before keep what they were approved for."
      : "Future jobs use them once approved. Jobs approved before keep what they were approved for.",
  });
  await store.loadConfig();
  reload();
  await readEffective();
}
</script>

<template>
  <div v-if="!entry" class="panel">
    <h2>Not routed yet</h2>
    <p>Permissions belong to a routed repository. Add its route under Dispatcher first.</p>
  </div>
  <template v-else>
    <div class="row">
      <p class="muted">Defaults for this repository's future jobs on this computer. Saving them approves no job.</p>
      <StatusTag :label="statusLabel" />
    </div>

    <section class="panel" aria-labelledby="perm-profiles">
      <h2 id="perm-profiles">Start from a profile</h2>
      <p class="muted">A profile drafts named changes below. Nothing is saved until you review and save.</p>
      <div class="bar">
        <UButton v-for="p in PROFILES" :key="p.id" color="neutral" variant="outline" :disabled="!dispatchReady && p.id !== 'security-review'" :title="p.description" @click="useProfile(p.id)">{{ p.title }}</UButton>
      </div>
      <small v-if="!dispatchReady">Research and test-first profiles need the engine with dispatch {{ NEEDS.dispatch }}; this build bundles {{ versions?.dispatch ?? "an unknown version" }}.</small>
    </section>

    <section class="panel" aria-labelledby="perm-env">
      <div class="row">
        <h2 id="perm-env">Environment</h2>
        <UButton color="neutral" variant="ghost" icon="i-lucide-refresh-cw" :disabled="store.busy !== null" @click="discover">Discover again</UButton>
      </div>
      <p class="muted">Development values from this repository's <code>.env</code> files, stored in the system credential store. Only names are shown here.</p>
      <AppNotice v-if="discovery && discovery.files.length === 0">No <code>.env</code>, <code>.env.local</code> or development file in the repository's folder.</AppNotice>
      <AppNotice v-for="p in discovery?.problems ?? []" :key="p.file ?? p.code" tone="warn">{{ p.message }}</AppNotice>
      <AppNotice v-if="discovery?.unreconciled?.length" tone="error">
        An import could not be undone completely for <code>{{ discovery.unreconciled.join(", ") }}</code>. Jobs do not receive {{ discovery.unreconciled.length === 1 ? "it" : "them" }} until you import {{ discovery.unreconciled.length === 1 ? "it" : "them" }} again, enter {{ discovery.unreconciled.length === 1 ? "it" : "them" }} by name, or remove {{ discovery.unreconciled.length === 1 ? "it" : "them" }}.
      </AppNotice>
      <template v-if="list.length">
        <div class="bar">
          <UButton color="neutral" variant="outline" :disabled="eligibleCount === 0" @click="selectAll('both')">Select all eligible ({{ eligibleCount }})</UButton>
          <UButton color="neutral" variant="ghost" :disabled="eligibleCount === 0" @click="selectAll('verify')">Verification only</UButton>
          <UButton color="neutral" variant="ghost" :disabled="eligibleCount === 0" @click="selectAll('agent')">Agent only</UButton>
          <UButton color="neutral" variant="ghost" :disabled="selectedCount === 0" @click="selection = {}">Clear</UButton>
        </div>
        <p v-if="overLimit" class="muted">One import moves at most {{ limit }} values. Selecting all takes the first {{ limit }}; import them, then select the rest.</p>
        <table class="table">
          <caption class="sr-only">Discovered variables</caption>
          <thead>
            <tr><th scope="col">Variable</th><th scope="col">From</th><th scope="col">Agent</th><th scope="col">Verification</th><th scope="col">Status</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in list" :key="c.name">
              <th scope="row"><code>{{ c.name }}</code></th>
              <td>
                <USelect
                  v-if="c.sources.length > 1 && discovery"
                  :model-value="c.file ?? undefined"
                  :items="c.sources"
                  :aria-label="`Which file ${c.name} is taken from`"
                  size="sm"
                  @update:model-value="(f: string) => (list = chooseSource(list, discovery as EnvDiscovery, c.name, f))"
                />
                <span v-else>{{ c.file ?? "template" }}</span>
              </td>
              <td><UCheckbox :model-value="selection[c.name]?.agent ?? false" :disabled="!eligible(c)" :aria-label="`Give ${c.name} to the agent`" @update:model-value="(v: boolean | 'indeterminate') => toggle(c.name, 'agent', v === true)" /></td>
              <td><UCheckbox :model-value="selection[c.name]?.verify ?? false" :disabled="!eligible(c)" :aria-label="`Give ${c.name} to verification`" @update:model-value="(v: boolean | 'indeterminate') => toggle(c.name, 'verify', v === true)" /></td>
              <td>
                <span>{{ c.bound ? "Bound · " : "" }}{{ STATUS_TEXT[c.status] }}</span>
                <small v-if="c.sources.length > 1"><br />Set in {{ c.sources.length }} files</small>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="fresh.length" class="muted">{{ fresh.length }} eligible name{{ fresh.length === 1 ? " is" : "s are" }} not bound yet. New names are never selected for you.</p>
        <UButton :disabled="store.busy !== null || selectedCount === 0" icon="i-lucide-key-round" @click="importSelected">Import {{ selectedCount || "" }} selected</UButton>
        <AppNotice>
          The agent phase lets the agent and every program it runs read a value; verification runs the repository's code, which can read it too. A value is not hidden from the code you give it to. Import development credentials only, with spending limits where the provider offers them.
        </AppNotice>
      </template>

      <details>
        <summary>Add a value by name</summary>
        <p class="muted">For a value that is in no file: you type it into a system prompt, never into this window.</p>
        <div class="grid">
          <div>
            <label for="secret-name">Variable name</label>
            <UInput id="secret-name" v-model="secretName" class="w-full" placeholder="API_KEY" spellcheck="false" autocomplete="off" />
          </div>
          <div>
            <span class="label">Given to</span>
            <UCheckbox v-model="phaseVerify" label="Verification" class="my-1" />
            <UCheckbox v-model="phaseAgent" label="The agent" class="my-1" />
          </div>
        </div>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !/^[A-Z][A-Z0-9_]*$/.test(secretName.trim()) || (!phaseAgent && !phaseVerify)" @click="addByName" icon="i-lucide-plus">Add value</UButton>
      </details>

      <h3>Bound to this repository</h3>
      <p v-if="bindings.length === 0" class="muted">No value is given to this repository's jobs.</p>
      <div class="list">
        <div v-for="b in bindings" :key="b.name" class="row">
          <div>
            <strong>{{ b.name }}</strong><br />
            <small>System credential store</small>
          </div>
          <div class="bar">
            <UCheckbox :model-value="(b.phases ?? ['agent']).includes('agent')" label="Agent" @update:model-value="(v: boolean | 'indeterminate') => setPhase(b.name, 'agent', v === true)" />
            <UCheckbox :model-value="(b.phases ?? ['agent']).includes('verify')" label="Verification" @update:model-value="(v: boolean | 'indeterminate') => setPhase(b.name, 'verify', v === true)" />
            <StatusTag :label="b.from && stored[b.from] ? { text: 'Stored', tone: 'ok' } : { text: 'No value stored', tone: 'warn' }" />
            <IconAction action="delete" :label="`Remove ${b.name} and its stored value`" :pending="store.busy === 'secret'" @click="removeBinding(b.name, b.from)" />
          </div>
        </div>
      </div>
    </section>

    <section class="panel" aria-labelledby="perm-agent">
      <h2 id="perm-agent">Agent capabilities</h2>
      <UCheckbox :model-value="policyMode === 'enforce'" label="Enforce this repository's policy (otherwise each client's own settings apply)" @update:model-value="(v: boolean | 'indeterminate') => setMode(v === true)" />
      <label for="perm-commands">Allowed commands, one per line</label>
      <UTextarea id="perm-commands" v-model="commandsText" class="w-full" :rows="4" spellcheck="false" placeholder="bun run test" @change="applyCommands" />
      <small>Plain words, matched as a prefix. A command that runs the repository's code runs whatever is in it.</small>

      <h3>Research tools</h3>
      <template v-if="dispatchReady">
        <UCheckbox :model-value="research.webSearch" label="Web search" @update:model-value="(v: boolean | 'indeterminate') => setTool('webSearch', v === true)" />
        <UCheckbox :model-value="research.webFetch" label="Read a web page (URL fetch)" @update:model-value="(v: boolean | 'indeterminate') => setTool('webFetch', v === true)" />
        <small>A tool permission, not a network boundary: an allowed command or MCP server can still reach the network. Claude Code enforces it; other clients need your acknowledgement below.</small>
      </template>
      <StateBanner v-else tone="neutral" headline="Available after the next engine update" :why="`Research tools need dispatch ${NEEDS.dispatch}; this build bundles ${versions?.dispatch ?? 'an unknown version'}.`" />

      <h3>MCP servers</h3>
      <p v-if="mcpServers.length === 0" class="muted">None. The agent gets no MCP server under an enforced policy.</p>
      <ul v-else>
        <li v-for="[id, s] in mcpServers" :key="id"><code>{{ id }}</code> · {{ s.mode === "declared" ? "declared (your word only)" : "proxied" }} · {{ (s.tools ?? []).length }} tools · {{ Object.keys(s.pins ?? {}).length }} schema pins</li>
      </ul>

      <details>
        <summary>Clients that cannot enforce a part</summary>
        <p class="muted">Acknowledging lets that client run here although it does not enforce the part: its own settings decide instead.</p>
        <div v-for="agent in agents.filter((a) => a !== 'claude-code')" :key="agent" class="bar">
          <AgentAvatar :identity="identity(agent)" :size="24" />
          <strong>{{ identity(agent).name }}</strong>
          <UCheckbox v-for="part in (dispatchReady ? ['commands', 'mcp', 'research'] : ['commands', 'mcp']) as Part[]" :key="part" :model-value="acknowledgedOf(entry, agent)[part]" :label="`${part} not enforced`" @update:model-value="(v: boolean | 'indeterminate') => acknowledge(agent, part, v === true)" />
        </div>
        <p v-if="agents.every((a) => a === 'claude-code')" class="muted">Only Claude Code is allowed: it enforces every part.</p>
      </details>
    </section>

    <section class="panel" aria-labelledby="perm-governance">
      <h2 id="perm-governance">Governance</h2>
      <dl class="facts">
        <dt>Committed test-first mode</dt>
        <dd>{{ committedTdd ?? "unknown" }} <small>(the repository's trusted base; edited under Governance)</small></dd>
      </dl>
      <template v-if="dispatchReady">
        <label for="perm-tdd">Test-first for new jobs</label>
        <USelect id="perm-tdd" :model-value="tddDefault ?? 'default'" :items="TDD_ITEMS" class="w-full" @update:model-value="(v: string) => setTddDefault(v)" />
        <small>Can only raise the committed mode, never lower it. A job already approved keeps its mode.</small>
      </template>
      <StateBanner v-else tone="neutral" headline="Test-first for new jobs: after the next engine update" :why="`It needs dispatch ${NEEDS.dispatch}. Until then the committed mode applies.`" />
      <p class="muted">Architecture, hygiene, security and validation rules are the repository's own committed files: change them under Governance, where a change is reviewed against the trusted base.</p>
    </section>

    <section class="panel" aria-labelledby="perm-follow-up">
      <h2 id="perm-follow-up">Follow-up automation</h2>
      <p class="muted">What may happen after a pull request is delivered. These settings allow follow-up rounds here; they authorize nothing. Each round still needs the follow-up budget you approve with a job, and a failed check or a plain comment never grants new work by itself.</p>
      <template v-if="dispatchReady">
        <div class="grid">
          <div>
            <label for="perm-follow-ci">CI after delivery</label>
            <USelect id="perm-follow-ci" :model-value="followUpSetting.ci ?? 'off'" :items="CI_ITEMS" class="w-full" @update:model-value="(v: string) => setFollowUpPart({ ci: v as FollowUpSetting['ci'] })" />
          </div>
          <div>
            <label for="perm-follow-reviews">Trusted review revisions</label>
            <USelect id="perm-follow-reviews" :model-value="followUpSetting.reviews ?? 'manual'" :items="REVIEW_ITEMS" class="w-full" @update:model-value="(v: string) => setFollowUpPart({ reviews: v as FollowUpSetting['reviews'] })" />
          </div>
        </div>
        <template v-if="(followUpSetting.ci ?? 'off') !== 'off'">
          <label for="perm-follow-required">Required checks</label>
          <UInput id="perm-follow-required" class="w-full" :model-value="requiredText" placeholder="test, lint" @change="(e: Event) => setRequired((e.target as HTMLInputElement).value)" />
          <small>Comma-separated check names. Without them, a head is never called ready: skipped checks never count as passing.</small>
        </template>
        <div v-if="(followUpSetting.ci ?? 'off') === 'correct' || followUpSetting.reviews === 'authorized'" class="grid">
          <div>
            <label for="perm-follow-rounds">Rounds offered with an approval</label>
            <UInput id="perm-follow-rounds" type="number" :min="1" :max="5" class="w-full" :model-value="followUpSetting.rounds ?? 2" @change="(e: Event) => setFollowUpPart({ rounds: Math.min(5, Math.max(1, Number((e.target as HTMLInputElement).value) || 2)) })" />
          </div>
          <div>
            <label for="perm-follow-hours">For how many hours</label>
            <UInput id="perm-follow-hours" type="number" :min="1" :max="168" class="w-full" :model-value="followUpSetting.hours ?? 72" @change="(e: Event) => setFollowUpPart({ hours: Math.min(168, Math.max(1, Number((e.target as HTMLInputElement).value) || 72)) })" />
          </div>
        </div>
        <small>A correction never disables a test, changes CI to pass, adds a secret or a permission, force-pushes or merges. Infrastructure failures (cancelled, timed out) are reported, not corrected.</small>
      </template>
      <StateBanner v-else tone="neutral" headline="Available after the next engine update" :why="`Follow-up automation needs dispatch ${NEEDS.dispatch}; this build bundles ${versions?.dispatch ?? 'an unknown version'}.`" />
    </section>

    <section class="panel" aria-labelledby="perm-execution">
      <h2 id="perm-execution">Execution</h2>
      <p class="muted">These limits apply to every repository this dispatcher runs.</p>
      <div class="grid">
        <div v-for="l in LIMITS" :key="l.field">
          <label :for="`limit-${l.field}`">{{ l.label }}</label>
          <UInput :id="`limit-${l.field}`" type="number" :min="l.min" :max="l.max" class="w-full" :model-value="limitOf(draft, l.field)" @change="(e: Event) => setLimitValue(l.field, (e.target as HTMLInputElement).value)" />
        </div>
      </div>
      <small>How long an approval lasts and how many launches it covers are chosen when you approve each job.</small>
    </section>

    <section class="panel" aria-labelledby="perm-effective">
      <h2 id="perm-effective">In force now</h2>
      <p class="muted">What the engine computes from the saved configuration, per agent.</p>
      <p v-if="effective.length === 0" class="muted">Not available: save a configuration first.</p>
      <dl v-for="p in effective" :key="p.agent" class="facts">
        <dt>{{ p.agent }}</dt>
        <dd>{{ p.mode === "enforce" ? "Enforced policy" : "Client settings" }}{{ p.launchable === false ? " · cannot launch here" : "" }}</dd>
        <dt>Commands</dt>
        <dd>{{ count(p.commands?.allowed) }} · {{ enforcementText[p.commands?.enforcement ?? ""] ?? "unknown" }}</dd>
        <dt>MCP servers</dt>
        <dd>{{ count(p.mcp?.servers) }} · {{ enforcementText[p.mcp?.enforcement ?? ""] ?? "unknown" }}</dd>
        <template v-if="p.research">
          <dt>Research tools</dt>
          <dd>{{ [p.research.webSearch && "web search", p.research.webFetch && "URL reading"].filter(Boolean).join(", ") || "none" }} · {{ enforcementText[p.research.enforcement] ?? p.research.enforcement }}</dd>
        </template>
        <template v-if="p.tdd">
          <dt>Test-first</dt>
          <dd>{{ p.tdd }} for new jobs</dd>
        </template>
        <dt>Values</dt>
        <dd>{{ words(p.secrets?.names) || "none" }}</dd>
      </dl>
    </section>

    <section class="panel" aria-labelledby="perm-review">
      <h2 id="perm-review">Review and save</h2>
      <p v-if="!dirty" class="muted">No change to save.</p>
      <ul v-else class="list changes">
        <li v-for="c in changes" :key="c.text" :data-widens="c.widens || undefined">
          <UIcon v-if="c.widens" name="i-lucide-triangle-alert" class="size-4" aria-hidden="true" />
          {{ c.text }}<span v-if="c.widens" class="sr-only"> (widens what may run)</span>
        </li>
      </ul>
      <StateBanner
        v-if="widened"
        tone="warn"
        headline="This widens what a future job may do"
        :why="dispatchReady
          ? 'The native confirmation names each widening. A job approved before the change is held until you approve it again under it.'
          : 'The native confirmation names each widening. With this engine, a job approved before the change runs under the new settings: review open approvals.'"
      />
      <div class="bar">
        <UButton :disabled="store.busy !== null || !dirty" @click="save" icon="i-lucide-save">Review and save</UButton>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !dirty" @click="reload">Discard changes</UButton>
      </div>
    </section>

    <!-- Always in reach while there is something to save; the full list stays in the review above,
         and the native confirmation still names every widening before anything is written. -->
    <div v-if="dirty" class="save-bar" role="region" aria-label="Unsaved permission changes">
      <p>
        <strong>{{ changes.length }} unsaved change{{ changes.length === 1 ? "" : "s" }}</strong>
        <span v-if="widenCount" class="widens"> · {{ widenCount }} widen{{ widenCount === 1 ? "s" : "" }} what may run</span>
      </p>
      <UButton color="neutral" variant="ghost" @click="showReview">See the changes</UButton>
      <UButton :disabled="store.busy !== null" @click="save" icon="i-lucide-save">Save changes</UButton>
    </div>
  </template>
</template>
