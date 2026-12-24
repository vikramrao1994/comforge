<script setup lang="ts">
/**
 * A PDF, read only (issue #208): one page at a time, drawn on a canvas by PDF.js from bytes this
 * window already verified. Only the pages are drawn: no annotation layer, so no link, form,
 * attachment or action of the file exists here; its scripts are never run (PDF.js's sandbox is not
 * shipped), and the window's policy lets it fetch nothing. Parsing happens in a worker. The page's
 * words are kept for assistive technology. Loaded only when a PDF is opened.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{ bytes: Uint8Array; name: string; zoom: "fit" | "1" | "2" | "4" }>();
const emit = defineEmits<{ failed: [message: string] }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const frame = ref<HTMLElement | null>(null);
const page = ref(1);
const pages = ref(0);
const words = ref("");
/** A page is never drawn larger than this, whatever the file or the zoom asks for. */
const MAX_PIXELS = 16_000_000;
let task: PDFDocumentLoadingTask | null = null;
let doc: PDFDocumentProxy | null = null;
let drawing: RenderTask | null = null;
let run = 0;
let worker: Worker | null = null;
let closed = false;

async function draw() {
  const mine = ++run;
  if (!doc || !canvas.value || !frame.value) return;
  drawing?.cancel();
  try {
    const p = await doc.getPage(page.value);
    if (mine !== run) return;
    const natural = p.getViewport({ scale: 1 });
    const room = Math.max(120, frame.value.clientWidth - 2);
    const css = props.zoom === "fit" ? Math.min(room / natural.width, Math.max(0.2, (frame.value.clientHeight - 2) / natural.height) * 1.6) : Number(props.zoom) * (96 / 72);
    const ratio = window.devicePixelRatio || 1;
    const wanted = natural.width * natural.height * (css * ratio) ** 2;
    const viewport = p.getViewport({ scale: css * ratio * Math.min(1, Math.sqrt(MAX_PIXELS / wanted)) });
    canvas.value.width = Math.floor(viewport.width);
    canvas.value.height = Math.floor(viewport.height);
    canvas.value.style.width = `${Math.floor(natural.width * css)}px`;
    drawing = p.render({ canvas: canvas.value, viewport, annotationMode: 0 });
    await drawing.promise;
    if (mine !== run) return;
    const text = await p.getTextContent();
    if (mine === run) words.value = text.items.map((i) => ("str" in i ? i.str : "")).join(" ").slice(0, 20_000);
  } catch (e) {
    if (mine === run && !(e instanceof Error && e.name === "RenderingCancelledException")) emit("failed", "This page could not be drawn.");
  }
}
onMounted(async () => {
  try {
    const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
    if (closed) return;
    // This viewer's own worker, ended with it: PDF.js keeps a shared one, and its memory, for good.
    worker = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    const loading = pdf.getDocument({
      worker: pdf.PDFWorker.create({ port: worker }),
      data: props.bytes.slice(),
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
      enableXfa: false,
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      stopAtErrors: false,
      verbosity: 0,
    });
    task = loading;
    doc = await loading.promise;
    pages.value = doc.numPages;
    await draw();
  } catch (e) {
    emit("failed", e instanceof Error && e.name === "PasswordException" ? "The PDF asks for a password." : "It is not a PDF this window can read.");
  }
});
watch([page, () => props.zoom], draw);
onBeforeUnmount(() => {
  run += 1;
  closed = true;
  drawing?.cancel();
  const ending = worker;
  // A file that keeps the parser busy never lets it answer: then the worker is ended without it.
  const late = setTimeout(() => ending?.terminate(), 1000);
  void Promise.resolve(task?.destroy())
    .catch(() => {})
    .finally(() => {
      clearTimeout(late);
      ending?.terminate();
    });
  // A canvas keeps its pixels until it is collected; one of no size keeps none.
  if (canvas.value) canvas.value.width = canvas.value.height = 0;
});
const go = (step: number) => {
  page.value = Math.min(pages.value, Math.max(1, page.value + step));
  if (frame.value) frame.value.scrollTop = 0;
};
defineExpose({ go });
</script>

<template>
  <div class="pdf">
    <div ref="frame" class="viewer-canvas pdf-frame" tabindex="0" role="group" :aria-label="`${name}, page ${page} of ${pages || 'unknown'}`">
      <canvas ref="canvas" role="img" :aria-label="`Page ${page}`" />
      <p class="sr-only">{{ words }}</p>
    </div>
    <div v-if="pages" class="pdf-pages">
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-chevron-up" aria-label="Previous page" title="Previous page (Page Up)" :disabled="page <= 1" @click="go(-1)" />
      <span aria-live="polite">Page {{ page }} of {{ pages }}</span>
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-chevron-down" aria-label="Next page" title="Next page (Page Down)" :disabled="page >= pages" @click="go(1)" />
    </div>
  </div>
</template>
