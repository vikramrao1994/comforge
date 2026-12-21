<script lang="ts">
import { ref as shared } from "vue";
/**
 * Whether the viewer's list and details are open: kept for this window's session. A narrow window
 * starts with the file alone, since there the list lies over it.
 */
const NARROW = "(max-width: 60rem)";
const narrow = () => typeof matchMedia === "function" && matchMedia(NARROW).matches;
const listOpen = shared(!narrow());
const detailsOpen = shared(false);
</script>

<script setup lang="ts">
/**
 * A job's files (issue #208 R1 §1): the specification issue's and the pull request's artifacts,
 * read when this panel opens (`artifacts list`; nothing is downloaded), filtered by kind and
 * name, as a list or a gallery, each opened in the viewer. A thumbnail is read only in the
 * gallery, only for a small image, one at a time. What a file is worth stays visible on its row:
 * a trusted manifest is not verified bytes, and verified bytes are not safe content.
 */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { createTransfers, entryKey, type Progress } from "../artifactTransfer.ts";
import {
  type ArtifactEntry,
  bytesLabel,
  type Category,
  CATEGORY_LABELS,
  entriesOf,
  imageAddress,
  KIND_GLYPHS,
  type Listing,
} from "../artifacts.ts";
import { isNativeError } from "../bridge.ts";
import { useFeedback } from "../feedback.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import ArtifactViewer from "./ArtifactViewer.vue";
import ChoiceControl from "./ChoiceControl.vue";
import EmptyState from "./EmptyState.vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ job: JobSummary }>();
const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();
const uid = useId();
const key = computed(() => Object.entries(store.config?.config?.repositories ?? {}).find(([, r]) => r.repository === props.job.repository)?.[0] ?? null);

const loading = ref(false);
const entries = ref<ArtifactEntry[] | null>(null);
const problems = ref<string[]>([]);
const query = ref("");
const category = ref<Category | "all">("all");
const layout = ref<"list" | "gallery">("list");
const open = ref<string | null>(null);
const saving = ref<Progress | null>(null);
const transfers = createTransfers(bridge);
let handle: string | null = null;
let listing = 0;

const message = (e: unknown) => (isNativeError(e) ? e.message : String(e));
async function load() {
  if (!key.value) return;
  const mine = ++listing;
  loading.value = true;
  problems.value = [];
  try {
    handle = (await bridge.repositoryOpen(key.value)).handle;
    const reads: Promise<ArtifactEntry[]>[] = [];
    const problemsNow: string[] = [];
    if (props.job.issue)
      reads.push(
        bridge
          .repositoryRead<Listing>(handle, "artifactsList", { issue: props.job.issue })
          .then((l) => entriesOf(l, "issue", props.job.issue as number))
          .catch((e) => {
            problemsNow.push(`Issue #${props.job.issue}: ${message(e)}`);
            return [];
          }),
      );
    if (props.job.pullRequest)
      reads.push(
        bridge
          .repositoryRead<Listing>(handle, "artifactsListPull", { pr: props.job.pullRequest })
          .then((l) => entriesOf(l, "pull", props.job.pullRequest as number))
          .catch((e) => {
            problemsNow.push(`Pull request #${props.job.pullRequest}: ${message(e)}`);
            return [];
          }),
      );
    const all = (await Promise.all(reads)).flat();
    if (mine !== listing) return;
    // Only what this listing still authorizes stays in memory (revoked, expired or gone: forgotten).
    transfers.retain(all);
    entries.value = all;
    problems.value = problemsNow;
  } catch (e) {
    if (mine === listing) problems.value = [message(e)];
  } finally {
    if (mine === listing) loading.value = false;
  }
}
onMounted(load);

const counts = computed(() => {
  const c = new Map<Category, number>();
  for (const e of entries.value ?? []) c.set(e.category, (c.get(e.category) ?? 0) + 1);
  return c;
});
const filters = computed(() => [
  { value: "all" as const, label: `All ${entries.value?.length ?? 0}` },
  ...(Object.keys(CATEGORY_LABELS) as Category[]).filter((c) => counts.value.get(c)).map((c) => ({ value: c, label: `${CATEGORY_LABELS[c]} ${counts.value.get(c)}` })),
]);
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return (entries.value ?? []).filter((e) => (category.value === "all" || e.category === category.value) && (!q || e.filename.toLowerCase().includes(q)));
});
const source = (e: ArtifactEntry) => {
  const where = e.target.kind === "issue" ? `#${e.target.number}` : `PR #${e.target.number}`;
  return [where, e.manifest?.commit ? e.manifest.commit.slice(0, 7) : null, e.manifest ? bytesLabel(e.manifest.bytes) : null].filter(Boolean).join(" · ");
};

const read = (e: ArtifactEntry, progress: (p: Progress) => void) => {
  thumbRun += 1;
  return handle ? transfers.read(handle, e, progress) : Promise.resolve({ ok: false as const, code: "not-read", message: "the repository was not opened" });
};
// In a narrow window one of the two is open at a time.
watch(listOpen, (now) => {
  if (now && narrow()) detailsOpen.value = false;
});
watch(detailsOpen, (now) => {
  if (now && narrow()) listOpen.value = false;
});
function showFile(key: string) {
  open.value = key;
  if (narrow()) listOpen.value = false;
}
function closeViewer() {
  open.value = null;
  saving.value = null;
  transfers.releaseAll();
  void thumbnails();
}
onBeforeUnmount(() => transfers.releaseAll());

// Gallery thumbnails: small images only, one read at a time, dropped when the panel changes.
const THUMB_MAX = 1024 * 1024;
const thumbs = ref<Record<string, string>>({});
let thumbRun = 0;
async function thumbnails() {
  const mine = ++thumbRun;
  if (layout.value !== "gallery" || !handle || open.value) return;
  const wanted = shown.value.filter((e) => e.preview === "image" && e.trust.fetchable && (e.manifest?.bytes ?? Infinity) <= THUMB_MAX && !thumbs.value[entryKey(e)]).slice(0, 12);
  for (const e of wanted) {
    const r = await transfers.read(handle, e);
    if (mine !== thumbRun) return;
    if (r.ok && e.manifest) thumbs.value = { ...thumbs.value, [entryKey(e)]: imageAddress(r.bytes, e.manifest.mime) };
  }
}
watch([layout, shown], thumbnails);

async function save(e: ArtifactEntry) {
  if (!handle || saving.value) return;
  const r = await transfers.save(handle, e, (p) => {
    saving.value = p;
  });
  saving.value = null;
  if (r.ok) feedback.notify({ tone: "ok", title: `Saved ${e.filename}`, detail: `${bytesLabel(r.bytes)}, checked again as it was written.` });
  else if (r.code !== "cancelled") feedback.notify({ tone: "error", title: `${e.filename} was not saved`, detail: r.message });
}
function openSource(e: ArtifactEntry) {
  void bridge.openLink(e.target.kind === "issue" ? "issue" : "pull", props.job.repository, e.target.number).catch(store.fail);
}
const LAYOUTS: { value: "list" | "gallery"; label: string }[] = [
  { value: "list", label: "List" },
  { value: "gallery", label: "Gallery" },
];
</script>

<template>
  <div class="artifacts" :aria-busy="loading">
    <div class="artifacts-tools">
      <UInput v-model="query" icon="i-lucide-search" size="sm" placeholder="Filter by name" aria-label="Filter files by name" class="artifacts-search" />
      <span :id="`${uid}-layout`" class="sr-only">Show files as</span>
      <ChoiceControl v-model="layout" :items="LAYOUTS" :labelledby="`${uid}-layout`" />
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-refresh-cw" :loading="loading" :disabled="!key" aria-label="Read the files again" title="Read the files again" @click="load" />
    </div>
    <div v-if="entries?.length" class="chips" role="group" aria-label="Kind of file">
      <UButton
        v-for="f in filters"
        :key="f.value"
        size="xs"
        :color="category === f.value ? 'primary' : 'neutral'"
        :variant="category === f.value ? 'soft' : 'outline'"
        class="chip"
        :aria-pressed="category === f.value"
        @click="category = f.value"
      >{{ f.label }}</UButton>
    </div>
    <p v-if="!key" class="muted">This repository is not in the dispatch configuration: its files are not read here.</p>
    <ul v-if="problems.length" class="field-error" role="alert">
      <li v-for="p in problems" :key="p">{{ p }}</li>
    </ul>
    <p v-if="loading && !entries" class="muted" role="status">Reading the issue's and the pull request's files…</p>
    <EmptyState v-else-if="entries && entries.length === 0 && !problems.length" title="No files" :body="`Nothing is attached to #${job.issue}${job.pullRequest ? ` or PR #${job.pullRequest}` : ''}.`" icon="i-lucide-folder-open" />
    <p v-else-if="entries && shown.length === 0" class="muted">No file matches.</p>

    <ul v-if="shown.length" class="artifact-list" :data-layout="layout" :aria-label="`Files, ${shown.length}`">
      <li v-for="e in shown" :key="entryKey(e)" class="artifact-row" :data-trust="e.trust.state" :data-selected="open === entryKey(e) || undefined">
        <span class="artifact-thumb" aria-hidden="true">
          <img v-if="layout === 'gallery' && thumbs[entryKey(e)]" :src="thumbs[entryKey(e)]" alt="" />
          <UIcon v-else :name="KIND_GLYPHS[e.kind]" />
        </span>
        <span class="artifact-name">
          <UButton variant="link" color="neutral" class="px-0 truncate" :aria-label="`Open ${e.filename}`" @click="open = entryKey(e)">{{ e.filename }}</UButton>
          <small class="muted">{{ CATEGORY_LABELS[e.category] }} · {{ source(e) }}</small>
        </span>
        <StatusTag :label="e.trust.label" />
      </li>
    </ul>
    <ArtifactViewer v-model:list-open="listOpen" v-model:details-open="detailsOpen" :entries="entries ?? []" :open="open" :saving="saving" :read="read" @close="closeViewer" @show="showFile" @cancel="transfers.cancel()" @save="save" @open-source="openSource" />
  </div>
</template>
