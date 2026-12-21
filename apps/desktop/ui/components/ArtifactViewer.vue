<script setup lang="ts">
/**
 * One artifact at a time (issue #208), in a native modal <dialog>: the content is the surface, a
 * single toolbar names it and holds what can be done with it, the job's other files are a list at
 * its side, and everything about its provenance is a drawer, one click away. What is wrong with a
 * file (revoked, expired, untrusted, unmanaged, bytes that do not match) is said in place of it.
 * Bytes are asked for only when a file is shown and drawn only after this window checked them.
 * Nothing attached is a page of this window: ui/artifacts.ts says how each kind is drawn.
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { entryKey, type Fetched, type Progress } from "../artifactTransfer.ts";
import {
  type ArtifactEntry,
  bytesLabel,
  CATEGORY_LABELS,
  decodeText,
  htmlOutline,
  htmlPicture,
  imageAddress,
  jsonText,
  KIND_GLYPHS,
  MAX_SAVE_BYTES,
  PICTURE_SIZES,
  type PictureSize,
  PREVIEW_BYTES,
} from "../artifacts.ts";
import { shortTime } from "../model.ts";
import ChoiceControl from "./ChoiceControl.vue";
import MarkdownView from "./MarkdownView.vue";
import StatusTag from "./StatusTag.vue";

const PdfPages = defineAsyncComponent(() => import("./PdfPages.vue"));

const props = defineProps<{
  /** Every file of the job; the list groups them, previous and next follow the filter. */
  entries: ArtifactEntry[];
  /** The file shown (`entryKey`), or null: closed. */
  open: string | null;
  /** A save in progress, from the panel that owns the transfers. */
  saving: Progress | null;
  read: (entry: ArtifactEntry, progress: (p: Progress) => void) => Promise<Fetched>;
}>();
const emit = defineEmits<{ close: []; show: [key: string]; cancel: []; save: [entry: ArtifactEntry]; openSource: [entry: ArtifactEntry] }>();
const listOpen = defineModel<boolean>("listOpen", { required: true });
const detailsOpen = defineModel<boolean>("detailsOpen", { required: true });

const dialog = ref<HTMLDialogElement | null>(null);
const pdf = ref<{ go: (step: number) => void } | null>(null);
let opener: HTMLElement | null = null;
const entry = computed(() => props.entries.find((e) => entryKey(e) === props.open) ?? null);

// ── The job's other files ─────────────────────────────────────────────────────────────────
const query = ref("");
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return props.entries.filter((e) => !q || e.filename.toLowerCase().includes(q) || CATEGORY_LABELS[e.category].toLowerCase().includes(q));
});
const groups = computed(() =>
  [
    { label: "Inputs", items: filtered.value.filter((e) => e.target.kind === "issue") },
    { label: "Outputs", items: filtered.value.filter((e) => e.target.kind === "pull") },
  ].filter((g) => g.items.length),
);
const order = computed(() => groups.value.flatMap((g) => g.items));
const at = computed(() => order.value.findIndex((e) => entryKey(e) === props.open));
const go = (step: number) => {
  const n = order.value.length;
  if (!n) return;
  const next = order.value[at.value < 0 ? 0 : (at.value + step + n) % n];
  if (next) emit("show", entryKey(next));
};

// ── The file shown ────────────────────────────────────────────────────────────────────────
type Phase = "loading" | "ready" | "refused" | "withheld" | "unsupported" | "too-large" | "cancelled";
const phase = ref<Phase>("loading");
const problem = ref<{ code: string; message: string } | null>(null);
const progress = ref<Progress | null>(null);
const bytes = ref<Uint8Array | null>(null);
const drawFailed = ref<string | null>(null);
const htmlMode = ref<"picture" | "outline" | "source">("picture");
const pictureSize = ref<PictureSize>("desktop");
const zoom = ref<"fit" | "1" | "2" | "4">("fit");
const natural = ref(0);
let generation = 0;

async function show(e: ArtifactEntry | null) {
  const mine = ++generation;
  bytes.value = null;
  problem.value = null;
  progress.value = null;
  drawFailed.value = null;
  zoom.value = "fit";
  htmlMode.value = "picture";
  if (!e) return;
  if (!e.trust.fetchable) return void (phase.value = "withheld");
  if (e.preview === "none") return void (phase.value = "unsupported");
  if ((e.manifest?.bytes ?? 0) > PREVIEW_BYTES[e.preview]) return void (phase.value = "too-large");
  phase.value = "loading";
  const r = await props.read(e, (p) => {
    if (mine === generation) progress.value = p;
  });
  if (mine !== generation) return;
  if (r.ok) {
    bytes.value = r.bytes;
    phase.value = "ready";
  } else if (r.code === "cancelled") phase.value = "cancelled";
  else {
    problem.value = r;
    phase.value = "refused";
  }
}
function cancel() {
  generation += 1;
  phase.value = "cancelled";
  emit("cancel");
}
watch(
  () => props.open,
  async (now) => {
    await nextTick();
    if (!dialog.value) return;
    if (now !== null && !dialog.value.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.value.showModal();
    }
    if (now === null && dialog.value.open) dialog.value.close();
  },
);
// Another file, or the same one after a newer listing changed what it is worth.
watch(
  () => (entry.value ? `${props.open}:${entry.value.trust.state}` : null),
  () => {
    if (progress.value && phase.value === "loading") emit("cancel");
    void show(entry.value);
    void nextTick(() => dialog.value?.querySelector('.viewer-files [aria-current="true"]')?.scrollIntoView?.({ block: "nearest" }));
  },
);
function closed() {
  generation += 1;
  bytes.value = null;
  query.value = "";
  emit("close");
  opener?.focus();
}
const leaveAtOnce = (_el: Element, done: () => void) => done();
const zoomable = computed(() => phase.value === "ready" && !drawFailed.value && (entry.value?.preview === "image" || entry.value?.preview === "pdf" || (entry.value?.preview === "html" && htmlMode.value === "picture" && !!picture.value)));
const STEPS = ["fit", "1", "2", "4"] as const;
const step = (by: number) => {
  zoom.value = STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(zoom.value) + by))] ?? "fit";
};
function onKey(event: KeyboardEvent) {
  const target = event.target instanceof HTMLElement ? event.target : null;
  // A field keeps its keys, so does a video its own; a control that handled the key keeps it.
  if ((target && /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(target.tagName)) || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  // A zoomed picture is scrolled by the arrows; otherwise they move between files.
  const panning = zoom.value !== "fit" && !!target?.closest(".viewer-canvas");
  if (event.key === "ArrowRight" && !panning) go(1);
  else if (event.key === "ArrowLeft" && !panning) go(-1);
  else if (event.key === "PageDown" && pdf.value) pdf.value.go(1);
  else if (event.key === "PageUp" && pdf.value) pdf.value.go(-1);
  else if (event.key === "i") detailsOpen.value = !detailsOpen.value;
  else if (zoomable.value && (event.key === "+" || event.key === "=")) step(1);
  else if (zoomable.value && event.key === "-") step(-1);
  else if (zoomable.value && event.key === "0") zoom.value = "fit";
  else return;
  event.preventDefault();
}
/** Dragging a zoomed picture moves it, as scrolling does. */
function pan(event: PointerEvent) {
  const box = event.currentTarget as HTMLElement;
  if (zoom.value === "fit" || event.button !== 0) return;
  event.preventDefault();
  const from = { x: event.clientX + box.scrollLeft, y: event.clientY + box.scrollTop };
  box.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => {
    box.scrollLeft = from.x - e.clientX;
    box.scrollTop = from.y - e.clientY;
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("lostpointercapture", () => box.removeEventListener("pointermove", move), { once: true });
}

// What the verified bytes are shown as; each computed only for its own preview.
const isText = computed(() => ["markdown", "html", "json", "text", "source"].includes(entry.value?.preview ?? ""));
const text = computed(() => (bytes.value && isText.value ? decodeText(bytes.value) : ""));
const LIMIT = 200_000;
const shownText = computed(() => (text.value.length > LIMIT ? text.value.slice(0, LIMIT) : text.value));
const json = computed(() => (entry.value?.preview === "json" ? jsonText(shownText.value) : null));
const outline = computed(() => (entry.value?.preview === "html" && htmlMode.value === "outline" ? htmlOutline(shownText.value) : []));
const image = computed(() => (bytes.value && entry.value?.preview === "image" && entry.value.manifest ? imageAddress(bytes.value, entry.value.manifest.mime) : null));
const picture = computed(() => (entry.value?.preview === "html" && phase.value === "ready" ? htmlPicture(text.value, pictureSize.value) : null));
// A mockup's size is the one it was drawn at: packaged WebKit reports an SVG's size as laid out.
const full = computed(() => (entry.value?.preview === "html" ? PICTURE_SIZES[pictureSize.value][0] : natural.value));
const width = computed(() => (zoom.value === "fit" || !full.value ? undefined : full.value * Number(zoom.value)));
function pictureFailed() {
  drawFailed.value = "This mockup cannot be drawn as a picture; its outline is shown.";
  htmlMode.value = "outline";
}
// A video plays from an object address this window makes and revokes; nothing is streamed.
const video = ref<string | null>(null);
const dropVideo = () => {
  if (video.value) URL.revokeObjectURL(video.value);
  video.value = null;
};
watch(bytes, (now) => {
  dropVideo();
  if (now && entry.value?.preview === "video") video.value = URL.createObjectURL(new Blob([now as BlobPart], { type: entry.value.manifest?.mime }));
});
onBeforeUnmount(dropVideo);

/** One badge: what the person can rely on now, or why they cannot. */
const badge = computed(() => {
  const e = entry.value;
  if (!e) return null;
  if (!e.trust.fetchable) return e.trust.label;
  if (phase.value === "refused") return { text: "Not verified", tone: "error" as const };
  if (phase.value === "ready") return e.trust.state === "superseded" ? { text: "Verified · superseded", tone: "warn" as const } : { text: "Verified", tone: "ok" as const };
  return e.trust.state === "superseded" ? e.trust.label : { text: "Not checked yet", tone: "neutral" as const };
});
const percent = computed(() => (progress.value?.phase === "reading" && progress.value.total ? Math.floor((100 * progress.value.received) / progress.value.total) : null));
const facts = computed(() => {
  const e = entry.value;
  const m = e?.manifest;
  if (!e) return [];
  const where = e.target.kind === "issue" ? `Issue #${e.target.number}` : `Pull request #${e.target.number}`;
  return [
    ["File", e.filename],
    ["Attached to", where],
    ...(m
      ? [
          ["Purpose", `${m.purpose} · ${CATEGORY_LABELS[e.category]}`],
          ["Manifest", e.trust.label.text],
          ["Bytes", phase.value === "ready" ? "match the manifest's size and SHA-256" : phase.value === "refused" ? "did not check out" : "not read yet"],
          ["Commit", m.commit ?? "not bound to a commit"],
          ["Published", `${shortTime(m.createdAt)} by ${m.publisher}`],
          ["Size and type", `${bytesLabel(m.bytes)} · ${m.mime}`],
          ["SHA-256", m.sha256],
          ["Readable by", m.access?.visibility === "writers" ? "people with push access" : m.access?.visibility === "local" ? "this computer only" : "anyone who can read the repository"],
          ["Retention", m.retention?.expiresAt ? `until ${shortTime(m.retention.expiresAt)}` : "kept until revoked"],
          ["Artifact id", m.id],
        ]
      : [["Address", e.url ?? ""]]),
  ] as [string, string][];
});
const MONO = new Set(["SHA-256", "Artifact id", "Commit"]);
const copied = ref(false);
async function copyDetails() {
  try {
    await navigator.clipboard.writeText(facts.value.map(([k, v]) => `${k}: ${v}`).join("\n"));
    copied.value = true;
  } catch {
    copied.value = false;
  }
}
watch(entry, () => {
  copied.value = false;
});
const canSave = computed(() => !!entry.value?.manifest && entry.value.trust.fetchable && entry.value.manifest.bytes <= MAX_SAVE_BYTES);
const onGitHub = computed(() => (entry.value ? `Open ${entry.value.target.kind === "issue" ? `issue #${entry.value.target.number}` : `pull request #${entry.value.target.number}`} on GitHub` : ""));
const HTML_MODES: { value: "picture" | "outline" | "source"; label: string }[] = [
  { value: "picture", label: "Picture" },
  { value: "outline", label: "Outline" },
  { value: "source", label: "Source" },
];
const SIZES = (Object.keys(PICTURE_SIZES) as PictureSize[]).map((value) => ({ value, label: { desktop: "Window", phone: "Phone", long: "Long page" }[value] }));
</script>

<template>
  <dialog ref="dialog" class="artifact-viewer" :aria-labelledby="entry ? 'artifact-title' : undefined" @close="closed" @keydown="onKey">
    <template v-if="entry">
      <header class="viewer-bar" role="toolbar" aria-label="File">
        <UButton color="neutral" :variant="listOpen ? 'soft' : 'ghost'" size="sm" icon="i-lucide-panel-left" :aria-label="listOpen ? 'Hide the list of files' : 'Show the list of files'" :title="listOpen ? 'Hide files' : 'Show files'" :aria-expanded="listOpen" aria-controls="viewer-files" @click="listOpen = !listOpen" />
        <UIcon :name="KIND_GLYPHS[entry.kind]" class="viewer-kind" aria-hidden="true" />
        <h2 id="artifact-title" class="viewer-name" :title="entry.filename">{{ entry.filename }}</h2>
        <!-- One badge per file: another file's never fades out over this one. -->
        <StatusTag v-if="badge" :key="open ?? ''" :label="badge" />
        <span class="viewer-gap" />
        <template v-if="zoomable">
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-zoom-out" aria-label="Zoom out" title="Zoom out (−)" :disabled="zoom === 'fit'" @click="step(-1)" />
          <UButton color="neutral" variant="ghost" size="sm" class="viewer-zoom" aria-label="Fit to the window" title="Fit to the window (0)" @click="zoom = 'fit'">{{ zoom === "fit" ? "Fit" : `${Number(zoom) * 100}%` }}</UButton>
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-zoom-in" aria-label="Zoom in" title="Zoom in (+)" :disabled="zoom === '4'" @click="step(1)" />
          <span class="viewer-rule" aria-hidden="true" />
        </template>
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-chevron-left" aria-label="Previous file" title="Previous file (←)" :disabled="order.length < 2" @click="go(-1)" />
        <span class="viewer-count" :aria-label="`File ${at + 1} of ${order.length}`">{{ at + 1 }}/{{ order.length }}</span>
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-chevron-right" aria-label="Next file" title="Next file (→)" :disabled="order.length < 2" @click="go(1)" />
        <span class="viewer-rule" aria-hidden="true" />
        <UButton v-if="canSave" color="neutral" variant="ghost" size="sm" icon="i-lucide-download" aria-label="Save a copy" title="Save a copy" :disabled="!!saving" @click="emit('save', entry)" />
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-github" :aria-label="onGitHub" :title="onGitHub" @click="emit('openSource', entry)" />
        <UButton color="neutral" :variant="detailsOpen ? 'soft' : 'ghost'" size="sm" icon="i-lucide-info" aria-label="Details and provenance" title="Details and provenance (I)" :aria-expanded="detailsOpen" aria-controls="viewer-details" @click="detailsOpen = !detailsOpen" />
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-x" aria-label="Close" title="Close (Esc)" @click="dialog?.close()" />
      </header>

      <div class="viewer-body" :data-list="listOpen || undefined" :data-details="detailsOpen || undefined">
        <Transition name="panel" @leave="leaveAtOnce">
          <nav v-if="listOpen" id="viewer-files" class="viewer-files" aria-label="Files of this job">
            <UInput v-model="query" size="sm" icon="i-lucide-search" placeholder="Find a file" aria-label="Find a file by name or kind" />
            <section v-for="g in groups" :key="g.label" :aria-label="g.label">
              <h3>{{ g.label }} <span class="tab-count">{{ g.items.length }}</span></h3>
              <ul>
                <li v-for="e in g.items" :key="entryKey(e)">
                  <button type="button" class="viewer-file" :aria-current="entryKey(e) === open ? 'true' : undefined" :title="e.filename" @click="emit('show', entryKey(e))">
                    <UIcon :name="KIND_GLYPHS[e.kind]" aria-hidden="true" />
                    <span>{{ e.filename }}</span>
                    <UIcon v-if="e.trust.state !== 'verifiable'" :name="e.trust.state === 'superseded' ? 'i-lucide-rotate-ccw' : 'i-lucide-shield-off'" class="viewer-file-flag" :data-tone="e.trust.label.tone" aria-hidden="true" />
                    <span v-if="e.trust.state !== 'verifiable'" class="sr-only">, {{ e.trust.label.text }}</span>
                  </button>
                </li>
              </ul>
            </section>
            <p v-if="!order.length" class="muted">No file matches.</p>
          </nav>
        </Transition>

        <section class="viewer-stage" aria-label="Preview" :aria-busy="phase === 'loading'">
          <div v-if="entry.preview === 'html' && phase === 'ready'" class="viewer-tools">
            <span id="html-label" class="sr-only">Show the mockup as</span>
            <ChoiceControl v-model="htmlMode" :items="HTML_MODES" labelledby="html-label" />
            <template v-if="htmlMode === 'picture'">
              <span id="size-label" class="sr-only">Drawn at the size of a</span>
              <ChoiceControl v-model="pictureSize" :items="SIZES" labelledby="size-label" />
            </template>
            <small class="muted">{{ drawFailed ?? (htmlMode === "picture" ? "A picture: nothing in it runs, loads or can be used." : "Text only.") }}</small>
          </div>

          <div v-if="phase === 'loading'" class="viewer-note" role="status">
            <UIcon name="i-lucide-hourglass" aria-hidden="true" />
            <p><b v-if="percent !== null">Reading {{ percent }}%</b><b v-else>Downloading and checking</b><span class="muted">{{ percent !== null && progress ? `${bytesLabel(progress.received)} of ${bytesLabel(progress.total)}` : bytesLabel(entry.manifest?.bytes ?? 0) }}</span></p>
            <progress v-if="percent !== null" :value="percent" max="100" aria-label="Read" />
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-x" @click="cancel">Cancel</UButton>
          </div>
          <div v-else-if="phase === 'cancelled'" class="viewer-note">
            <UIcon name="i-lucide-circle-stop" aria-hidden="true" />
            <p><b>Not read</b><span class="muted">The transfer was cancelled; nothing was kept.</span></p>
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-rotate-ccw" @click="show(entry)">Read it</UButton>
          </div>
          <div v-else-if="phase === 'withheld'" class="viewer-note" :data-tone="entry.trust.label.tone">
            <UIcon name="i-lucide-shield-off" aria-hidden="true" />
            <p v-if="entry.unmanaged"><b>No manifest</b><span class="muted">A person dropped this file into the issue. Nothing says what its bytes should be, so they are not verified and not read here.</span></p>
            <p v-else-if="entry.trust.state === 'revoked'"><b>Revoked</b><span class="muted">Its publisher withdrew it. It is not shown, from GitHub or from memory.</span></p>
            <p v-else-if="entry.trust.state === 'expired'"><b>Expired</b><span class="muted">Its retention ran out, so it is not read any more.</span></p>
            <p v-else><b>Not trusted</b><span class="muted">Its manifest cannot be relied on ({{ entry.trust.label.text.replace(/^Untrusted:?\s*/, "") || "unknown reason" }}), so its bytes are not read.</span></p>
          </div>
          <div v-else-if="phase === 'unsupported'" class="viewer-note">
            <UIcon :name="KIND_GLYPHS[entry.kind]" aria-hidden="true" />
            <p><b>No preview for this type</b><span class="muted">Nothing is run or opened here. Save a copy and open it with an application you trust.</span></p>
          </div>
          <div v-else-if="phase === 'too-large'" class="viewer-note">
            <UIcon name="i-lucide-file-warning" aria-hidden="true" />
            <p><b>{{ bytesLabel(entry.manifest?.bytes ?? 0) }} is too large to draw</b><span class="muted">{{ canSave ? `Previews of this type stop at ${bytesLabel(PREVIEW_BYTES[entry.preview])}. A verified copy can be saved.` : `The published CLI reads files up to ${bytesLabel(MAX_SAVE_BYTES)}. Open it on GitHub.` }}</span></p>
          </div>
          <div v-else-if="phase === 'refused'" class="viewer-note" role="alert" data-tone="error">
            <UIcon name="i-lucide-circle-x" aria-hidden="true" />
            <p><b>Not shown</b><span class="muted">{{ problem?.message }}</span></p>
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-rotate-ccw" @click="show(entry)">Try again</UButton>
          </div>

          <template v-else>
            <div v-if="entry.preview === 'image' && image" class="viewer-canvas" :data-fit="zoom === 'fit' || undefined" tabindex="0" role="group" aria-label="Picture" @pointerdown="pan">
              <img :src="image" :alt="entry.filename" :width="width" draggable="false" @load="natural = ($event.target as HTMLImageElement).naturalWidth" />
            </div>
            <div v-else-if="entry.preview === 'html' && htmlMode === 'picture' && picture" class="viewer-canvas" :data-fit="zoom === 'fit' || undefined" tabindex="0" role="group" aria-label="Picture of the mockup" @pointerdown="pan">
              <img :src="picture" :alt="`${entry.filename}, drawn as a picture; its outline has the words`" :width="width" draggable="false" @error="pictureFailed" />
            </div>
            <div v-else-if="drawFailed && entry.preview !== 'html'" class="viewer-note" role="alert">
              <UIcon name="i-lucide-file-warning" aria-hidden="true" />
              <p><b>Cannot be drawn here</b><span class="muted">{{ drawFailed }} Its bytes match the manifest: a verified copy can be saved.</span></p>
            </div>
            <PdfPages v-else-if="entry.preview === 'pdf' && bytes" ref="pdf" :key="open ?? ''" :bytes="bytes" :name="entry.filename" :zoom="zoom" @failed="(m: string) => (drawFailed = m)" />
            <!-- A recording attached as evidence has no caption track; its name and the job say what it is. -->
            <video v-else-if="entry.preview === 'video' && video" class="viewer-video" :src="video" controls playsinline preload="metadata" :aria-label="`${entry.filename}, a recording`" @error="drawFailed = 'This computer has no decoder for it.'" />
            <pre v-else-if="json" class="code-surface viewer-text" tabindex="0">{{ json.text }}</pre>
            <div v-else-if="entry.preview === 'markdown' || entry.preview === 'html'" class="viewer-page" tabindex="0" role="group" aria-label="Text">
              <pre v-if="htmlMode === 'source' && entry.preview === 'html'" class="code-surface viewer-text">{{ shownText }}</pre>
              <MarkdownView v-else-if="entry.preview === 'html'" :blocks="outline" :label="`${entry.filename}, its words and structure`" />
              <MarkdownView v-else :source="shownText" :label="entry.filename" />
            </div>
            <pre v-else class="code-surface viewer-text" tabindex="0">{{ shownText }}</pre>
            <small v-if="text.length > LIMIT" class="muted">The first {{ LIMIT.toLocaleString() }} characters. Save a copy for all of it.</small>
            <small v-if="entry.kind === 'svg'" class="muted">Shown as source: an SVG can carry scripts.</small>
          </template>
        </section>

        <Transition name="panel" @leave="leaveAtOnce">
          <aside v-if="detailsOpen" id="viewer-details" class="viewer-facts" aria-label="Details and provenance">
            <dl class="facts">
              <template v-for="[k, v] in facts" :key="k">
                <dt>{{ k }}</dt>
                <dd :class="{ mono: MONO.has(k) }">{{ v }}</dd>
              </template>
            </dl>
            <p class="muted">A matching checksum says who published these bytes, not that they are safe to run.</p>
            <UButton color="neutral" variant="outline" size="sm" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" @click="copyDetails">{{ copied ? "Copied" : "Copy details" }}</UButton>
          </aside>
        </Transition>
      </div>

      <footer v-if="saving" class="viewer-saving" role="status">
        <UIcon name="i-lucide-download" aria-hidden="true" />
        <span>Downloading and checking {{ bytesLabel(saving.total) }} to save</span>
        <UButton color="neutral" variant="outline" size="xs" @click="emit('cancel')">Cancel</UButton>
      </footer>
    </template>
  </dialog>
</template>
