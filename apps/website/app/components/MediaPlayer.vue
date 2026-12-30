<script setup lang="ts">
/**
 * One video from the media manifest (lib/media.ts, #203): the browser's own player, so play, pause,
 * seek, captions, full screen and the keyboard are the platform's and work without this site's
 * JavaScript. Nothing plays or downloads until the reader asks: `preload="none"`, no autoplay, no
 * sound in the recording. The frame keeps the video's proportions before anything loads, so
 * nothing shifts.
 *
 * Nothing is fetched while the page loads: the poster is set when the player comes near the
 * screen, and the captions file is not the default track (a default track is fetched at once);
 * captions are switched on at the first play, and stay as the reader sets them after that.
 * Without JavaScript the player still works, with captions in its own menu and no poster.
 *
 * Beside it: what the video is (the release, the commit, that it is the released window over
 * synthetic data, how it was timed), its chapters, each with a link that opens the page at it
 * (`?chapter=<id>`, a closed list of ids; anything else is ignored), and its transcript. Without a
 * manifest entry it renders nothing.
 */
import data from "../../.generated/data/media.json";
import type { Media } from "../../lib/media";

const props = defineProps<{ media: string }>();
const m = (data.media as unknown as Media[]).find((x) => x.id === props.media) ?? null;
const video = ref<HTMLVideoElement | null>(null);
const mounted = ref(false);
const poster = ref<string | undefined>(undefined);
let near: IntersectionObserver | null = null;
let captioned = false;
/** The first play shows the captions; after that the reader's choice in the player stands. */
function onPlay() {
  const track = video.value?.textTracks[0];
  if (!captioned && track && track.mode === "disabled") track.mode = "showing";
  captioned = true;
}
const copied = ref("");
const FEEDBACK_MS = 2000;
let copyTimer: ReturnType<typeof setTimeout> | null = null;
const route = useRoute();
const router = useRouter();

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Move the player to a chapter; it plays only if the reader already pressed play. */
function seek(start: number) {
  const v = video.value;
  if (!v) return;
  v.currentTime = start;
  v.focus();
}
function open(id: string) {
  const c = m?.chapters.find((x) => x.id === id);
  if (!c) return;
  seek(c.start);
  router.replace({ query: { ...route.query, chapter: id }, hash: route.hash });
}
async function copyLink(id: string) {
  if (copyTimer) clearTimeout(copyTimer);
  const url = new URL(window.location.href);
  url.searchParams.set("chapter", id);
  const section = video.value?.closest("section")?.id;
  url.hash = section ? `#${section}` : "";
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(url.toString());
    copied.value = "Link copied";
  } catch {
    copied.value = "Copy failed: the link is in the address bar";
  }
  copyTimer = setTimeout(() => {
    copied.value = "";
    copyTimer = null;
  }, FEEDBACK_MS);
}
onMounted(() => {
  mounted.value = true;
  const el = video.value;
  if (el && m) {
    if (typeof IntersectionObserver !== "function") poster.value = `/${m.poster.file}`;
    else {
      near = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          poster.value = `/${m.poster.file}`;
          near?.disconnect();
          near = null;
        },
        { rootMargin: "600px 0px" },
      );
      near.observe(el);
    }
  }
  const id = route.query.chapter;
  const c = typeof id === "string" ? m?.chapters.find((x) => x.id === id) : undefined;
  if (c && video.value) video.value.currentTime = c.start; // a shared chapter: placed, not played
});
onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer);
  near?.disconnect();
});
</script>

<template>
  <figure v-if="m" class="media grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:gap-10" :aria-labelledby="`${m.id}-title`" :data-testid="`media-${m.id}`">
    <div class="min-w-0">
      <div class="frame plate overflow-hidden bg-(--site-code-bg)" :style="{ aspectRatio: `${m.video.width} / ${m.video.height}` }">
        <video
          ref="video"
          class="block h-full w-full"
          controls
          preload="none"
          playsinline
          :poster="poster"
          :width="m.video.width"
          :height="m.video.height"
          :aria-label="m.title"
          data-testid="media-video"
          @play="onPlay"
        >
          <source :src="`/${m.video.file}`" :type="m.video.mime">
          <track kind="captions" srclang="en" label="English" :src="`/${m.captions.file}`">
          <!-- Without video support, the transcript beside it carries everything the video says. -->
        </video>
      </div>
    </div>
    <figcaption class="min-w-0">
      <p :id="`${m.id}-title`" class="font-semibold text-highlighted">{{ m.title }}</p>
      <p class="mt-1 text-sm text-toned">{{ m.summary }}</p>
      <p class="mt-3 flex flex-wrap items-center gap-2 text-xs" data-testid="media-provenance">
        <span class="pill" data-tone="info">Studio {{ m.release.version }}</span>
        <span class="pill" data-tone="neutral">synthetic data</span>
        <span class="pill" data-tone="neutral">{{ clock(m.video.duration) }} · no sound</span>
      </p>
      <nav class="mt-4" :aria-label="`Chapters of ${m.title}`">
        <ol data-testid="media-chapters">
          <li v-for="c in m.chapters" :key="c.id" class="flex flex-wrap items-center">
            <UButton color="neutral" variant="ghost" size="sm" class="min-h-11 flex-1 justify-start" :disabled="!mounted" :data-chapter="c.id" @click="open(c.id)">
              <span class="w-9 font-mono text-xs text-muted">{{ clock(c.start) }}</span>
              <span>{{ c.title }}</span>
            </UButton>
            <UButton color="neutral" variant="ghost" size="sm" class="min-h-11" icon="i-lucide-link" :aria-label="`Copy a link to ${c.title}`" :disabled="!mounted" @click="copyLink(c.id)" />
          </li>
        </ol>
        <p class="text-xs text-toned" role="status">{{ copied }}</p>
      </nav>
      <details class="mt-1 text-sm" data-testid="media-transcript">
        <summary class="min-h-11 cursor-pointer py-3 font-semibold text-highlighted">About this recording, and its transcript</summary>
        <p class="text-xs text-muted" data-testid="media-statement">
          {{ m.statement }} {{ m.recording.timing }} Release commit <code class="font-mono">{{ m.release.commit.slice(0, 12) }}</code>.
        </p>
        <ol class="mt-3 space-y-1 text-muted">
          <li v-for="(t, i) in m.transcript" :key="i"><span class="font-mono text-xs">{{ clock(t.start) }}</span> {{ t.text }}</li>
        </ol>
        <p class="mt-3 text-xs text-muted">What this recording does not show: {{ m.limitations.join(" ") }}</p>
      </details>
    </figcaption>
  </figure>
</template>
