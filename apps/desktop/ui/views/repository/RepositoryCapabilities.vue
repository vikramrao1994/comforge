<script setup lang="ts">
/**
 * Repository › Capabilities (issue #206 R3): what a job may do here, as outcomes, not permission
 * syntax. Each row is one outcome with the control its choice needs: a switch for a genuine on or
 * off, a segmented choice for a mode, a lock for what is not a choice here (the job's own edits,
 * the repository's committed governance, a person's merge). Under it, which agents actually honour
 * it, from the engine (`dispatch capabilities`, or the effective policy with an older engine): an
 * agent that cannot is named, never hidden behind a switch that looks like it works. Command rules
 * and acknowledgements are one level down. A profile drafts named changes; saving authorizes no job.
 */
import { computed, onMounted, ref } from "vue";
import { identity } from "../../agents.ts";
import AgentAvatar from "../../../../website/app/components/AgentAvatar.vue";
import AppNotice from "../../components/AppNotice.vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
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
  checksAllowed,
  declaredChecks,
  NEEDS,
  type Part,
  PROFILES,
  type ProfileId,
  researchOf,
  setAcknowledged,
  setChecks,
  setFollowUp,
  setPolicyMode,
  setRepositoryTdd,
  setResearch,
  type TddDefault,
  tddOfEntry,
} from "../../permissions.ts";
import { tddOf } from "../../policyDraft.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useDispatcher } from "../../store.ts";
import type { FollowUpSetting } from "../../types.ts";

const emit = defineEmits<{ open: [tab: "environment" | "governance" | "readiness"] }>();
const store = useDispatcher();
const repo = useRepositoryDraft();
const entry = repo.entry;
const versions = computed(() => store.boot?.engine?.versions ?? null);
const dispatchReady = computed(() => atLeast(versions.value?.dispatch, NEEDS.dispatch));
const agents = computed(() => repo.draft.value?.agents?.allowed ?? ["claude-code"]);
const change = (f: (d: NonNullable<typeof repo.draft.value>, key: string) => NonNullable<typeof repo.draft.value>) => {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = f(d, key);
};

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
  change((d, key) => applyProfile(d, key, id));
  previewing.value = null;
}

// ── Support per agent: the engine's capabilities, else its effective policy ─────────────────
type Support = "enforced" | "client-settings" | "acknowledged-unenforced" | "unsupported" | "not-applicable";
const FROM_ENFORCEMENT: Record<string, Support> = {
  enforced: "enforced",
  inherited: "client-settings",
  "acknowledged-unenforced": "acknowledged-unenforced",
  unenforceable: "unsupported",
};
function supportOf(id: string, field: "commands" | "mcp" | "research"): { agent: string; support: Support }[] {
  const engine = repo.capabilities.value?.[id];
  if (engine) return engine as { agent: string; support: Support }[];
  const p = repo.policy.value;
  if (p.status !== "ready" && p.status !== "stale") return [];
  return p.policies.map((x) => {
    const e = field === "research" ? x.research?.enforcement : x[field]?.enforcement;
    return { agent: x.agent, support: e ? (FROM_ENFORCEMENT[e] ?? "unsupported") : "not-applicable" };
  });
}
const SUPPORT_TEXT: Record<Support, Label> = {
  enforced: { text: "Enforced", tone: "ok" },
  "client-settings": { text: "Its own settings", tone: "neutral" },
  "acknowledged-unenforced": { text: "Not enforced · acknowledged", tone: "warn" },
  unsupported: { text: "Unsupported · launch refused", tone: "error" },
  "not-applicable": { text: "—", tone: "neutral" },
};
/** Only worth a line when an agent does not simply enforce it. */
const exceptions = (list: { agent: string; support: Support }[]) => list.filter((a) => a.support !== "enforced" && a.support !== "not-applicable");

// ── Checks: the repository's declared checks, allowed exactly ─────────────────────────────────
const checks = computed(() => declaredChecks(repo.committed.value));
const allowed = computed(() => checksAllowed(entry.value, checks.value));
const checksOn = computed(() => checks.value.length > 0 && allowed.value.length === checks.value.length);
const customRules = computed(() => (entry.value?.agentPolicy?.commands ?? []).filter((r) => !checks.value.some((c) => c.run.join(" ") === r)));
const enforced = computed(() => (entry.value?.agentPolicy?.mode ?? "inherit") === "enforce");
const checksText = computed(() => {
  if (repo.committedRead.value === "failed") return "The repository's declared checks could not be read.";
  if (checks.value.length === 0) return repo.committedRead.value === "read" ? "The repository declares no check." : "Reading the declared checks…";
  if (!enforced.value) return "Each client's own settings decide which commands the agent may run.";
  return `${allowed.value.length} of ${checks.value.length} allowed exactly: ${checks.value.map((c) => `${c.name}${allowed.value.includes(c) ? "" : " (not allowed)"}`).join(", ")}${customRules.value.length ? ` · ${customRules.value.length} other rule${customRules.value.length === 1 ? "" : "s"}` : ""}`;
});

// ── Values, MCP tools, research, test-first, follow-up ──────────────────────────────────────
const values = computed(() => {
  const pass = entry.value?.agentPolicy?.secrets?.pass ?? [];
  const agent = pass.filter((s) => (s.phases ?? ["agent"]).includes("agent")).length;
  const verify = pass.filter((s) => (s.phases ?? ["agent"]).includes("verify")).length;
  return pass.length ? `${verify} for verification, ${agent} for the agent` : "None given to this repository's jobs.";
});
const mcpServers = computed(() => Object.keys((entry.value?.agentPolicy?.mcp as Record<string, unknown> | undefined) ?? {}));
const RESEARCH = [
  { value: "off" as const, label: "Off" },
  { value: "search" as const, label: "Search" },
  { value: "read" as const, label: "Read pages" },
  { value: "both" as const, label: "Both" },
];
const research = computed(() => {
  const r = researchOf(entry.value);
  return r?.webSearch && r.webFetch ? "both" : r?.webSearch ? "search" : r?.webFetch ? "read" : "off";
});
function setResearchMode(m: "off" | "search" | "read" | "both") {
  change((d, key) => setResearch(d, key, { webSearch: m === "search" || m === "both", webFetch: m === "read" || m === "both" }));
}
const TDD = [
  { value: "default" as const, label: "Committed" },
  { value: "observe" as const, label: "Observe" },
  { value: "enforce" as const, label: "Enforce" },
];
const committedTdd = computed(() => (repo.committed.value ? tddOf(repo.committed.value).mode : null));
const tdd = computed(() => tddOfEntry(entry.value) ?? "default");
const follow = computed<FollowUpSetting>(() => entry.value?.followUp ?? {});
const CI = [
  { value: "off" as const, label: "Off" },
  { value: "observe" as const, label: "Report" },
  { value: "correct" as const, label: "Correct" },
];
const REVIEWS = [
  { value: "manual" as const, label: "Ask each time" },
  { value: "authorized" as const, label: "From the budget" },
];
const requiredText = computed(() => (follow.value.requiredChecks ?? []).join(", "));
function setRequired(raw: string) {
  change((d, key) =>
    setFollowUp(d, key, {
      requiredChecks: raw
        .split(",")
        .map((n) => n.trim())
        .filter((n) => n.length > 0 && n.length <= 200)
        .slice(0, 32),
    }),
  );
}
const clamp = (raw: string, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, Math.round(Number(raw)) || fallback));
const budgeted = computed(() => follow.value.ci === "correct" || follow.value.reviews === "authorized");

// ── Command rules (one level down) ───────────────────────────────────────────────────────────
const commandsText = ref("");
onMounted(() => {
  commandsText.value = (entry.value?.agentPolicy?.commands ?? []).join("\n");
  if (repo.policy.value.status === "loading") void repo.readPolicy();
});
function applyCommands() {
  change((d, key) => setCommands(d, key, commandsText.value));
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
const words = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
</script>

<template>
  <section class="pref-section" aria-labelledby="cap-profiles">
    <div class="section-head">
      <h2 id="cap-profiles" class="pref-heading">Start from</h2>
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
      <p class="pref-label">{{ preview.length ? `${PROFILES.find((p) => p.id === previewing)?.title} drafts ${preview.length} change${preview.length === 1 ? "" : "s"}:` : "Nothing would change." }}</p>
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
    <p v-if="!dispatchReady" class="pref-note">Research and test-first need dispatch {{ NEEDS.dispatch }}; this build bundles {{ versions?.dispatch ?? "an unknown version" }}.</p>
  </section>

  <section class="pref-section" aria-labelledby="cap-work">
    <h2 id="cap-work" class="pref-heading">What a job may do here</h2>
    <div class="pref-group capabilities">
      <PreferenceRow label="Edit the code" description="In the job's own checkout, on its own branch; never the base branch.">
        <StatusTag :label="{ text: 'Always', tone: 'neutral' }" />
      </PreferenceRow>

      <PreferenceRow label="Run the repository's checks" :description="checksText" :model-value="checksOn" :disabled="checks.length === 0" @update:model-value="(on) => change((d, key) => setChecks(d, key, checks, on))" />
      <div v-if="exceptions(supportOf('run-checks', 'commands')).length" class="pref-row agent-support">
        <span v-for="a in exceptions(supportOf('run-checks', 'commands'))" :key="a.agent" class="agent-line"><AgentAvatar :identity="identity(a.agent)" :size="18" />{{ identity(a.agent).name }} · {{ SUPPORT_TEXT[a.support].text }}</span>
      </div>

      <PreferenceRow label="Use development values" :description="values">
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-key-round" @click="emit('open', 'environment')">Environment</UButton>
      </PreferenceRow>

      <PreferenceRow label="Use repository MCP tools" :description="mcpServers.length ? `${mcpServers.join(', ')} · defined in your dispatch configuration` : 'None configured: an enforced policy gives the agent no MCP server.'">
        <StatusTag :label="mcpServers.length ? { text: `${mcpServers.length} server${mcpServers.length === 1 ? '' : 's'}`, tone: 'ok' } : { text: 'None', tone: 'neutral' }" />
      </PreferenceRow>

      <PreferenceRow label="Research on the internet" description="A tool permission for the agent, not a network boundary: an allowed command can still reach the network.">
        <template #default="{ labelledby, describedby }">
          <ChoiceControl v-if="dispatchReady" :model-value="research" :items="RESEARCH" :labelledby="labelledby" :describedby="describedby" @update:model-value="setResearchMode" />
          <StatusTag v-else :label="{ text: 'Needs the next engine', tone: 'neutral' }" />
        </template>
      </PreferenceRow>
      <div v-if="research !== 'off' && exceptions(supportOf('research', 'research')).length" class="pref-row agent-support">
        <span v-for="a in exceptions(supportOf('research', 'research'))" :key="a.agent" class="agent-line"><AgentAvatar :identity="identity(a.agent)" :size="18" />{{ identity(a.agent).name }} · {{ SUPPORT_TEXT[a.support].text }}</span>
      </div>

      <PreferenceRow label="Test-first" :description="`The repository commits ${committedTdd ?? 'an unknown mode'}; this can only raise it. An approved job keeps its mode.`">
        <template #default="{ labelledby, describedby }">
          <ChoiceControl :model-value="tdd" :items="TDD" :labelledby="labelledby" :describedby="describedby" :disabled="!dispatchReady" @update:model-value="(v) => change((d, key) => setRepositoryTdd(d, key, v === 'default' ? null : (v as TddDefault)))" />
        </template>
      </PreferenceRow>

      <PreferenceRow label="Architecture, hygiene and security" description="The repository's committed policies, from its trusted base. Changed only by a reviewed commit.">
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-lock" @click="emit('open', 'governance')">Required</UButton>
      </PreferenceRow>

      <template v-if="dispatchReady">
        <PreferenceRow label="Correct CI failures" :description="follow.ci === 'correct' ? 'Code and test failures on the delivered head, within a budget you approve with each job.' : follow.ci === 'observe' ? 'Reports the delivered head\'s checks; changes nothing.' : 'Nothing happens after delivery.'">
          <template #default="{ labelledby, describedby }">
            <ChoiceControl :model-value="follow.ci ?? 'off'" :items="CI" :labelledby="labelledby" :describedby="describedby" @update:model-value="(v) => change((d, key) => setFollowUp(d, key, { ci: v }))" />
          </template>
        </PreferenceRow>
        <div v-if="(follow.ci ?? 'off') !== 'off'" class="pref-row">
          <div class="pref-text">
            <label for="cap-required" class="pref-label">Required checks</label>
            <span class="pref-description">Without them a head is never called ready; a skipped check never counts as passing.</span>
          </div>
          <div class="pref-control"><UInput id="cap-required" size="sm" :model-value="requiredText" placeholder="test, lint" @change="(e: Event) => setRequired((e.target as HTMLInputElement).value)" /></div>
        </div>
        <PreferenceRow label="Address trusted review revisions" :description="follow.reviews === 'authorized' ? 'A trusted review starts a revision from the budget you approve with the job.' : 'You approve each revision yourself.'">
          <template #default="{ labelledby, describedby }">
            <ChoiceControl :model-value="follow.reviews ?? 'manual'" :items="REVIEWS" :labelledby="labelledby" :describedby="describedby" @update:model-value="(v) => change((d, key) => setFollowUp(d, key, { reviews: v }))" />
          </template>
        </PreferenceRow>
        <div v-if="budgeted" class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Budget offered with an approval</span>
            <span class="pref-description">You still choose and approve it for each job.</span>
          </div>
          <div class="pref-control budget">
            <UInput type="number" size="sm" :min="1" :max="5" :model-value="follow.rounds ?? 2" aria-label="Rounds (1 to 5)" @change="(e: Event) => change((d, key) => setFollowUp(d, key, { rounds: clamp((e.target as HTMLInputElement).value, 1, 5, 2) }))" />
            <span class="pref-description">rounds over</span>
            <UInput type="number" size="sm" :min="1" :max="168" :model-value="follow.hours ?? 72" aria-label="Hours (1 to 168)" @change="(e: Event) => change((d, key) => setFollowUp(d, key, { hours: clamp((e.target as HTMLInputElement).value, 1, 168, 72) }))" />
            <span class="pref-description">hours</span>
          </div>
        </div>
      </template>
      <PreferenceRow v-else label="Follow-up after delivery" :description="`Needs dispatch ${NEEDS.dispatch}; this build bundles ${versions?.dispatch ?? 'an unknown version'}.`">
        <StatusTag :label="{ text: 'Needs the next engine', tone: 'neutral' }" />
      </PreferenceRow>

      <p v-if="dispatchReady && ((follow.ci ?? 'off') !== 'off' || follow.reviews === 'authorized')" class="pref-row pref-note">
        Each round needs the follow-up budget you approve with a job, against the head it corrects. A correction never disables a test, changes CI to pass, adds a secret or permission, force-pushes or merges; cancelled and timed-out runs are reported as infrastructure, not corrected.
      </p>
      <PreferenceRow label="Merge" description="Nothing here merges. A person decides, on GitHub.">
        <StatusTag :label="{ text: 'A person', tone: 'neutral' }" />
      </PreferenceRow>
    </div>

    <details class="pref-disclosure">
      <summary>Command rules and client acknowledgements</summary>
      <PreferenceRow label="Enforce this repository's policy" :description="enforced ? 'The rules below are the whole command policy.' : 'Each client\'s own settings apply; the rules below are not enforced.'" :model-value="enforced" @update:model-value="(on) => change((d, key) => setPolicyMode(d, key, on ? 'enforce' : 'inherit'))" />
      <label for="cap-commands" class="pref-label">Allowed commands</label>
      <UTextarea id="cap-commands" v-model="commandsText" class="w-full" :rows="3" spellcheck="false" placeholder="bun run test" aria-describedby="cap-commands-help" @change="applyCommands" />
      <p id="cap-commands-help" class="pref-note">One per line, plain words, matched word by word: <code>bun run test</code> does not allow <code>bun run test:e2e</code>. Rules that are not a declared check are kept as they are.</p>
      <template v-if="agents.some((a) => a !== 'claude-code')">
        <p class="pref-description">Acknowledging lets a client run here although it does not enforce that part.</p>
        <div v-for="agent in agents.filter((a) => a !== 'claude-code')" :key="agent" class="bar">
          <AgentAvatar :identity="identity(agent)" :size="24" />
          <strong>{{ identity(agent).name }}</strong>
          <UCheckbox v-for="part in (dispatchReady ? ['commands', 'mcp', 'research'] : ['commands', 'mcp']) as Part[]" :key="part" :model-value="acknowledgedOf(entry, agent)[part]" :label="`${part} not enforced`" @update:model-value="(v: boolean | 'indeterminate') => change((d, key) => setAcknowledged(d, key, agent, part, v === true))" />
        </div>
      </template>
    </details>
  </section>

  <section class="pref-section" aria-labelledby="cap-effective">
    <div class="section-head">
      <h2 id="cap-effective" class="pref-heading">In force for new approvals</h2>
      <div class="bar">
        <StatusTag :label="policyLabel" />
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-refresh-cw" aria-label="Read the effective policy again" :disabled="policy.status === 'loading'" @click="repo.readPolicy()" />
      </div>
    </div>
    <StateBanner v-if="policy.status === 'failed'" tone="error" :headline="policy.message" :why="policy.recovery" />
    <AppNotice v-else-if="policy.status === 'not-configured'">{{ policy.reason }}</AppNotice>
    <AppNotice v-if="repo.dirty.value" tone="warn">Requested in your draft, not yet in force: what follows is the saved configuration.</AppNotice>
    <div v-if="policy.status === 'ready' || policy.status === 'stale'" class="pref-group">
      <div v-for="p in policy.policies" :key="p.agent" class="pref-row agent-policy">
        <div class="pref-text">
          <span class="pref-label agent-line"><AgentAvatar :identity="identity(p.agent)" :size="20" /> {{ identity(p.agent).name }}</span>
          <span class="pref-description">
            {{ p.mode === "enforce" ? "Enforced policy" : "Client settings" }} · {{ (p.commands?.allowed ?? []).length }} commands · {{ (p.mcp?.servers ?? []).length }} MCP servers<template v-if="p.research"> · research: {{ [p.research.webSearch && "search", p.research.webFetch && "pages"].filter(Boolean).join(", ") || "none" }}</template><template v-if="p.tdd"> · test-first {{ p.tdd }}</template> · values: {{ words(p.secrets?.names) || "none" }}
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
