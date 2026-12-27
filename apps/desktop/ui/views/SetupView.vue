<script setup lang="ts">
/**
 * The way in (issue #223). First a repository on this computer: its folder is all that is needed to audit
 * it, read its rules and search its documents. Then, for who wants agents to work on its issues, the
 * dispatcher: GitHub, a route, an agent, a start. GitHub is asked only once that part is opened.
 */
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { action, type Block } from "../blocks.ts";
import { guideActor } from "../actorSources.ts";
import NextStep from "../components/NextStep.vue";
import FlowStepper, { type FlowStep } from "../components/FlowStepper.vue";
import StatusTag from "../components/StatusTag.vue";
import { addRepository, setDefaultAgent } from "../draft.ts";
import type { Label } from "../model.ts";
import type { SignInState } from "../bridge.ts";
import { useBridge, useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";
import type { DoctorResult, RepositoryHandle } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const workspace = useWorkspace();
const github = ref<{ connected: boolean; login?: string; remedy?: string } | null>(null);
const picked = ref<RepositoryHandle | null>(null);
const doctor = ref<DoctorResult | null>(null);
const agent = ref("claude-code");
const AGENTS = [
  { id: "claude-code", name: "Claude Code", signIn: "claude (then /login)" },
  { id: "codex", name: "Codex", signIn: "codex login" },
  { id: "opencode", name: "OpenCode", signIn: "opencode auth login" },
];

const repositories = computed(() => Object.entries(store.config?.config?.repositories ?? {}));
const configuredAgent = computed(() => store.config?.config?.agents?.default ?? null);
const agentCheck = computed(() => doctor.value?.checks.find((c) => c.id === `agent:${configuredAgent.value}`) ?? null);
const failed = computed(() => doctor.value?.checks.filter((c) => c.status === "fail") ?? []);
const isolation = computed(() => doctor.value?.checks.find((c) => c.id === "isolation") ?? null);
const tag = (done: boolean, pending = "To do"): Label => (done ? { text: "Done", tone: "ok" } : { text: pending, tone: "warn" });
// The stages, each done only when what it needs holds now (never to look finished); the current
// stage is the first that does not.
const steps = computed<FlowStep[]>(() => {
  const done = [
    github.value?.connected === true,
    repositories.value.length > 0,
    agentCheck.value?.status === "pass",
    Boolean(doctor.value) && failed.value.length === 0,
    ["listening", "paused", "external"].includes(store.runtime?.state ?? ""),
  ];
  const at = done.indexOf(false);
  return ["GitHub", "Repository", "Agent", "Readiness", "Start"].map((name, i) => ({
    name,
    state: done[i] ? "done" : i === at ? "current" : "todo",
  }));
});

async function checkGithub() {
  github.value = await bridge.githubIdentity();
}
async function readiness() {
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor"));
}
/** The dispatcher's part: open for who has one, a choice for who does not. */
const dispatcher = ref(store.configured);
let begun = false;
async function begin() {
  if (begun || !dispatcher.value) return;
  begun = true;
  await checkGithub();
  if (store.configured) await readiness();
}
onMounted(async () => {
  await Promise.all([workspace.loadLocal(true), begin()]);
});
async function toggle(event: Event) {
  dispatcher.value = (event.target as HTMLDetailsElement).open;
  await begin();
}
const folder = computed<Block>(() => ({
  id: "open-folder",
  role: "action",
  state: "idle",
  label: "Choose its folder",
  detail: "Any Git repository you have cloned. Nothing in it is run or changed, and no account is needed.",
  primaryAction: action("open", "Choose a folder", { icon: "i-lucide-folder-open", availability: store.busy !== null ? "unavailable" : "available" }),
}));
/** The stage the dispatcher's part is at has the solid button; the folder's is quiet while it is open. */
const stage = computed(() => (dispatcher.value ? (steps.value.find((s) => s.state === "current")?.name ?? null) : null));
async function openFolder() {
  const chosen = await workspace.choose();
  if (chosen) store.go({ name: "repository", handle: chosen.handle });
}

// ── GitHub: the GitHub CLI's own browser sign-in, checked again until it ends ─────────────
const signIn = ref<SignInState | null>(null);
let signInTimer: ReturnType<typeof setInterval> | undefined;
async function startSignIn() {
  const started = await store.run("sign-in", () => bridge.githubSignIn());
  if (!started) return;
  signIn.value = started;
  clearInterval(signInTimer);
  signInTimer = setInterval(async () => {
    signIn.value = await bridge.githubSignInState().catch(() => signIn.value);
    if (signIn.value?.state !== "waiting") {
      clearInterval(signInTimer);
      await checkGithub();
    }
  }, 3000);
}
const openDevicePage = () => bridge.openLink("github-device", "", 0).catch(store.fail);

// ── The agent: signed in with its own command; this page checks again by itself ──────────
// Offline: the agent checks are local, and nothing is read from the network every few seconds.
let agentTimer: ReturnType<typeof setInterval> | undefined;
watch(
  () => agentCheck.value?.status,
  (status) => {
    clearInterval(agentTimer);
    if (store.configured && status && status !== "pass")
      agentTimer = setInterval(async () => {
        doctor.value = await bridge.read<DoctorResult>("doctor", { offline: true }).catch(() => doctor.value);
      }, 5000);
  },
);
onUnmounted(() => {
  clearInterval(signInTimer);
  clearInterval(agentTimer);
});

async function choose() {
  picked.value = await workspace.choose();
}
async function addRoute() {
  const handle = picked.value;
  if (!handle) return;
  await store.run("add", async () => {
    // The numeric id comes from GitHub, through your own sign-in: it is never typed or guessed.
    const identity = await bridge.repositoryIdentity(handle.handle);
    const current = await store.loadConfig();
    const next = addRepository(current.config, { repository: identity.repository, repositoryId: identity.repositoryId, checkout: handle.path });
    if (!next.ok) {
      store.lastError = { code: "duplicate", message: next.reason, detail: {} };
      return;
    }
    const draft = next.draft.agents?.default ? next.draft : setDefaultAgent(next.draft, agent.value);
    await bridge.configSave(draft, current.revision);
    picked.value = null;
  });
  if (store.configured) await readiness();
}
async function saveAgent() {
  await store.run("agent", async () => {
    const current = await store.loadConfig();
    if (!current.config) return;
    await bridge.configSave(setDefaultAgent(current.config, agent.value), current.revision);
  });
  await readiness();
}
async function start() {
  const started = await store.run("start", () => bridge.runtimeStart());
  if (started) store.go({ name: "inbox" });
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Open a repository</h1>
      <p class="lead">Audit it, read its rules and search its decisions. All of it stays on this computer.</p>
    </div>
  </div>
  <!-- The window's own guidance (#227): not an agent, and it starts nothing. -->
  <NextStep :block="folder" :actor="guideActor({ id: 'setup', activity: folder.label })" :quiet="stage !== null" @act="openFolder" />
  <section v-if="workspace.unrouted.length" aria-labelledby="opened-before">
    <h2 id="opened-before">Opened before</h2>
    <div class="rows">
      <button v-for="l in workspace.unrouted" :key="l.handle" type="button" class="pref-row glance" @click="store.go({ name: 'repository', handle: l.handle })">
        <UIcon name="i-lucide-folder-git-2" class="size-4 glance-icon" aria-hidden="true" />
        <span class="pref-text">
          <span class="pref-label">{{ localName(l) }}</span>
          <span class="pref-description">{{ l.branch ?? "no branch" }} · {{ l.head?.slice(0, 7) ?? "no commit" }}</span>
        </span>
        <UIcon name="i-lucide-chevron-right" class="size-4" aria-hidden="true" />
      </button>
    </div>
  </section>

  <details class="setup-dispatcher" :open="dispatcher" @toggle="toggle">
    <summary><h2>Let agents work on its issues</h2> <small class="muted">Optional: the dispatcher. It needs GitHub and a coding agent; you approve each job.</small></summary>
  <section aria-label="Progress" class="mt-4"><FlowStepper :steps="steps" label="Setup stages" /></section>

  <div class="panel list">
    <div>
      <div class="row">
        <h3>1. GitHub account</h3>
        <StatusTag :label="github ? tag(github.connected, 'Not connected') : { text: 'Checking…', tone: 'neutral' }" />
      </div>
      <p v-if="github?.connected">Signed in as <strong>{{ github.login }}</strong>, through the GitHub CLI on this computer. This app never sees or stores your GitHub credential.</p>
      <template v-else-if="github">
        <p>{{ github.remedy }}</p>
        <div v-if="signIn?.state === 'waiting'" class="panel" aria-live="polite">
          <p>Enter this code on github.com:</p>
          <p class="code"><strong>{{ signIn.code }}</strong></p>
          <small>Your browser should have opened. Approve the GitHub CLI there; this page notices by itself. The token stays in the GitHub CLI on this computer.</small>
          <div><UButton color="neutral" variant="outline" @click="openDevicePage">Open github.com/login/device</UButton></div>
        </div>
        <AppNotice v-if="signIn?.state === 'failed'" tone="warn">{{ signIn.remedy }}</AppNotice>
        <div class="bar">
          <UButton :disabled="store.busy !== null || signIn?.state === 'waiting'" @click="startSignIn" :color="stage === 'GitHub' ? 'primary' : 'neutral'" :variant="stage === 'GitHub' ? 'solid' : 'outline'" icon="i-lucide-github">Sign in with GitHub</UButton>
          <UButton color="neutral" variant="outline" @click="checkGithub">Check again</UButton>
        </div>
      </template>
    </div>

    <div>
      <div class="row">
        <h3>2. Repository and workspace</h3>
        <StatusTag :label="tag(repositories.length > 0)" />
      </div>
      <ul v-if="repositories.length">
        <li v-for="[key, entry] in repositories" :key="key">
          <strong>{{ entry.repository }}</strong> · <code>{{ entry.checkout }}</code>
          <UButton variant="link" class="px-0" @click="store.go({ name: 'repository', repositoryKey: key })">Open</UButton>
        </li>
      </ul>
      <p v-else>Choose the folder of a repository you have cloned. Nothing in it is run or changed.</p>
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="choose" icon="i-lucide-folder-plus">Choose a repository folder</UButton>
      </div>
      <AppNotice v-if="picked">
        <dl class="facts">
          <dt>Folder</dt>
          <dd><code>{{ picked.path }}</code></dd>
          <dt>GitHub repository</dt>
          <dd>{{ picked.repository ?? (picked.remote === "none" ? "No remote named origin" : "The origin remote is not on GitHub") }}</dd>
          <dt>Branch</dt>
          <dd>{{ picked.branch ?? "detached" }}</dd>
        </dl>
        <div class="bar">
          <UButton :color="stage === 'Repository' ? 'primary' : 'neutral'" :variant="stage === 'Repository' ? 'solid' : 'outline'" :disabled="!picked.repository || store.busy !== null" @click="addRoute" icon="i-lucide-folder-plus">Add this repository</UButton>
          <UButton color="neutral" variant="outline" @click="picked = null">Dismiss</UButton>
        </div>
        <small v-if="!picked.repository">Only a repository with a GitHub remote can be dispatched.</small>
      </AppNotice>
    </div>

    <div>
      <div class="row">
        <h3>3. Coding agent</h3>
        <StatusTag :label="agentCheck ? (agentCheck.status === 'pass' ? { text: 'Ready', tone: 'ok' } : { text: 'Not ready', tone: 'warn' }) : tag(false)" />
      </div>
      <label for="agent">Agent installed and signed in on this computer</label>
      <USelect id="agent" v-model="agent" :items="AGENTS" value-key="id" label-key="name" class="w-full" />
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="!store.configured || store.busy !== null || agent === configuredAgent" @click="saveAgent" icon="i-lucide-check">Use this agent</UButton>
      </div>
      <p v-if="agentCheck && agentCheck.status !== 'pass'">
        {{ agentCheck.detail }}<br />
        <small>Sign in with the agent's own command in a terminal (<code>{{ AGENTS.find((a) => a.id === configuredAgent)?.signIn }}</code>). It is an interactive program of its own, so this app does not run it; it checks again every few seconds while this page is open, and never asks for a password or an API key for an agent.</small>
      </p>
    </div>

    <div>
      <h3>4. Readiness and start</h3>
      <dl class="facts">
        <dt>Mode</dt>
        <dd>{{ isolation?.status === "pass" ? "Unattended: an isolated deployment is declared and its checks hold" : "Attended: you stay at this computer while jobs run" }}</dd>
        <dt>Secret access</dt>
        <dd>None until you bind one to a repository</dd>
      </dl>
      <AppNotice>Unattended mode requires verified isolation. An agent runs as you and can read what your account can read; the same account is not a sandbox.</AppNotice>
      <ul v-if="failed.length" aria-label="Problems to fix">
        <li v-for="check in failed" :key="check.id"><strong>{{ check.id }}</strong>: {{ check.detail }}</li>
      </ul>
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="!store.configured || store.busy !== null" @click="readiness">Run readiness check</UButton>
        <UButton :disabled="!doctor || failed.length > 0 || store.busy !== null || store.runtime?.state === 'listening'" :color="stage === 'Start' ? 'primary' : 'neutral'" :variant="stage === 'Start' ? 'solid' : 'outline'" @click="start">Start listening</UButton>
      </div>
      <small v-if="!doctor">Start is available once the readiness check has run without a failed check.</small>
    </div>
  </div>

  <details>
    <summary>Advanced prerequisites and doctor results</summary>
    <p v-if="!doctor" class="muted">No readiness check has run yet.</p>
    <ul v-else>
      <li v-for="check in doctor.checks" :key="check.id"><code>{{ check.status }}</code> {{ check.id }} — {{ check.detail }}</li>
    </ul>
  </details>
  </details>
</template>
