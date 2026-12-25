<script setup lang="ts">
/**
 * The repository's own Comforge setup: files in the repository, previewed by the engine and
 * written only as a reviewed plan. Nothing here commits, pushes or merges.
 */
import UpdateFailure from "../../components/UpdateFailure.vue";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import FoldSection from "../../components/FoldSection.vue";
import StatusTag from "../../components/StatusTag.vue";
import type { Label } from "../../model.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { Capability, Onboarding, RepositoryHandle } from "../../types.ts";
import PolicyEditor from "./PolicyEditor.vue";

const props = defineProps<{ handle: RepositoryHandle | null; onboarding: Onboarding | null; focus?: string }>();
const emit = defineEmits<{ refresh: [] }>();
const store = useDispatcher();
const bridge = useBridge();
const handle = computed(() => props.handle);
const onboarding = computed(() => props.onboarding);
const inferred = computed(() => onboarding.value?.repository.branchStatus === "inferred");
const canSetup = computed(() => ["uninitialized", "local-plan"].includes(onboarding.value?.state ?? ""));
const active = computed(() => (onboarding.value?.capabilities ?? []).filter((c) => c.status === "active").length);
const blocked = computed(() => (onboarding.value?.capabilities ?? []).filter((c) => c.status === "blocked").length);
const setUp = computed<Label | null>(() => {
  if (!onboarding.value) return null;
  const all = `${active.value} of ${onboarding.value.capabilities?.length ?? 0} active`;
  return blocked.value ? { text: `${all} · ${blocked.value} blocked`, tone: "warn" } : { text: all, tone: active.value ? "info" : "neutral" };
});
const describe = async () => emit("refresh");
/** Asked for the setup itself: it is below the rules, so it is brought into view. */
async function show() {
  if (props.focus !== "setup") return;
  await nextTick();
  const at = document.getElementById("setup-title") ?? document.getElementById("capabilities");
  at?.scrollIntoView({ block: "start" });
  at?.focus({ preventScroll: true });
}
onMounted(show);
watch([() => props.focus, () => props.onboarding?.state], show);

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
/** A policy being edited or reviewed has the screen's solid button. */
const editing = ref(false);
const baseConfirmed = ref(false);
const plan = ref<Record<string, any> | null>(null);
const planKind = ref<"setup" | "agent" | "packages">("setup");
const client = ref<"claude-code" | "codex" | "opencode">("claude-code");
const withMcp = ref(false);
const withHooks = ref(false);
const hookMode = ref<"observe" | "enforce">("observe");
const pins = ref("");
const PINS = /^(@comforge\/[a-z][a-z0-9-]*@\d+\.\d+\.\d+\s*)+$/;
const knowledge = ref<Record<string, any> | null>(null);

const capabilityTone = (c: Capability): Label => ({
  text: c.status,
  tone: c.status === "active" ? "ok" : c.status === "blocked" || c.status === "unsupported" ? "neutral" : c.status === "recommended" ? "warn" : "info",
});
const START = { setup: "setup-title", agent: "agent-integration", packages: "packages" } as const;
const focusOn = async (id: string) => {
  await nextTick();
  document.getElementById(id)?.focus();
};
/** Back to the part it was asked from, as it was left. */
function back() {
  plan.value = null;
  void focusOn(START[planKind.value]);
}
async function preview(kind: "setup" | "agent" | "packages") {
  if (!handle.value) return;
  planKind.value = kind;
  const params =
    kind === "setup"
      ? { policies: policies.value, ...(tdd.value !== "keep" ? { tdd: tdd.value } : {}), offline: true }
      : kind === "agent"
        ? { client: client.value, mcp: withMcp.value, ...(withHooks.value ? { hooks: true, hookMode: hookMode.value } : {}), offline: true }
        : { packages: pins.value.trim().split(/\s+/) };
  plan.value = await store.run("preview", () => bridge.repositoryPreview(handle.value!.handle, kind, params));
  if (plan.value) await focusOn("plan-title");
}
const updateFailure = ref<Record<string, unknown> | null>(null);
async function apply() {
  const p = plan.value?.plan;
  if (!p) return;
  const kind = planKind.value;
  updateFailure.value = null;
  const done = await store.run("apply", () => bridge.repositoryApply(p.planId, p.digest));
  plan.value = null;
  // Issue #206 R2: a refused package update says where and why, and what the rollback did.
  if (!done && kind === "packages" && store.lastError?.code === "validation-failed" && store.lastError.detail?.phase)
    updateFailure.value = store.lastError.detail;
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
  } else if (planKind.value === "packages")
    out.push({ path: "package.json, the lockfile, comforge.consumer.lock.json", action: "Update", body: JSON.stringify(p, null, 2), note: "each version is read back from the registry and its public release before anything is installed" });
  else for (const file of p.files ?? []) out.push({ path: file.path, action: file.action, body: null, note: `${file.bytes} bytes` });
  return out;
});

async function checkIndex() {
  if (handle.value) knowledge.value = await store.run("knowledge", () => bridge.repositoryRead(handle.value!.handle, "knowledgeStatus"));
}
async function rebuild() {
  if (handle.value) knowledge.value = await store.run("rebuild", () => bridge.repositoryRebuildKnowledge(handle.value!.handle));
}
</script>

<template>
  <h2 class="group-block">Setup</h2>
  <p class="muted">Files in the repository, reviewed and merged like any change. The base branch on the remote is the trusted configuration; a local file or commit is a proposal.</p>
  <AppNotice v-if="onboarding?.next?.length">
    <strong>Next step</strong>
    <ul>
      <li v-for="step in onboarding.next" :key="step">{{ step }}</li>
    </ul>
  </AppNotice>

  <div v-if="canSetup && !plan" class="panel">
    <h2 id="setup-title" tabindex="-1">{{ onboarding?.state === "uninitialized" ? "Set up Comforge" : "Add what is missing" }}</h2>
    <UCheckbox v-model="policies" label="Architecture, hygiene and security policies" class="my-1" />
    <p class="muted">Proposed from the repository's detected structure. A policy file that already exists is kept as it is.</p>
    <label for="tdd">Test-driven development (optional)</label>
    <USelect id="tdd" v-model="tdd" :items="TDD" class="w-full" />
    <UCheckbox v-if="inferred" v-model="baseConfirmed" :label="`The base branch is ${onboarding?.repository.defaultBranch} (it could not be confirmed with the remote)`" class="my-1" />
    <AppNotice>Nothing has been written or executed. Review the proposed files first.</AppNotice>
    <UButton :disabled="store.busy !== null || (inferred && !baseConfirmed)" :color="editing ? 'neutral' : 'primary'" :variant="editing ? 'outline' : 'solid'" @click="preview('setup')" icon="i-lucide-eye">Preview changes</UButton>
  </div>

  <div v-if="plan" class="panel">
    <h2 id="plan-title" tabindex="-1">Review proposed {{ planKind === "setup" ? "setup" : planKind === "agent" ? "agent integration" : "package update" }}</h2>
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
      <UButton color="neutral" variant="outline" @click="back">Back</UButton>
      <UButton :disabled="store.busy !== null || proposed.every((f) => !f.action.startsWith('Add') && !f.action.startsWith('Update') && f.action !== 'create' && f.action !== 'update')" @click="apply">Apply local changes</UButton>
    </div>
  </div>

  <FoldSection id="capabilities" title="What is set up" note="Each capability, why it stands there and how to change it" :state="setUp" :open="focus === 'setup' && !canSetup">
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
          <small>Setup, agent skills and hooks, policy edits and package updates are previewed and applied on this page; CI setup and the onboarding pull request are guided steps.</small>
        </details>
      </div>
    </div>
  </FoldSection>

  <FoldSection v-show="!plan" id="agent-integration" title="Agent integration" note="Skills, the MCP entry and the tool-call hook, previewed first">
    <div class="grid">
      <div>
        <label for="client">Agent client</label>
        <USelect id="client" v-model="client" :items="CLIENTS" class="w-full" />
      </div>
      <div>
        <UCheckbox v-model="withMcp" label="Also add the Comforge MCP entry" class="my-1" />
        <UCheckbox v-model="withHooks" label="Also install the tool-call hook" class="my-1" />
      </div>
    </div>
    <template v-if="withHooks">
      <label for="hook-mode">Hook mode</label>
      <USelect
        id="hook-mode"
        v-model="hookMode"
        :items="[
          { label: 'Observe: decisions are logged, nothing is denied', value: 'observe' },
          { label: 'Enforce: direct pushes, GitHub writes and publication are denied', value: 'enforce' },
        ]"
        class="w-full"
      />
      <small>The hook runs the repository's own pinned Comforge CLI. Another hook or plugin is never touched, and an existing Comforge entry is never replaced from here.</small>
    </template>
    <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="preview('agent')">Preview agent files</UButton>
  </FoldSection>

  <FoldSection v-if="handle" v-show="!plan" id="policy-editor" :state="editing ? { text: 'Not saved', tone: 'warn' } : null" title="Policies and configuration" note="Edit a file here: judged and previewed first, then written locally">
    <PolicyEditor :handle="handle.handle" @editing="editing = $event" />
  </FoldSection>

  <UpdateFailure v-if="updateFailure && !plan" :detail="updateFailure" />
  <FoldSection v-show="!plan" id="packages" title="Comforge packages" note="Move the repository's exact pins together" :open="updateFailure !== null">
    <p class="muted">
      Move this repository's exact Comforge pins together. Each version is read back from the registry and its public release first; the update installs, verifies and restores the
      previous pins on any failure. It needs the repository's consumer policy (<code>comforge.consumer.json</code>).
    </p>
    <label for="pins">Exact versions, for example <code>@comforge/cli@0.26.0 @comforge/mcp@0.21.1</code></label>
    <UInput id="pins" v-model="pins" class="w-full" spellcheck="false" />
    <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !PINS.test(pins.trim())" @click="preview('packages')">Preview update</UButton>
  </FoldSection>

  <FoldSection v-show="!plan" id="ci-and-pr" title="CI and the onboarding pull request" note="Steps you take yourself">
    <p class="muted">Comforge has no command that writes a CI workflow or opens an onboarding pull request, so this application does neither. The supported steps:</p>
    <ol>
      <li>
        Add a CI job that runs the validation commands of <code>comforge.config.json</code> and, where the policies exist, <code>comforge hygiene validate</code>,
        <code>comforge architecture validate</code> and <code>comforge security check</code> on every pull request.
      </li>
      <li>Commit the files written here on a new branch and open a <strong>draft</strong> pull request yourself.</li>
      <li>The repository's owner reviews and merges it. Until then the state above stays "Committed locally · not on the base branch yet".</li>
    </ol>
  </FoldSection>

  <FoldSection id="knowledge" title="Knowledge index" :state="knowledge?.freshness?.status ? { text: String(knowledge.freshness.status), tone: knowledge.freshness.status === 'current' ? 'ok' : 'warn' } : null" note="Whether the searchable index matches the documents">
    <div class="row">
      <div>
        <small v-if="knowledge?.index">{{ knowledge.index.documents }} documents · {{ knowledge.freshness?.status }}</small>
        <small v-else>Not checked. Checking writes the derived index file in the repository's ignored folder.</small>
      </div>
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="checkIndex">Check index</UButton>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="rebuild" icon="i-lucide-refresh-cw">Rebuild</UButton>
      </div>
    </div>
    <p>Search this repository's decisions, reports and guides, with citations, in <UButton size="xs" color="neutral" variant="link" @click="store.go({ name: 'knowledge' })">Knowledge</UButton>.</p>
  </FoldSection>
</template>
