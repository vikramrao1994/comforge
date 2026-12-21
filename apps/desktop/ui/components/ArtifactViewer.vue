<script setup lang="ts">
/**
 * One artifact at a time (issue #208 R1 §1), in a native modal <dialog>: focus stays inside,
 * Escape closes, focus returns to the row that opened it. The bytes are asked for only when a
 * file is shown, only for a type this window previews and only below the size bound; an answer
 * that arrives after the person moved on is dropped. Bytes are drawn only after this window
 * checked them against the manifest (ui/artifacts.ts). Nothing is rendered as a page: HTML is an
 * inert outline or its source, SVG its source; a PDF, a video or an archive is saved or opened on
 * GitHub, never run here.
 */
import { computed, nextTick, ref, watch } from "vue";
import {
  type ArtifactEntry,
  bytesLabel,
  CATEGORY_LABELS,
  decodeText,
  htmlOutline,
  imageAddress,
  jsonText,
  MAX_PREVIEW_BYTES,
} from "../artifacts.ts";
import { shortTime } from "../model.ts";
import ChoiceControl from "./ChoiceControl.vue";
import MarkdownView from "./MarkdownView.vue";
import StatusTag from "./StatusTag.vue";

export type Fetched = { ok: true; bytes: Uint8Array } | { ok: false; message: string };

const props = defineProps<{
  entries: ArtifactEntry[];
  index: number | null;
  repository: string;
  fetch: (entry: ArtifactEntry) => Promise<Fetched>;
}>();
const emit = defineEmits<{ close: []; move: [index: number]; save: [entry: ArtifactEntry]; openSource: [entry: ArtifactEntry] }>();

const dialog = ref<HTMLDialogElement | null>(null);
let opener: HTMLElement | null = null;
const entry = computed(() => (props.index === null ? null : (props.entries[props.index] ?? null)));

type Phase = "loading" | "ready" | "refused" | "withheld" | "unsupported" | "too-large" | "cancelled";
const phase = ref<Phase>("loading");
const problem = ref<string | null>(null);
const bytes = ref<Uint8Array | null>(null);
const htmlMode = ref<"outline" | "source">("outline");
const zoom = ref<"fit" | "1" | "2" | "4">("fit");
const natural = ref(0);
let generation = 0;

async function show(e: ArtifactEntry | null) {
  const mine = ++generation;
  bytes.value = null;
  problem.value = null;
  zoom.value = "fit";
  htmlMode.value = "outline";
  if (!e) return;
  if (!e.trust.fetchable) return void (phase.value = "withheld");
  if (e.preview === "none") return void (phase.value = "unsupported");
  if ((e.manifest?.bytes ?? 0) > MAX_PREVIEW_BYTES) return void (phase.value = "too-large");
  phase.value = "loading";
  const r = await props.fetch(e);
  if (mine !== generation) return;
  if (r.ok) {
    bytes.value = r.bytes;
    phase.value = "ready";
  } else {
    problem.value = r.message;
    phase.value = "refused";
  }
}
function cancel() {
  generation += 1;
  phase.value = "cancelled";
}

watch(
  () => props.index,
  async (now, before) => {
    await nextTick();
    if (!dialog.value) return;
    if (now !== null && !dialog.value.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.value.showModal();
    }
    if (now === null && dialog.value.open) dialog.value.close();
    if (now !== before) void show(entry.value);
  },
);
// A newer listing replaced the entry under the same index (a refresh): show it again.
watch(
  () => entry.value?.key && `${entry.value.key}:${entry.value.trust.state}`,
  (now, before) => {
    if (props.index !== null && before !== undefined && now !== before) void show(entry.value);
  },
);
function closed() {
  generation += 1;
  emit("close");
  opener?.focus();
}
const go = (step: number) => {
  if (props.index === null || props.entries.length === 0) return;
  emit("move", (props.index + step + props.entries.length) % props.entries.length);
};
function onKey(event: KeyboardEvent) {
  const typing = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
  // A control that handled the key itself (a segmented choice's arrows) keeps it.
  if (typing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "ArrowRight") go(1);
  else if (event.key === "ArrowLeft") go(-1);
  else if (entry.value?.preview === "image" && phase.value === "ready") {
    const steps = ["fit", "1", "2", "4"] as const;
    const at = steps.indexOf(zoom.value);
    if (event.key === "+" || event.key === "=") zoom.value = steps[Math.min(steps.length - 1, at + 1)] as typeof zoom.value;
    else if (event.key === "-") zoom.value = steps[Math.max(0, at - 1)] as typeof zoom.value;
    else if (event.key === "0") zoom.value = "fit";
    else return;
  } else return;
  event.preventDefault();
}

// What the verified bytes are shown as. Each computed only for its own preview.
const text = computed(() => (bytes.value && entry.value && entry.value.preview !== "image" ? decodeText(bytes.value) : ""));
const LIMIT = 200_000;
const shownText = computed(() => (text.value.length > LIMIT ? text.value.slice(0, LIMIT) : text.value));
const json = computed(() => (entry.value?.preview === "json" ? jsonText(shownText.value) : null));
const outline = computed(() => (entry.value?.preview === "html" && htmlMode.value === "outline" ? htmlOutline(shownText.value) : []));
const image = computed(() => (bytes.value && entry.value?.preview === "image" && entry.value.manifest ? imageAddress(bytes.value, entry.value.manifest.mime) : null));
const width = computed(() => (zoom.value === "fit" || !natural.value ? undefined : natural.value * Number(zoom.value)));

const verification = computed(() => {
  if (!entry.value) return null;
  if (entry.value.unmanaged) return { text: "No manifest · not verified", tone: "warn" as const };
  if (phase.value === "ready") return { text: "Bytes match the manifest", tone: "ok" as const };
  if (phase.value === "refused") return { text: "Not shown: the bytes did not check out", tone: "error" as const };
  return { text: "Not checked yet", tone: "neutral" as const };
});
const facts = computed(() => {
  const e = entry.value;
  const m = e?.manifest;
  if (!e) return [];
  const where = e.target.kind === "issue" ? `Issue #${e.target.number}` : `Pull request #${e.target.number}`;
  return [
    ["Source", where],
    ...(m
      ? [
          ["Purpose", `${m.purpose} · ${CATEGORY_LABELS[e.category]}`],
          ["Commit", m.commit ? m.commit.slice(0, 12) : "not bound to a commit"],
          ["Published", `${shortTime(m.createdAt)} by ${m.publisher}`],
          ["Size", `${bytesLabel(m.bytes)} · ${m.mime}`],
          ["SHA-256", m.sha256],
          ["Readable by", m.access?.visibility === "writers" ? "people with push access" : m.access?.visibility === "local" ? "this computer only" : "anyone who can read the repository"],
          ["Retention", m.retention?.expiresAt ? `until ${shortTime(m.retention.expiresAt)}` : "kept until revoked"],
          ["Artifact id", m.id],
        ]
      : [["Address", e.url ?? ""]]),
  ] as [string, string][];
});
const copied = ref(false);
async function copyDetails() {
  const lines = [`File: ${entry.value?.filename}`, ...facts.value.map(([k, v]) => `${k}: ${v}`), `State: ${entry.value?.trust.label.text}`, `Verification: ${verification.value?.text}`];
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    copied.value = true;
  } catch {
    copied.value = false;
  }
}
watch(entry, () => (copied.value = false));
const canSave = computed(() => !!entry.value?.manifest && entry.value.trust.fetchable && (entry.value.manifest.bytes ?? 0) <= MAX_PREVIEW_BYTES);
const HTML_MODES: { value: "outline" | "source"; label: string }[] = [
  { value: "outline", label: "Outline" },
  { value: "source", label: "Source" },
];
const ZOOMS: { value: "fit" | "1" | "2" | "4"; label: string }[] = [
  { value: "fit", label: "Fit" },
  { value: "1", label: "100%" },
  { value: "2", label: "200%" },
  { value: "4", label: "400%" },
];
</script>

<template>
  <dialog ref="dialog" class="artifact-viewer" :aria-labelledby="entry ? 'artifact-title' : undefined" @close="closed" @keydown="onKey">
    <template v-if="entry">
      <header class="viewer-head">
        <div class="viewer-title">
          <h2 id="artifact-title" class="truncate">{{ entry.filename }}</h2>
          <div class="viewer-tags">
            <StatusTag :label="entry.trust.label" />
            <StatusTag v-if="verification" :label="verification" />
            <span class="muted">{{ (index ?? 0) + 1 }} of {{ entries.length }}</span>
          </div>
        </div>
        <div class="bar">
          <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-left" aria-label="Previous file" title="Previous file (←)" aria-keyshortcuts="ArrowLeft" :disabled="entries.length < 2" @click="go(-1)" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-right" aria-label="Next file" title="Next file (→)" aria-keyshortcuts="ArrowRight" :disabled="entries.length < 2" @click="go(1)" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close" title="Close (Esc)" @click="dialog?.close()" />
        </div>
      </header>

      <div class="viewer-body">
        <section class="viewer-stage" aria-label="Preview" aria-live="polite" :aria-busy="phase === 'loading'">
          <div v-if="phase === 'loading'" class="viewer-note" role="status">
            <UIcon name="i-lucide-hourglass" aria-hidden="true" />
            <span>Reading and checking {{ bytesLabel(entry.manifest?.bytes ?? 0) }}</span>
            <UButton color="neutral" variant="outline" size="xs" @click="cancel">Cancel</UButton>
          </div>
          <div v-else-if="phase === 'cancelled'" class="viewer-note">
            <span>Not read.</span>
            <UButton color="neutral" variant="outline" size="xs" icon="i-lucide-rotate-ccw" @click="show(entry)">Read again</UButton>
          </div>
          <div v-else-if="phase === 'withheld'" class="viewer-note">
            <UIcon name="i-lucide-shield-off" aria-hidden="true" />
            <span v-if="entry.unmanaged">A file a person attached to the issue, with no manifest: its bytes are not verified and not read here. Open it on GitHub.</span>
            <span v-else-if="entry.trust.state === 'revoked'">Revoked: its bytes are withdrawn and are not shown, from GitHub or from this window's memory.</span>
            <span v-else-if="entry.trust.state === 'expired'">Its retention ran out: it is not read any more.</span>
            <span v-else>Its manifest is not trusted ({{ entry.trust.label.text.replace(/^Untrusted:?\s*/, "") || "unknown" }}): its bytes are not read.</span>
          </div>
          <div v-else-if="phase === 'unsupported'" class="viewer-note">
            <UIcon name="i-lucide-file" aria-hidden="true" />
            <span>No preview for this type here: nothing is run or played in the window. Save a copy and open it with an application you trust.</span>
          </div>
          <div v-else-if="phase === 'too-large'" class="viewer-note">
            <UIcon name="i-lucide-file-warning" aria-hidden="true" />
            <span>{{ bytesLabel(entry.manifest?.bytes ?? 0) }} is more than this window reads ({{ bytesLabel(MAX_PREVIEW_BYTES) }}). Open it on GitHub.</span>
          </div>
          <div v-else-if="phase === 'refused'" class="viewer-note" role="alert">
            <UIcon name="i-lucide-circle-x" aria-hidden="true" />
            <span>Not shown: {{ problem }}</span>
            <UButton color="neutral" variant="outline" size="xs" icon="i-lucide-rotate-ccw" @click="show(entry)">Retry</UButton>
          </div>
          <template v-else-if="phase === 'ready'">
            <template v-if="entry.preview === 'image' && image">
              <div class="viewer-tools">
                <span id="zoom-label" class="sr-only">Zoom</span>
                <ChoiceControl v-model="zoom" :items="ZOOMS" labelledby="zoom-label" />
              </div>
              <div class="viewer-canvas" :data-fit="zoom === 'fit' || undefined" tabindex="0" aria-label="Image, scroll to pan">
                <img :src="image" :alt="entry.filename" :width="width" @load="natural = ($event.target as HTMLImageElement).naturalWidth" />
              </div>
            </template>
            <MarkdownView v-else-if="entry.preview === 'markdown'" :source="shownText" :label="`${entry.filename}, rendered as text`" />
            <template v-else-if="entry.preview === 'html'">
              <div class="viewer-tools">
                <span id="html-label" class="sr-only">Show as</span>
                <ChoiceControl v-model="htmlMode" :items="HTML_MODES" labelledby="html-label" />
                <small class="muted">Never rendered as a page: no script, style, frame, form or address of it runs or loads.</small>
              </div>
              <MarkdownView v-if="htmlMode === 'outline'" :blocks="outline" :label="`${entry.filename}, inert outline`" />
              <pre v-else class="code-surface viewer-text">{{ shownText }}</pre>
            </template>
            <pre v-else-if="json" class="code-surface viewer-text">{{ json.text }}</pre>
            <pre v-else class="code-surface viewer-text">{{ shownText }}</pre>
            <small v-if="text.length > LIMIT" class="muted">The first {{ LIMIT.toLocaleString() }} characters are shown.</small>
            <small v-if="entry.kind === 'html' || entry.kind === 'svg'" class="muted">Verified bytes say who published this file, not that it is safe: it is shown as text.</small>
          </template>
        </section>

        <aside class="viewer-facts" aria-label="Details">
          <dl class="facts">
            <template v-for="[k, v] in facts" :key="k">
              <dt>{{ k }}</dt>
              <dd :class="{ mono: k === 'SHA-256' || k === 'Artifact id' || k === 'Commit' }">{{ v }}</dd>
            </template>
          </dl>
          <div class="viewer-actions">
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-github" @click="emit('openSource', entry)">{{ entry.target.kind === "issue" ? `Issue #${entry.target.number}` : `PR #${entry.target.number}` }} on GitHub</UButton>
            <UButton v-if="canSave" color="neutral" variant="outline" size="sm" icon="i-lucide-download" @click="emit('save', entry)">Save a copy</UButton>
            <UButton color="neutral" variant="ghost" size="sm" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" @click="copyDetails">{{ copied ? "Details copied" : "Copy details" }}</UButton>
          </div>
        </aside>
      </div>
    </template>
  </dialog>
</template>
