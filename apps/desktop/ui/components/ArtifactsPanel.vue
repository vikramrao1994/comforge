<script lang="ts">
import { ArtifactCache } from "../artifacts.ts";
/** Fetched bytes for this window's session, shared by every panel; never written to disk. */
const cache = new ArtifactCache();
</script>

<script setup lang="ts">
/**
 * A job's files (issue #208 R1 §1): the specification issue's and the pull request's artifacts,
 * read when this panel opens (`artifacts list`; nothing is downloaded), filtered by kind and
 * name, as a list or a gallery, each opened in the viewer. A thumbnail is read only in the
 * gallery, only for a small image, one at a time. What a file is worth stays visible on its row:
 * a trusted manifest is not verified bytes, and verified bytes are not safe content.
 */
import { computed, onMounted, ref, useId, watch } from "vue";
import {
  type ArtifactEntry,
  bytesLabel,
  type Category,
  CATEGORY_LABELS,
  entriesOf,
  fromBase64,
  imageAddress,
  type Listing,
  verifyBytes,
} from "../artifacts.ts";
import { isNativeError } from "../bridge.ts";
import { useFeedback } from "../feedback.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import ArtifactViewer, { type Fetched } from "./ArtifactViewer.vue";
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
const open = ref<number | null>(null);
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
    cache.retain(all);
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
watch(shown, (now) => {
  if (open.value !== null && open.value >= now.length) open.value = now.length ? now.length - 1 : null;
});

const GLYPH: Record<string, string> = {
  image: "i-lucide-image",
  svg: "i-lucide-file-code",
  markdown: "i-lucide-file-text",
  html: "i-lucide-file-code",
  json: "i-lucide-file-json",
  diff: "i-lucide-file-diff",
  log: "i-lucide-scroll-text",
  text: "i-lucide-file-text",
  pdf: "i-lucide-file",
  video: "i-lucide-file-video",
  binary: "i-lucide-file-archive",
};
const source = (e: ArtifactEntry) => {
  const where = e.target.kind === "issue" ? `#${e.target.number}` : `PR #${e.target.number}`;
  return [where, e.manifest?.commit ? e.manifest.commit.slice(0, 7) : null, e.manifest ? bytesLabel(e.manifest.bytes) : null].filter(Boolean).join(" · ");
};

/** Verified bytes of one file: from memory, or read and checked here first. */
async function fetchEntry(e: ArtifactEntry): Promise<Fetched> {
  if (!handle || !e.manifest) return { ok: false, message: "no manifest to verify against" };
  const kept = cache.get(e);
  if (kept) return { ok: true, bytes: kept };
  try {
    const r = await bridge.repositoryRead<{ base64?: string }>(handle, "artifactsGet", { target: e.target.kind, number: e.target.number, id: e.manifest.id });
    const bytes = fromBase64(r.base64 ?? "");
    const check = await verifyBytes(bytes, e.manifest);
    if (!check.ok) return { ok: false, message: check.message };
    cache.put(e, bytes);
    return { ok: true, bytes };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

// Gallery thumbnails: small images only, one read at a time, dropped when the panel changes.
const THUMB_MAX = 1024 * 1024;
const thumbs = ref<Record<string, string>>({});
let thumbRun = 0;
watch(
  [layout, shown],
  async () => {
    const mine = ++thumbRun;
    if (layout.value !== "gallery") return;
    const wanted = shown.value.filter((e) => e.preview === "image" && e.trust.fetchable && (e.manifest?.bytes ?? Infinity) <= THUMB_MAX && !thumbs.value[e.key]).slice(0, 12);
    for (const e of wanted) {
      const r = await fetchEntry(e);
      if (mine !== thumbRun) return;
      if (r.ok && e.manifest) thumbs.value = { ...thumbs.value, [e.key]: imageAddress(r.bytes, e.manifest.mime) };
    }
  },
  { immediate: true },
);

async function save(e: ArtifactEntry) {
  if (!handle || !e.manifest) return;
  try {
    const r = await bridge.artifactSave(handle, e.target.kind, e.target.number, e.manifest.id, e.filename);
    feedback.notify({ tone: "ok", title: `Saved ${e.filename}`, detail: `${bytesLabel(r.bytes)}, its digest checked again before writing.` });
  } catch (err) {
    if (isNativeError(err) && err.code === "cancelled") return;
    feedback.notify({ tone: "error", title: `${e.filename} was not saved`, detail: message(err) });
  }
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
      <li v-for="(e, i) in shown" :key="`${e.target.kind}:${e.key}`" class="artifact-row" :data-trust="e.trust.state" :data-selected="open === i || undefined">
        <span class="artifact-thumb" aria-hidden="true">
          <img v-if="layout === 'gallery' && thumbs[e.key]" :src="thumbs[e.key]" alt="" />
          <UIcon v-else :name="GLYPH[e.kind] ?? 'i-lucide-file'" />
        </span>
        <span class="artifact-name">
          <UButton variant="link" color="neutral" class="px-0 truncate" :aria-label="`Open ${e.filename}`" @click="open = i">{{ e.filename }}</UButton>
          <small class="muted">{{ CATEGORY_LABELS[e.category] }} · {{ source(e) }}</small>
        </span>
        <StatusTag :label="e.trust.label" />
      </li>
    </ul>
    <small v-if="entries?.length" class="muted">A trusted manifest says who published a file; the viewer checks its bytes before showing them, and shows HTML and SVG only as text.</small>

    <ArtifactViewer :entries="shown" :index="open" :repository="job.repository" :fetch="fetchEntry" @close="open = null" @move="(i) => (open = i)" @save="save" @open-source="openSource" />
  </div>
</template>
