<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, ref } from "vue";
import StatusTag from "../components/StatusTag.vue";
import { addRepository, setDefaultAgent } from "../draft.ts";
import type { Label } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DoctorResult, RepositoryHandle } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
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

async function checkGithub() {
  github.value = await bridge.githubIdentity();
}
async function readiness() {
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor"));
}
onMounted(async () => {
  await checkGithub();
  if (store.configured) await readiness();
});

async function choose() {
  picked.value = await store.run("pick", () => bridge.repositoryPick());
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
  <h1 tabindex="-1">Set up your dispatcher</h1>
  <p>Connect a repository and choose how jobs may run. You can come back to any step.</p>

  <div class="panel list">
    <div>
      <div class="row">
        <h2>1. GitHub account</h2>
        <StatusTag :label="github ? tag(github.connected, 'Not connected') : { text: 'Checking…', tone: 'neutral' }" />
      </div>
      <p v-if="github?.connected">Signed in as <strong>{{ github.login }}</strong>, through the GitHub CLI on this computer. This app never sees or stores your GitHub credential.</p>
      <template v-else-if="github">
        <p>{{ github.remedy }}</p>
        <UButton color="neutral" variant="outline" @click="checkGithub">Check again</UButton>
      </template>
    </div>

    <div>
      <div class="row">
        <h2>2. Repository and workspace</h2>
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
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="choose">Choose a repository folder…</UButton>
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
          <UButton :disabled="!picked.repository || store.busy !== null" @click="addRoute">Add this repository…</UButton>
          <UButton color="neutral" variant="outline" @click="picked = null">Dismiss</UButton>
        </div>
        <small v-if="!picked.repository">Only a repository with a GitHub remote can be dispatched.</small>
      </AppNotice>
    </div>

    <div>
      <div class="row">
        <h2>3. Coding agent</h2>
        <StatusTag :label="agentCheck ? (agentCheck.status === 'pass' ? { text: 'Ready', tone: 'ok' } : { text: 'Not ready', tone: 'warn' }) : tag(false)" />
      </div>
      <label for="agent">Agent installed and signed in on this computer</label>
      <USelect id="agent" v-model="agent" :items="AGENTS" value-key="id" label-key="name" class="w-full" />
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="!store.configured || store.busy !== null || agent === configuredAgent" @click="saveAgent">Use this agent…</UButton>
      </div>
      <p v-if="agentCheck && agentCheck.status !== 'pass'">
        {{ agentCheck.detail }}<br />
        <small>Sign in with the agent's own command in a terminal (<code>{{ AGENTS.find((a) => a.id === configuredAgent)?.signIn }}</code>), then run the readiness check. This app never asks for a password or an API key for an agent.</small>
      </p>
    </div>

    <div>
      <h2>4. Review and start</h2>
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
        <UButton :disabled="!doctor || failed.length > 0 || store.busy !== null || store.runtime?.state === 'listening'" @click="start">Start listening…</UButton>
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
</template>
