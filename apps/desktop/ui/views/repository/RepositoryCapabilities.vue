<script setup lang="ts">
/**
 * Repository › Capabilities (issue #206 §2): what a future job's agent may do here. A profile is a
 * named draft whose changes are listed before it is applied; the current profile is the one that
 * would change nothing, and any other draft is "Custom". Under it, the parts a profile sets, and
 * what the engine computes from the *saved* configuration for each agent, in one of its explicit
 * states: never "Saved" standing in for "in force".
 */
import { computed, onMounted, ref } from "vue";
import { identity } from "../../agents.ts";
import AgentAvatar from "../../../../website/app/components/AgentAvatar.vue";
import AppNotice from "../../components/AppNotice.vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import StateBanner from "../../components/StateBanner.vue";
import StatusTag from "../../components/StatusTag.vue";
import { setCommands } from "../../draft.ts";
import { clockTime, type Label } from "../../model.ts";
import {
  acknowledgedOf,
  applyProfile,
  atLeast,
  changesFor,
  NEEDS,
  type Part,
  PROFILES,
  type ProfileId,
  researchOf,
  setAcknowledged,
  setPolicyMode,
  setResearch,
} from "../../permissions.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useDispatcher } from "../../store.ts";

const store = useDispatcher();
const repo = useRepositoryDraft();
const entry = repo.entry;
const versions = computed(() => store.boot?.engine?.versions ?? null);
const dispatchReady = computed(() => atLeast(versions.value?.dispatch, NEEDS.dispatch));
const agents = computed(() => repo.draft.value?.agents?.allowed ?? ["claude-code"]);

// ── Profiles ─────────────────────────────────────────────────────────────────────────────
const ICONS: Record<ProfileId, string> = {
  standard: "i-lucide-shield-check",
  research: "i-lucide-globe",
  "strict-tdd": "i-lucide-flask-conical",
  "security-review": "i-lucide-scan-search",
};
const outcome = (id: ProfileId) => {
  const d = repo.draft.value;
  const key = repo.key.value;
  return d && key ? changesFor(d, applyProfile(d, key, id), key) : [];
};
const current = computed<ProfileId | "custom">(() => PROFILES.find((p) => outcome(p.id).length === 0)?.id ?? "custom");
const previewing = ref<ProfileId | null>(null);
const preview = computed(() => (previewing.value ? outcome(previewing.value) : []));
function apply(id: ProfileId) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = applyProfile(d, key, id);
  previewing.value = null;
}

// ── Parts ────────────────────────────────────────────────────────────────────────────────
const enforced = computed(() => (entry.value?.agentPolicy?.mode ?? "inherit") === "enforce");
function setEnforced(on: boolean) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setPolicyMode(d, key, on ? "enforce" : "inherit");
}
const commandsText = ref("");
onMounted(() => {
  commandsText.value = (entry.value?.agentPolicy?.commands ?? []).join("\n");
  void repo.readPolicy();
});
function applyCommands() {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setCommands(d, key, commandsText.value);
}
const research = computed(() => researchOf(entry.value) ?? { webSearch: false, webFetch: false });
function setTool(field: "webSearch" | "webFetch", on: boolean) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setResearch(d, key, { ...research.value, [field]: on });
}
const mcpServers = computed(() => Object.entries((entry.value?.agentPolicy?.mcp as Record<string, { mode?: string; tools?: string[]; pins?: Record<string, string> }> | undefined) ?? {}));
function acknowledge(agent: string, part: Part, on: boolean) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setAcknowledged(d, key, agent, part, on);
}

// ── In force ─────────────────────────────────────────────────────────────────────────────
const policy = repo.policy;
const policyLabel = computed<Label>(() => {
  const p = policy.value;
  if (p.status === "ready") return { text: "Read from the saved configuration", tone: "ok" };
  if (p.status === "stale") return { text: "Out of date · reading again", tone: "warn" };
  if (p.status === "loading") return { text: "Reading", tone: "neutral" };
  if (p.status === "failed") return { text: "Could not be read", tone: "error" };
  return { text: "Not configured", tone: "neutral" };
});
const enforcementText: Record<string, string> = {
  enforced: "enforced by the client",
  "acknowledged-unenforced": "not enforced · acknowledged",
  inherited: "the client's own settings",
  unenforceable: "cannot be enforced · launch refused",
};
const words = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
</script>

<template>
  <section class="pref-section" aria-labelledby="cap-profiles">
    <div class="section-head">
      <h2 id="cap-profiles" class="pref-heading">Profile</h2>
      <StatusTag :label="current === 'custom' ? { text: 'Custom', tone: 'neutral' } : { text: PROFILES.find((p) => p.id === current)?.title ?? '', tone: 'ok' }" />
    </div>
    <div class="profile-grid" role="group" aria-labelledby="cap-profiles">
      <button
        v-for="p in PROFILES"
        :key="p.id"
        type="button"
        class="profile-card"
        :aria-pressed="current === p.id"
        :data-previewing="previewing === p.id || undefined"
        :disabled="!dispatchReady && p.id !== 'security-review'"
        @click="previewing = current === p.id ? null : p.id"
      >
        <UIcon :name="ICONS[p.id]" class="size-5" aria-hidden="true" />
        <span class="pref-label">{{ p.title }}</span>
        <span class="pref-description">{{ p.description }}</span>
      </button>
    </div>
    <div v-if="previewing" class="profile-preview" aria-live="polite">
      <p class="pref-label">{{ preview.length ? `Applying ${PROFILES.find((p) => p.id === previewing)?.title} drafts ${preview.length} change${preview.length === 1 ? "" : "s"}:` : "Nothing would change." }}</p>
      <ul class="changes">
        <li v-for="c in preview" :key="c.text" :data-widens="c.widens || undefined">
          <UIcon v-if="c.widens" name="i-lucide-triangle-alert" class="size-4" aria-hidden="true" />{{ c.text }}
        </li>
      </ul>
      <div class="bar">
        <UButton size="sm" :disabled="preview.length === 0" @click="apply(previewing)">Draft these changes</UButton>
        <UButton size="sm" color="neutral" variant="ghost" @click="previewing = null">Cancel</UButton>
      </div>
    </div>
    <p v-if="!dispatchReady" class="pref-note">Research and test-first profiles need dispatch {{ NEEDS.dispatch }}; this build bundles {{ versions?.dispatch ?? "an unknown version" }}.</p>
    <p class="pref-note">A profile only drafts changes. Nothing is saved until you review it, and saving authorizes no job.</p>
  </section>

  <section class="pref-section" aria-labelledby="cap-parts">
    <h2 id="cap-parts" class="pref-heading">What the agent may do</h2>
    <div class="pref-group">
      <PreferenceRow label="Enforce this repository's policy" :description="enforced ? 'The policy below is the whole policy.' : 'Each client\'s own settings apply; the list below is not enforced.'" :model-value="enforced" @update:model-value="setEnforced" />
      <template v-if="dispatchReady">
        <PreferenceRow label="Web search" description="A tool permission, not a network boundary." :model-value="research.webSearch" @update:model-value="(v) => setTool('webSearch', v)" />
        <PreferenceRow label="Read a web page" description="URL fetch; an allowed command can still reach the network." :model-value="research.webFetch" @update:model-value="(v) => setTool('webFetch', v)" />
      </template>
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">MCP servers</span>
          <span class="pref-description">{{ mcpServers.length ? mcpServers.map(([id, s]) => `${id} (${(s.tools ?? []).length} tools)`).join(", ") : "None: an enforced policy gives the agent no MCP server." }}</span>
        </div>
      </div>
    </div>
    <label for="cap-commands" class="pref-label">Allowed commands</label>
    <UTextarea id="cap-commands" v-model="commandsText" class="w-full" :rows="3" spellcheck="false" placeholder="bun run test" aria-describedby="cap-commands-help" @change="applyCommands" />
    <p id="cap-commands-help" class="pref-note">One per line, plain words, matched as a prefix word by word: <code>bun run test</code> does not allow <code>bun run test:e2e</code>. A command that runs the repository's code runs whatever is in it.</p>

    <details v-if="agents.some((a) => a !== 'claude-code')">
      <summary>Clients that cannot enforce a part</summary>
      <p class="pref-description">Acknowledging lets that client run here although it does not enforce the part.</p>
      <div v-for="agent in agents.filter((a) => a !== 'claude-code')" :key="agent" class="bar">
        <AgentAvatar :identity="identity(agent)" :size="24" />
        <strong>{{ identity(agent).name }}</strong>
        <UCheckbox v-for="part in (dispatchReady ? ['commands', 'mcp', 'research'] : ['commands', 'mcp']) as Part[]" :key="part" :model-value="acknowledgedOf(entry, agent)[part]" :label="`${part} not enforced`" @update:model-value="(v: boolean | 'indeterminate') => acknowledge(agent, part, v === true)" />
      </div>
    </details>
  </section>

  <section class="pref-section" aria-labelledby="cap-effective">
    <div class="section-head">
      <h2 id="cap-effective" class="pref-heading">In force for new approvals</h2>
      <div class="bar">
        <StatusTag :label="policyLabel" />
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-refresh-cw" :aria-label="'Read the effective policy again'" :disabled="policy.status === 'loading'" @click="repo.readPolicy()" />
      </div>
    </div>
    <StateBanner v-if="policy.status === 'failed'" tone="error" :headline="policy.message" :why="policy.recovery" />
    <AppNotice v-else-if="policy.status === 'not-configured'">{{ policy.reason }}</AppNotice>
    <AppNotice v-if="repo.dirty.value" tone="warn">Your unsaved changes are not in force: this is the saved configuration.</AppNotice>
    <div v-if="policy.status === 'ready' || policy.status === 'stale'" class="pref-group">
      <div v-for="p in policy.policies" :key="p.agent" class="pref-row agent-policy">
        <div class="pref-text">
          <span class="pref-label agent-line"><AgentAvatar :identity="identity(p.agent)" :size="20" /> {{ identity(p.agent).name }}</span>
          <span class="pref-description">
            {{ p.mode === "enforce" ? "Enforced policy" : "Client settings" }} ·
            {{ (p.commands?.allowed ?? []).length }} commands ({{ enforcementText[p.commands?.enforcement ?? ""] ?? "unknown" }}) ·
            {{ (p.mcp?.servers ?? []).length }} MCP servers<template v-if="p.research"> · research: {{ [p.research.webSearch && "search", p.research.webFetch && "fetch"].filter(Boolean).join(", ") || "none" }}</template><template v-if="p.tdd"> · test-first {{ p.tdd }}</template>
            · values: {{ words(p.secrets?.names) || "none" }}
          </span>
        </div>
        <div class="pref-control">
          <StatusTag :label="p.launchable === false ? { text: 'Cannot launch here', tone: 'error' } : { text: 'Can launch', tone: 'ok' }" />
        </div>
      </div>
      <p v-if="policy.policies.length === 0" class="pref-row pref-description">The engine computed no policy for an allowed agent here.</p>
    </div>
    <p v-if="policy.status === 'ready'" class="pref-note">Read {{ clockTime(new Date(policy.readAt).toISOString()) }}. A job keeps the policy it was approved under; a changed policy needs a new approval.</p>
  </section>
</template>
