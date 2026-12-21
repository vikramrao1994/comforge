<script setup lang="ts">
/**
 * Repository › Capabilities › MCP connections (issue #206 R4 §1). The servers this repository's
 * policy gives a job, each with its state (stale, drifted, a pinned schema that changed), and a
 * side sheet listing the servers each agent client is configured with on this account. Nothing
 * is imported or trusted: the owner picks a server, lists its tools with a handshake confirmed
 * natively, chooses tools, and the server becomes a drafted change saved through the review.
 */
import { computed, nextTick, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import {
  aliasFor,
  CLIENT_NAME,
  compatibilityOf,
  type DiscoveredServer,
  type Discovery,
  type McpClient,
  PROBE_FAILURE,
  type Probe,
  policyServerFrom,
  policyStateOf,
  readDiscovery,
  readProbe,
  refusedTool,
  SCOPE_NAME,
} from "../../mcpConnections.ts";
import { type McpRemoteAuth, mcpOf, setMcpServer } from "../../permissions.ts";
import ChoiceControl from "../../components/ChoiceControl.vue";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useBridge } from "../../store.ts";

const props = defineProps<{ supported: boolean }>();
const repo = useRepositoryDraft();
const bridge = useBridge();
const servers = computed(() => mcpOf(repo.entry.value));
const aliases = computed(() => Object.keys(servers.value));

type Read = { status: "idle" | "loading" | "unsupported" } | { status: "failed"; message: string } | { status: "read"; discovery: Discovery };
const read = ref<Read>({ status: "idle" });
async function discover() {
  const id = repo.identity.value;
  if (!id.ok) return;
  read.value = { status: "loading" };
  try {
    const d = readDiscovery(await bridge.read("mcpServers", { repositoryKey: id.key }));
    read.value = d ? { status: "read", discovery: d } : { status: "failed", message: "The engine's answer could not be read." };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    read.value = e?.code === "usage" ? { status: "unsupported" } : { status: "failed", message: e?.message ?? "The engine did not answer." };
  }
}
watch(
  () => [props.supported, repo.identity.value.ok, aliases.value.length] as const,
  ([ok, idOk, n]) => {
    if (ok && idOk && n > 0 && read.value.status === "idle") void discover();
  },
  { immediate: true },
);
const discovery = computed(() => (read.value.status === "read" ? read.value.discovery : null));

// ── Handshakes: confirmed natively, one server at a time ─────────────────────────────────────
const probes = ref<Record<string, Probe | { failed: string }>>({});
const probing = ref<string | null>(null);
const keyOf = (s: { client?: McpClient; scope?: string; alias: string }) => (s.client ? `${s.client}:${s.scope}:${s.alias}` : `policy:${s.alias}`);
async function probe(target: { alias: string; client?: McpClient; scope?: string }) {
  const id = repo.identity.value;
  if (!id.ok) return;
  const k = keyOf(target);
  probing.value = k;
  try {
    const r = await bridge.control("mcpProbe", {
      repositoryKey: id.key,
      server: target.alias,
      ...(target.client ? { client: target.client, scope: target.scope } : {}),
    });
    const p = readProbe(r.result);
    probes.value = { ...probes.value, [k]: p ?? { failed: "The engine's answer could not be read." } };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    if (e?.code !== "cancelled") probes.value = { ...probes.value, [k]: { failed: e?.message ?? "The handshake did not run." } };
  } finally {
    probing.value = null;
  }
}
const probeOf = (k: string): Probe | undefined => {
  const p = probes.value[k];
  return p && "tools" in p ? p : undefined;
};
const failureOf = (k: string): string | null => {
  const p = probes.value[k];
  if (!p) return null;
  if ("failed" in p) return p.failed;
  return p.ok ? null : PROBE_FAILURE[p.failure ?? "protocol"];
};

// ── The sheet ─────────────────────────────────────────────────────────────────────────────────
const sheet = ref<HTMLDialogElement | null>(null);
const open = ref(false);
let opener: HTMLElement | null = null;
async function openSheet() {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  open.value = true;
  await nextTick();
  sheet.value?.showModal();
  if (read.value.status !== "loading") void discover();
}
function closed() {
  open.value = false;
  picking.value = null;
  opener?.focus();
}
const groups = computed(() => {
  const d = discovery.value;
  if (!d) return [];
  return (Object.keys(CLIENT_NAME) as McpClient[]).map((client) => ({ client, servers: d.servers.filter((s) => s.client === client) }));
});
const picking = ref<DiscoveredServer | null>(null);
const chosen = ref<string[]>([]);
const alias = ref("");
function pick(s: DiscoveredServer) {
  picking.value = s;
  chosen.value = [];
  alias.value = aliasFor(s.alias, aliases.value);
}
const pickedProbe = computed(() => (picking.value ? probeOf(keyOf(picking.value)) : undefined));
// A remote server's sign-in (dispatch 0.8.0, R5): secrets by variable name only.
const authKind = ref<"none" | "bearer" | "oauth">("none");
const bearerName = ref("");
const oauth = ref({ tokenUrl: "", clientId: "", refreshSecret: "" });
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const auth = computed<McpRemoteAuth | null>(() => {
  if (authKind.value === "none") return { kind: "none" };
  if (authKind.value === "bearer") return NAME.test(bearerName.value) ? { kind: "bearer", secret: bearerName.value } : null;
  const o = oauth.value;
  return o.tokenUrl.startsWith("https://") && o.clientId.trim() && NAME.test(o.refreshSecret)
    ? { kind: "oauth", tokenUrl: o.tokenUrl, clientId: o.clientId.trim(), refreshSecret: o.refreshSecret }
    : null;
});
const AUTH_KINDS = [
  { value: "none" as const, label: "None" },
  { value: "bearer" as const, label: "Bearer token" },
  { value: "oauth" as const, label: "OAuth refresh" },
];
const drafted = computed(() =>
  picking.value && pickedProbe.value && auth.value ? policyServerFrom(picking.value, pickedProbe.value, chosen.value, auth.value) : null,
);
const aliasOk = computed(() => /^[a-z][a-z0-9-]{0,31}$/.test(alias.value) && !aliases.value.includes(alias.value));
function draftServer() {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (!d || !key || !drafted.value || !aliasOk.value) return;
  repo.draft.value = setMcpServer(d, key, alias.value, drafted.value);
  sheet.value?.close();
}
function remove(a: string) {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setMcpServer(d, key, a, null);
}
const argsText = (s: DiscoveredServer) => s.args.map((a) => a ?? "‹hidden›").join(" ");
</script>

<template>
  <div class="pref-row mcp-connections">
    <div class="pref-text">
      <span class="pref-label">Use MCP tools</span>
      <span class="pref-description">{{ aliases.length ? "Each server's chosen tools only, behind the dispatcher's proxy, which records every call." : "None: under an enforced policy the agent gets no MCP server." }}</span>
    </div>
    <div class="pref-control">
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-plug" :disabled="!supported" @click="openSheet">Add a server</UButton>
    </div>
  </div>
  <p v-if="!supported" class="pref-row pref-note">Connecting servers here needs the next engine (CLI 0.28.0).</p>

  <ul v-if="aliases.length" class="mcp-servers">
    <li v-for="(sv, a) in servers" :key="a" class="mcp-server">
      <div class="mcp-head">
        <strong>{{ a }}</strong>
        <span class="muted">{{ sv.tools.join(", ") }}</span>
        <span class="spacer" />
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-list-checks" :loading="probing === keyOf({ alias: String(a) })" :disabled="!supported || probing !== null" @click="probe({ alias: String(a) })">Check tools</UButton>
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Remove ${a}`" @click="remove(String(a))" />
      </div>
      <ul class="mcp-states">
        <li v-for="st in policyStateOf(String(a), sv, discovery?.policy.find((p) => p.alias === a), probeOf(keyOf({ alias: String(a) })))" :key="st.text">
          <StatusTag :label="st" /> <span class="muted">{{ st.why }}</span>
        </li>
      </ul>
      <p v-if="failureOf(keyOf({ alias: String(a) }))" class="muted">{{ failureOf(keyOf({ alias: String(a) })) }}</p>
    </li>
  </ul>

  <dialog v-if="open" ref="sheet" class="sheet mcp-sheet" aria-labelledby="mcp-sheet-title" @close="closed" @cancel="closed">
    <div class="sheet-head">
      <h2 id="mcp-sheet-title">Add an MCP server</h2>
      <UButton color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close" @click="sheet?.close()" />
    </div>
    <p class="sheet-note muted">From each agent client's own settings on this account. Read only: nothing is imported or started until you ask.</p>

    <AppNotice v-if="read.status === 'unsupported'">This engine cannot list client servers: it needs CLI 0.28.0.</AppNotice>
    <AppNotice v-else-if="read.status === 'failed'" tone="error">{{ read.message }}</AppNotice>
    <p v-else-if="read.status === 'loading'" class="muted">Reading client settings…</p>

    <template v-if="picking">
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-arrow-left" @click="picking = null">All servers</UButton>
      <h3>{{ picking.alias }} <span class="muted">· {{ CLIENT_NAME[picking.client] }}, {{ SCOPE_NAME[picking.scope] }}</span></h3>
      <p v-if="picking.transport === 'http'" class="muted"><code>{{ picking.url }}</code> · Streamable HTTP, reached by the dispatcher only; the agent never gets its credential.</p>
      <p v-else class="muted"><code>{{ picking.resolvedCommand ?? picking.command }} {{ argsText(picking) }}</code></p>
      <p v-if="picking.envNames.length" class="muted">Needs {{ picking.envNames.join(", ") }}: give values through the dispatcher's environment; values in the client's settings are not used.</p>
      <UButton v-if="!pickedProbe" size="sm" icon="i-lucide-list-checks" :loading="probing === keyOf(picking)" :disabled="probing !== null" @click="probe(picking)">List its tools</UButton>
      <p v-if="failureOf(keyOf(picking))" class="muted">{{ failureOf(keyOf(picking)) }}</p>
      <template v-if="pickedProbe?.ok">
        <p class="pref-label">Choose the tools a job may call</p>
        <ul class="mcp-tools">
          <li v-for="t in pickedProbe.tools" :key="t.name">
            <UCheckbox
              :model-value="chosen.includes(t.name)"
              :disabled="refusedTool(t)"
              :label="t.name"
              @update:model-value="(v: boolean | 'indeterminate') => (chosen = v === true ? [...chosen, t.name] : chosen.filter((x) => x !== t.name))"
            />
            <StatusTag v-if="refusedTool(t)" :label="{ text: 'Destructive · always refused', tone: 'error' }" />
            <StatusTag v-else-if="t.readOnlyHint" :label="{ text: 'Says read-only', tone: 'neutral' }" />
          </li>
        </ul>
        <p class="pref-note">Hints are the server's own word. Each chosen tool is pinned to the schema it listed now: if it changes, the proxy refuses it until you review again.</p>
        <template v-if="picking.transport === 'http'">
          <p id="mcp-auth-label" class="pref-label">How the dispatcher signs in</p>
          <ChoiceControl v-model="authKind" :items="AUTH_KINDS" labelledby="mcp-auth-label" />
          <template v-if="authKind === 'bearer'">
            <label for="mcp-bearer" class="pref-label">Variable holding the token</label>
            <UInput id="mcp-bearer" class="w-full" v-model="bearerName" size="sm" placeholder="NOTES_TOKEN" spellcheck="false" autocomplete="off" />
          </template>
          <template v-if="authKind === 'oauth'">
            <label for="mcp-token-url" class="pref-label">Token endpoint</label>
            <UInput id="mcp-token-url" class="w-full" v-model="oauth.tokenUrl" size="sm" placeholder="https://auth.example/token" spellcheck="false" autocomplete="off" />
            <label for="mcp-client-id" class="pref-label">Client id</label>
            <UInput id="mcp-client-id" class="w-full" v-model="oauth.clientId" size="sm" spellcheck="false" autocomplete="off" />
            <label for="mcp-refresh" class="pref-label">Variable holding the refresh token</label>
            <UInput id="mcp-refresh" class="w-full" v-model="oauth.refreshSecret" size="sm" placeholder="NOTES_REFRESH_TOKEN" spellcheck="false" autocomplete="off" />
          </template>
          <p class="pref-note">Names only: give the value in Environment. It stays with the dispatcher and is sent only to this server. The server's tools are its own: a successful call says nothing about whether its answer is right.</p>
        </template>
        <label for="mcp-alias" class="pref-label">Name in this policy</label>
        <UInput id="mcp-alias" v-model="alias" size="sm" spellcheck="false" autocomplete="off" />
        <p v-if="!aliasOk" class="muted">Lower-case letters, digits and dashes, starting with a letter, not already used.</p>
        <div class="bar">
          <UButton size="sm" :disabled="!drafted || !aliasOk" @click="draftServer">Draft this server</UButton>
          <span class="muted">{{ chosen.length }} tool{{ chosen.length === 1 ? "" : "s" }} · saved with your other changes</span>
        </div>
      </template>
    </template>

    <template v-else-if="discovery">
      <section v-for="g in groups" :key="g.client" class="mcp-group" :aria-label="CLIENT_NAME[g.client]">
        <h3>{{ CLIENT_NAME[g.client] }}</h3>
        <p v-if="g.servers.length === 0" class="muted">No server configured.</p>
        <ul class="mcp-found">
          <li v-for="s in g.servers" :key="keyOf(s)">
            <div class="mcp-head">
              <strong>{{ s.alias }}</strong>
              <span class="muted">{{ SCOPE_NAME[s.scope] }}<template v-if="!s.enabled"> · disabled</template><template v-if="s.host"> · {{ s.host }}</template></span>
              <span class="spacer" />
              <StatusTag :label="compatibilityOf(s)" />
            </div>
            <p class="muted">{{ compatibilityOf(s).why }}</p>
            <UButton v-if="s.compatibility.ok && !s.inPolicy" size="xs" color="neutral" variant="outline" @click="pick(s)">Choose tools</UButton>
          </li>
        </ul>
      </section>
      <p v-if="discovery.unreadable.length" class="muted">Could not read: {{ discovery.unreadable.join(", ") }}.</p>
    </template>
  </dialog>
</template>

<style scoped>
.mcp-servers, .mcp-states, .mcp-found, .mcp-tools { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--desk-space-1); }
.mcp-server { padding: var(--desk-space-2) var(--desk-space-3); border-top: 1px solid var(--ui-border); display: grid; gap: var(--desk-space-1); }
.mcp-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--desk-space-1); }
.mcp-head .spacer { flex: 1; }
.mcp-states li, .mcp-tools li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--desk-space-1); }
.mcp-group { margin-block: var(--desk-space-3); }
.mcp-found > li { display: grid; gap: var(--desk-space-1); padding-block: var(--desk-space-1); justify-items: start; }
.mcp-found .mcp-head { justify-self: stretch; }
</style>
