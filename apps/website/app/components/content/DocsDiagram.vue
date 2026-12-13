<script setup lang="ts">
/**
 * One Mermaid diagram in a doc. lib/diagrams.ts writes the `::docs-diagram` block in place of the
 * fence and scripts/sync.ts checks its committed assets; this only places them. Two static
 * images, light and dark, switched by the site's theme class in CSS: visible without JavaScript,
 * nothing fetched from elsewhere, nothing executed (an SVG in <img> runs no script). The original
 * source stays on the page behind a native disclosure (the block's content).
 */
const props = defineProps<{
  title: string;
  description: string;
  light: string;
  dark: string;
  width: number;
  height: number;
}>();
const uid = useId();
// A wide diagram keeps at least three quarters of its size, so labels stay legible, and scrolls
// inside its frame instead of shrinking further or overflowing the page; it never grows past it.
const size = computed(() => ({ minWidth: `${Math.round(props.width * 0.75)}px`, maxWidth: `${props.width}px` }));
// Overlay scrollbars hide that a frame scrolls, so a frame that does says so. Measured after
// hydration (the server cannot know the column's width); without JavaScript the frame still
// scrolls and the full-size link is there.
const frame = ref<HTMLElement | null>(null);
const scrolls = ref(false);
function measure() {
  scrolls.value = Boolean(frame.value && frame.value.scrollWidth > frame.value.clientWidth + 1);
}
onMounted(() => {
  measure();
  window.addEventListener("resize", measure, { passive: true });
});
onBeforeUnmount(() => window.removeEventListener("resize", measure));
</script>

<template>
  <figure class="docs-diagram">
    <div ref="frame" class="docs-diagram__frame" role="region" tabindex="0" :aria-label="`Diagram: ${title}`">
      <img class="docs-diagram__light" :src="light" :alt="title" :aria-describedby="`${uid}-desc`" :width="width" :height="height" :style="size" loading="lazy" decoding="async" data-testid="docs-diagram-light">
      <img class="docs-diagram__dark" :src="dark" :alt="title" :aria-describedby="`${uid}-desc`" :width="width" :height="height" :style="size" loading="lazy" decoding="async" data-testid="docs-diagram-dark">
    </div>
    <p :id="`${uid}-desc`" class="sr-only">{{ description }}</p>
    <div class="docs-diagram__meta">
      <details class="docs-diagram__source">
        <summary>Diagram source</summary>
        <slot />
      </details>
      <span v-if="scrolls" class="docs-diagram__hint" data-testid="docs-diagram-hint">Scroll sideways for the rest</span>
      <a class="docs-diagram__light" :href="light">Open full size</a>
      <a class="docs-diagram__dark" :href="dark">Open full size</a>
    </div>
  </figure>
</template>

<style scoped>
.docs-diagram { margin: 1.5rem 0; }
.docs-diagram__frame { overflow-x: auto; border-radius: 0.5rem; }
.docs-diagram__frame:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
/* Beats `.prose-content img` (max-width: 100%, margin): the frame scrolls instead. */
.docs-diagram .docs-diagram__frame img { display: block; width: 100%; height: auto; margin: 0; }
.docs-diagram__meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 1rem; margin-top: 0.5rem; font-size: 0.875rem; }
.docs-diagram__source { flex: 1 1 auto; min-width: 0; }
.docs-diagram__source summary { cursor: pointer; color: var(--ui-text-muted); }
.docs-diagram__source summary:hover { color: var(--ui-text-highlighted); }
.docs-diagram__source summary:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; border-radius: 0.25rem; }
.docs-diagram__source :deep(pre) { margin-top: 0.5rem; }
.docs-diagram__hint { color: var(--ui-text-muted); }
/* One theme's assets at a time; with JavaScript off the site is light, so the light one shows. */
.docs-diagram .docs-diagram__frame img.docs-diagram__dark,
.docs-diagram a.docs-diagram__dark { display: none; }
.dark .docs-diagram .docs-diagram__frame img.docs-diagram__light,
.dark .docs-diagram a.docs-diagram__light { display: none; }
.dark .docs-diagram .docs-diagram__frame img.docs-diagram__dark { display: block; }
.dark .docs-diagram a.docs-diagram__dark { display: inline; }
</style>
