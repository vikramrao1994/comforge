<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import EmptyState from "../components/EmptyState.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StatusTag from "../components/StatusTag.vue";
import type { Label } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { Onboarding, RepositoryHandle } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
interface Row {
  key: string | null;
  handle: RepositoryHandle | null;
  name: string;
  onboarding: Onboarding | null;
  problem: string | null;
}
const rows = ref<Row[]>([]);
const loading = ref(false);
const entries = computed(() => Object.entries(store.config?.config?.repositories ?? {}));


function label(row: Row): Label {
  if (row.problem) return { text: "Folder unavailable", tone: "error" };
  switch (row.onboarding?.state) {
    case "ready-governed":
      return { text: "Governed · ready", tone: "ok" };
    case "ready-read-only":
      return { text: "Ready · a blocker remains", tone: "warn" };
    case "awaiting-owner-authorization":
      return { text: "Awaiting owner authorization", tone: "warn" };
    case "awaiting-trusted-baseline":
      return { text: "Awaiting baseline", tone: "warn" };
    case "local-plan":
      return { text: "Local changes · not committed", tone: "warn" };
    case "uninitialized":
      return { text: "Setup needed", tone: "warn" };
    case undefined:
      return { text: "Checking…", tone: "neutral" };
    default:
      return { text: row.onboarding?.state ?? "Unknown", tone: "neutral" };
  }
}
const summary = (row: Row) => {
  const r = row.onboarding?.repository;
  if (!r) return row.problem ?? "";
  const branch = r.defaultBranch ? `${r.defaultBranch}${r.branchStatus === "inferred" ? " (inferred)" : ""}` : "branch unknown";
  return [r.languages.join(", ") || "no language detected", r.layout === "monorepo" ? "monorepo" : null, branch].filter(Boolean).join(" · ");
};

async function describe(row: Row) {
  if (!row.handle) return;
  try {
    // Offline and read-only: nothing in the repository is run, installed or changed.
    const doctor = await bridge.repositoryRead<{ onboarding: Onboarding }>(row.handle.handle, "repositoryDoctor", { offline: true });
    row.onboarding = doctor.onboarding;
  } catch (error) {
    row.problem = (error as { message?: string }).message ?? "could not be read";
  }
}
async function load() {
  loading.value = true;
  const next: Row[] = [];
  for (const [key, entry] of entries.value) {
    const row: Row = { key, handle: null, name: entry.repository, onboarding: null, problem: null };
    try {
      row.handle = await bridge.repositoryOpen(key);
    } catch (error) {
      row.problem = (error as { message?: string }).message ?? "could not be opened";
    }
    next.push(row);
  }
  rows.value = next;
  loading.value = false;
  await Promise.all(rows.value.map(describe));
}
onMounted(load);

async function add() {
  const handle = await store.run("pick", () => bridge.repositoryPick());
  if (handle) store.go({ name: "repository", handle: handle.handle });
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Repositories</h1>
      <p class="lead">Each repository's Comforge setup and this computer's dispatcher settings for it.</p>
    </div>
    <UButton :disabled="store.busy !== null" @click="add">Add repository…</UButton>
  </div>
  <section aria-label="Repositories">
    <SkeletonRows v-if="loading" :rows="Math.max(1, entries.length)" label="Reading the repositories…" />
    <div v-else-if="rows.length === 0" class="rows">
      <EmptyState title="No repository yet" body="Add one to set up Comforge in it and let the dispatcher work on it." icon="i-lucide-folder-git-2" />
    </div>
    <div v-else class="rows">
      <div v-for="row in rows" :key="row.key ?? row.name" class="job-row">
        <div class="who"><span class="ref">{{ row.name }}</span></div>
        <div class="what">{{ summary(row) }}</div>
        <div class="end">
          <StatusTag :label="label(row)" />
          <UButton v-if="row.key" :color="row.onboarding?.state === 'uninitialized' ? 'primary' : 'neutral'" :variant="row.onboarding?.state === 'uninitialized' ? 'solid' : 'outline'" :aria-label="`${row.onboarding?.state === 'uninitialized' ? 'Set up Comforge' : 'Open'}: ${row.name}`" @click="store.go({ name: 'repository', repositoryKey: row.key })">
            {{ row.onboarding?.state === "uninitialized" ? "Set up Comforge" : row.onboarding?.state === "local-plan" || row.onboarding?.state === "awaiting-trusted-baseline" ? "Review changes" : "Open" }}
          </UButton>
        </div>
      </div>
    </div>
  </section>
  <details>
    <summary>Repository detection details</summary>
    <ul>
      <li v-for="row in rows" :key="row.key ?? row.name">
        <strong>{{ row.name }}</strong>: <code>{{ row.handle?.path ?? "unavailable" }}</code> · head <code>{{ row.handle?.head?.slice(0, 12) ?? "?" }}</code>
        <template v-if="row.onboarding?.repository.ambiguity?.length"> · {{ row.onboarding.repository.ambiguity.join("; ") }}</template>
      </li>
    </ul>
  </details>
</template>
