<script setup lang="ts">
/**
 * Repositories (issue #201): one compact row per configured repository, with its readiness and
 * one next step. What was read before is shown at once with when it was read; a description older
 * than a minute is read again in the background, one repository at a time (store.ts), so the
 * window never waits on a repository it already knows. Local paths, heads and detection notes are
 * under Advanced; a blocked or unknown state is never hidden there.
 */
import { computed, onMounted, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import IconAction from "../components/IconAction.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StatusTag from "../components/StatusTag.vue";
import { clockTime } from "../model.ts";
import { readiness } from "../presentation.ts";
import { type RepositoryEntry, useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";

const store = useDispatcher();
const workspace = useWorkspace();
const keys = computed(() => Object.keys(store.config?.config?.repositories ?? {}));
const rows = computed<RepositoryEntry[]>(() => keys.value.map((k) => store.repositories[k]).filter((r): r is RepositoryEntry => Boolean(r)));
const checking = computed(() => rows.value.some((r) => r.checking));
const readAt = computed(() => {
  const times = rows.value.map((r) => r.readAt).filter((t): t is number => t !== null);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
});
onMounted(() => {
  void store.describeRepositories();
  void workspace.loadLocal(true);
});
// The configuration may arrive (or change) after the screen opened: describe what it adds.
watch(keys, () => void store.describeRepositories());

const summary = (row: RepositoryEntry) => {
  const r = row.onboarding?.repository;
  if (!r) return row.problem ?? "";
  const branch = r.defaultBranch ? `${r.defaultBranch}${r.branchStatus === "inferred" ? " (inferred)" : ""}` : "base branch unknown";
  return [r.languages.join(", ") || "no language detected", r.layout === "monorepo" ? "monorepo" : null, branch].filter(Boolean).join(" · ");
};

/** The first repository that waits for a step has the solid button; with none, adding one has. */
const lead = computed(() => rows.value.find((r) => readiness(r.onboarding, r.problem).action.primary)?.key ?? null);
async function add() {
  const picked = await workspace.choose();
  if (!picked) return;
  // A folder the dispatcher already routes is opened as that repository.
  const routed = Object.entries(store.config?.config?.repositories ?? {}).find(([, r]) => r.checkout === picked.path);
  store.go(routed ? { name: "repository", repositoryKey: routed[0] } : { name: "repository", handle: picked.handle });
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Repositories</h1>
      <p class="lead">
        {{ keys.length }} routed to the dispatcher<template v-if="workspace.unrouted.length"> · {{ workspace.unrouted.length }} local</template><template v-if="readAt"> · read {{ clockTime(readAt) }}</template><template v-if="checking"> · checking…</template>
      </p>
    </div>
    <div class="bar">
      <IconAction action="refresh" label="Read every repository again" :pending="checking" @click="store.describeRepositories(true)" />
      <UButton :color="lead ? 'neutral' : 'primary'" :variant="lead ? 'outline' : 'solid'" :disabled="store.busy !== null" icon="i-lucide-folder-open" @click="add">Add repository</UButton>
    </div>
  </div>
  <section aria-label="Repositories">
    <SkeletonRows v-if="keys.length > 0 && rows.length === 0" :rows="keys.length" label="Reading the repositories…" />
    <div v-else-if="keys.length === 0 && workspace.local && !workspace.unrouted.length" class="rows">
      <EmptyState title="No repository yet" body="Choose the folder of one on this computer. Nothing in it is run or changed, and no account is needed to audit it." icon="i-lucide-folder-git-2" />
    </div>
    <div v-else-if="keys.length" class="rows">
      <div v-for="row in rows" :key="row.key" class="job-row repo-row">
        <div class="who"><span class="ref">{{ row.name }}</span></div>
        <div class="what">{{ summary(row) || readiness(row.onboarding, row.problem).detail }}</div>
        <div class="end">
          <StatusTag :label="readiness(row.onboarding, row.problem).label" />
          <UButton
            size="sm"
            :color="lead === row.key ? 'primary' : 'neutral'"
            :variant="lead === row.key ? 'solid' : 'outline'"
            :aria-label="`${readiness(row.onboarding, row.problem).action.label}: ${row.name}`"
            @click="store.go({ name: 'repository', repositoryKey: row.key, query: readiness(row.onboarding, row.problem).action.tab })"
          >
            {{ readiness(row.onboarding, row.problem).action.label }}
          </UButton>
        </div>
      </div>
    </div>
  </section>
  <section v-if="workspace.unrouted.length" aria-labelledby="local-repositories">
    <h2 id="local-repositories">On this computer</h2>
    <div class="rows">
      <div v-for="l in workspace.unrouted" :key="l.handle" class="job-row repo-row">
        <div class="who"><span class="ref">{{ localName(l) }}</span></div>
        <div class="what">{{ l.branch ?? "no branch" }} · {{ l.head?.slice(0, 7) ?? "no commit" }} · not routed to the dispatcher</div>
        <div class="end">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="`Take ${localName(l)} off this list`" title="Take off this list. The folder stays as it is." @click="workspace.forget(l.handle)" />
          <UButton size="sm" color="neutral" variant="outline" :aria-label="`Open: ${localName(l)}`" @click="store.go({ name: 'repository', handle: l.handle })">Open</UButton>
        </div>
      </div>
    </div>
  </section>
  <details v-if="rows.length">
    <summary>Advanced: local paths and detection</summary>
    <dl class="facts">
      <template v-for="row in rows" :key="row.key">
        <dt>{{ row.name }}</dt>
        <dd>
          <code>{{ row.handle?.path || "unavailable" }}</code> · head <code>{{ row.handle?.head?.slice(0, 12) ?? "?" }}</code><template v-if="row.readAt"> · read {{ clockTime(new Date(row.readAt).toISOString()) }}</template>
          <template v-if="row.onboarding?.repository.ambiguity?.length"> · {{ row.onboarding.repository.ambiguity.join("; ") }}</template>
        </dd>
      </template>
    </dl>
  </details>
</template>
