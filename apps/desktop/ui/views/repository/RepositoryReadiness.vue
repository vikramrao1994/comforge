<script setup lang="ts">
/**
 * Repository › Readiness (issue #206 R1 §4): before anyone approves a job here, can its declared
 * checks be attempted? One row per check, as the engine's readiness planner found it (`dispatch
 * readiness`, by configuration key): ready to attempt, missing, forbidden or unknown, with the one
 * remedy. The window decides nothing: an engine without the planner is said to be one, and its
 * known facts are shown as facts, never summed into "ready". Then which configuration the running
 * dispatcher actually uses.
 */
import { computed, onMounted, ref, watch } from "vue";
import { ACTIVATION_TEXT, activation } from "../../activation.ts";
import { identity } from "../../agents.ts";
import AgentAvatar from "../../../../website/app/components/AgentAvatar.vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import { MCP_STATUS, type McpReadinessEntry, mcpReadinessText } from "../../mcpConnections.ts";
import { clockTime, type Label } from "../../model.ts";
import { type Blocker, readinessSummary, rootBlockers } from "../../blockers.ts";
import { setChecks } from "../../permissions.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../../store.ts";

const emit = defineEmits<{ open: [tab: "environment" | "capabilities" | "automation" | "governance"] }>();
const store = useDispatcher();
const bridge = useBridge();
const repo = useRepositoryDraft();

interface Finding {
  status: "missing" | "forbidden" | "unknown";
  reason: string;
  phase: "agent" | "verification";
  subject: string;
  remedy: string;
}
interface Check {
  name: string;
  required: boolean;
  status: "ready" | "missing" | "forbidden" | "unknown";
  findings: Finding[];
}
interface AgentReadiness {
  repository: string;
  agent: string;
  declared: "trusted-base" | "unavailable";
  problem: string | null;
  launchable: boolean;
  checks: Check[];
  summary: { ready: number; blocked: number; unknown: number; optional: number } | null;
  /** cli 0.28.0+ (issue #206 R4, R5): the policy's MCP servers for this agent. */
  mcp?: McpReadinessEntry[];
}
type State =
  | { status: "loading" }
  | { status: "unsupported" }
  | { status: "failed"; message: string }
  | { status: "read"; agents: AgentReadiness[]; at: number };

const state = ref<State>({ status: "loading" });
// Issue #206 R4: a declared network or browser need is unknown until the owner probes it.
const unprobed = computed(
  () =>
    state.value.status === "read" &&
    state.value.agents.some((a) => a.checks?.some((c) => c.findings?.some((f) => f.reason === "network-not-probed" || f.reason === "browser-not-probed"))),
);
const probed = ref<{ network: string; browser: string; browserKind: string | null } | null>(null);
async function read(probe = false) {
  const resolution = repo.identity.value;
  if (!resolution.ok) {
    state.value = { status: "failed", message: `${resolution.message} ${resolution.recovery}` };
    return;
  }
  state.value = { status: "loading" };
  try {
    const r = await bridge.read<{ readiness?: unknown; probed?: { network: string; browser: string; browserKind: string | null } }>("readiness", {
      repositoryKey: resolution.key,
      ...(probe ? { probe: true } : {}),
    });
    if (probe) probed.value = r?.probed ?? null;
    const agents = Array.isArray(r?.readiness) ? (r.readiness as AgentReadiness[]).filter((a) => a?.repository === resolution.key) : [];
    state.value = { status: "read", agents, at: Date.now() };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    // An engine without the planner refuses the action itself: say so, never "ready".
    state.value = e?.code === "usage" && /readiness|unknown|dispatch </i.test(e.message ?? "")
      ? { status: "unsupported" }
      : { status: "failed", message: e?.message ?? "The engine did not answer." };
  }
}
// The configuration may arrive after this tab mounts: read again once the route resolves.
watch(
  () => repo.identity.value.ok,
  (ok, was) => {
    if (ok && !was) void read();
  },
);
onMounted(async () => {
  await Promise.all([read(), repo.readCredentials(), repo.policy.value.status === "loading" ? repo.readPolicy() : Promise.resolve()]);
});

const STATUS: Record<Check["status"], Label> = {
  ready: { text: "Ready to attempt", tone: "ok" },
  missing: { text: "Missing", tone: "error" },
  forbidden: { text: "Not allowed", tone: "error" },
  unknown: { text: "Unknown", tone: "neutral" },
};
const ICON: Record<Check["status"], string> = {
  ready: "i-lucide-circle-check",
  missing: "i-lucide-circle-x",
  forbidden: "i-lucide-ban",
  unknown: "i-lucide-circle-help",
};
const totals = computed(() => {
  const s = state.value;
  if (s.status !== "read") return null;
  const all = s.agents.flatMap((a) => (a.summary ? [a.summary] : []));
  return {
    ready: Math.min(...all.map((x) => x.ready), Number.POSITIVE_INFINITY),
    blocked: Math.max(0, ...all.map((x) => x.blocked)),
    unknown: Math.max(0, ...all.map((x) => x.unknown)),
  };
});
/** The remedy that applies first: the worst finding of the check. */
const RANK = { forbidden: 3, missing: 2, unknown: 1 } as const;
const firstOf = (c: Check) => [...c.findings].sort((a, b) => RANK[b.status] - RANK[a.status])[0] ?? null;

// ── Root blockers (issue #206 R3): one prioritized list, each with its impact and one fix ────
const blockers = computed<Blocker[]>(() =>
  rootBlockers({
    readiness: state.value.status === "read" ? state.value.agents : null,
    bindings: repo.bindings.value,
    credentialOf: repo.credentialOf,
    policy: repo.policy.value,
    activation: active.value,
    routeAgent: repo.entry.value?.agent ?? null,
    allowedAgents: repo.saved.value?.agents?.allowed ?? ["claude-code"],
  }),
);
const summary = computed(() =>
  readinessSummary(blockers.value, state.value.status === "loading" || repo.policy.value.status === "loading", state.value.status === "read"),
);
const SUMMARY: Record<ReturnType<typeof readinessSummary>, Label> = {
  checking: { text: "Checking", tone: "neutral" },
  action: { text: "Needs action", tone: "error" },
  manual: { text: "Manual verification", tone: "warn" },
  unknown: { text: "Unknown", tone: "neutral" },
  ready: { text: "Ready to attempt", tone: "ok" },
};
const LEVEL_ICON = { action: "i-lucide-circle-x", manual: "i-lucide-hand", unknown: "i-lucide-circle-help" } as const;
const explained = ref<string | null>(null);
function fix(b: Blocker) {
  if (b.fix.kind === "tab") emit("open", b.fix.tab);
  else if (b.fix.kind === "explain") explained.value = explained.value === b.id ? null : b.id;
  else {
    // The exact command a declared check runs, drafted for review: never applied by itself.
    const d = repo.draft.value;
    const key = repo.key.value;
    const command = b.fix.command;
    if (d && key) repo.draft.value = setChecks(d, key, [{ name: b.id, run: command.split(" "), required: true }], true);
  }
}
const credentialAttention = computed(() => repo.bindings.value.filter((b) => repo.credentialOf(b.from) !== "present").length);
const active = computed(() =>
  activation({ saved: repo.revision.value, runtime: store.runtime, status: store.status, lastSave: repo.lastSave.value }),
);
</script>

<template>
  <section class="pref-section" aria-labelledby="blockers-heading">
    <div class="section-head">
      <h2 id="blockers-heading" class="pref-heading">What stands in the way</h2>
      <StatusTag :label="SUMMARY[summary] as Label" />
    </div>
    <div class="pref-group">
      <div v-for="b in blockers" :key="b.id" class="pref-row blocker" :data-level="b.level">
        <UIcon :name="LEVEL_ICON[b.level]" class="size-4 blocker-icon" aria-hidden="true" />
        <div class="pref-text">
          <span class="pref-label">{{ b.title }}</span>
          <span class="pref-description">{{ b.impact }}</span>
          <span v-if="explained === b.id && b.fix.kind === 'explain'" class="pref-description blocker-how">{{ b.fix.text }}</span>
        </div>
        <div class="pref-control">
          <UButton size="xs" :color="b.level === 'action' ? 'primary' : 'neutral'" :variant="b.level === 'action' ? 'solid' : 'outline'" :aria-expanded="b.fix.kind === 'explain' ? explained === b.id : undefined" @click="fix(b)">{{ b.fix.label }}</UButton>
        </div>
      </div>
      <div v-if="blockers.length === 0 && summary === 'ready'" class="pref-row">
        <div class="pref-text">
          <span class="pref-label">Nothing known stands in the way</span>
          <span class="pref-description">Not a promise that the checks pass: they run in the job.</span>
        </div>
      </div>
    </div>
    <p v-if="blockers.some((b) => b.fix.kind === 'allow-command')" class="pref-note">"Allow exactly this" drafts that one command; nothing is saved until you review and save.</p>
  </section>

  <section class="pref-section" aria-labelledby="ready-heading">
    <div class="section-head">
      <h2 id="ready-heading" class="pref-heading">Checks, one by one</h2>
      <div class="bar">
        <UButton v-if="unprobed || probed" size="sm" color="neutral" variant="outline" icon="i-lucide-radar" :disabled="state.status === 'loading'" @click="read(true)">Probe network and browser</UButton>
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-refresh-cw" :disabled="state.status === 'loading'" @click="read()">Check again</UButton>
      </div>
    </div>
    <p v-if="unprobed && !probed" class="pref-note">Some checks need the network or a browser. Probing makes one connection to GitHub and looks for an installed browser here; nothing is launched.</p>
    <p v-if="probed" class="pref-note">Probed here: network {{ probed.network }}, browser {{ probed.browser === "found" ? `found (${probed.browserKind})` : "not found" }}. A reachable network here does not prove every host a check uses is.</p>

    <template v-if="state.status === 'read'">
      <div v-if="totals" class="tally" role="group" aria-label="Readiness summary">
        <div><strong>{{ Number.isFinite(totals.ready) ? totals.ready : 0 }}</strong><span>ready</span></div>
        <div :data-tone="totals.blocked ? 'error' : undefined"><strong>{{ totals.blocked }}</strong><span>blocking</span></div>
        <div><strong>{{ totals.unknown }}</strong><span>unknown</span></div>
      </div>
      <div v-for="a in state.agents" :key="a.agent" class="agent-readiness">
        <p class="pref-label agent-line"><AgentAvatar :identity="identity(a.agent)" :size="20" /> {{ identity(a.agent).name }}<span v-if="!a.launchable" class="pref-description"> · cannot launch under this policy</span></p>
        <AppNotice v-if="a.declared === 'unavailable'" tone="warn">The repository's declared checks could not be read ({{ a.problem }}). Nothing is called ready without them.</AppNotice>
        <div v-else class="pref-group">
          <details v-for="c in a.checks" :key="c.name" class="pref-row check-row" :data-status="c.status">
            <summary>
              <UIcon :name="ICON[c.status]" class="size-4 check-icon" aria-hidden="true" />
              <span class="pref-text">
                <span class="pref-label">{{ c.name }}<span v-if="!c.required" class="pref-description"> · optional</span></span>
                <span class="pref-description">{{ firstOf(c)?.remedy ?? "Nothing known stands in the way." }}</span>
              </span>
              <StatusTag :label="STATUS[c.status]" />
            </summary>
            <ul v-if="c.findings.length" class="findings">
              <li v-for="f in c.findings" :key="`${f.phase}:${f.reason}:${f.subject}`">
                <code>{{ f.subject }}</code> · {{ f.phase === "agent" ? "the agent" : "verification" }} · {{ f.remedy }}
              </li>
            </ul>
          </details>
          <p v-if="a.checks.length === 0" class="pref-row pref-description">The repository declares no check.</p>
          <div v-for="m in a.mcp ?? []" :key="`mcp:${m.server}`" class="pref-row check-row" :data-status="m.status">
            <span class="pref-text">
              <span class="pref-label">MCP · {{ m.server }}</span>
              <span class="pref-description">{{ mcpReadinessText(m, Date.now()) }}</span>
            </span>
            <StatusTag :label="MCP_STATUS[m.status] ?? { text: m.status, tone: 'neutral' }" />
          </div>
        </div>
      </div>
      <p class="pref-note">Read {{ clockTime(new Date(state.at).toISOString()) }}. Ready means nothing known stands in the way now: not that a check passes, nor that a value works with its provider. Network, browser and hosted MCP servers are probed only when you ask, and a probe is not a test.</p>
    </template>

    <template v-else-if="state.status === 'unsupported'">
      <AppNotice>
        This build's engine (Comforge CLI {{ store.boot?.engine?.versions?.cli ?? "unknown" }}) cannot check readiness: that needs CLI 0.28.0. Until then, here is what is known; it is not a readiness verdict.
      </AppNotice>
      <div class="pref-group">
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Agent policy</span>
            <span class="pref-description">{{ repo.policy.value.status === "ready" ? (repo.policy.value.policies.every((p) => p.launchable !== false) ? "Every allowed agent can launch under it." : "An allowed agent cannot launch under it.") : "Not read yet." }}</span>
          </div>
          <div class="pref-control"><UButton size="sm" color="neutral" variant="outline" @click="emit('open', 'capabilities')">Capabilities</UButton></div>
        </div>
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Values</span>
            <span class="pref-description">{{ repo.bindings.value.length === 0 ? "None bound." : credentialAttention ? `${credentialAttention} of ${repo.bindings.value.length} need attention.` : `All ${repo.bindings.value.length} available.` }}</span>
          </div>
          <div class="pref-control"><UButton size="sm" color="neutral" variant="outline" @click="emit('open', 'environment')">Environment</UButton></div>
        </div>
        <div class="pref-row">
          <div class="pref-text">
            <span class="pref-label">Programs and commands</span>
            <span class="pref-description">The doctor checks the agent's declared programs; the launch preflight checks each validation command before anything is spent.</span>
          </div>
          <div class="pref-control"><UButton size="sm" color="neutral" variant="outline" @click="emit('open', 'automation')">Run doctor</UButton></div>
        </div>
      </div>
    </template>
    <AppNotice v-else-if="state.status === 'failed'" tone="error">{{ state.message }}</AppNotice>
    <div v-else class="pref-group" aria-busy="true"><div class="pref-row pref-description">Reading readiness…</div></div>
  </section>

  <section class="pref-section" aria-labelledby="active-heading">
    <h2 id="active-heading" class="pref-heading">Configuration in use</h2>
    <div class="pref-group">
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">{{ repo.dirty.value ? "Unsaved changes in this window" : "Saved" }}</span>
          <span class="pref-description">{{ ACTIVATION_TEXT[active.state].detail }}</span>
        </div>
        <div class="pref-control"><StatusTag :label="ACTIVATION_TEXT[active.state]" /></div>
      </div>
      <div v-if="active.state === 'restart-needed' && (active.active || active.paths?.length)" class="pref-row">
        <div class="pref-text">
          <span class="pref-label">{{ active.paths?.length ? "Needs a restart" : "Revisions" }}</span>
          <span class="pref-description"><template v-if="active.paths?.length">{{ active.paths.join(", ") }}</template><template v-else>Running <code>{{ (active.active ?? "").slice(0, 12) }}</code> · saved <code>{{ (active.saved ?? "").slice(0, 12) }}</code></template></span>
        </div>
      </div>
    </div>
  </section>
</template>
