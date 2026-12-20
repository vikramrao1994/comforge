<script setup lang="ts">
import { productName } from "../../lib/desktop";
/**
 * One capture of the desktop application, from the capture manifest (data/desktop-captures.json,
 * checked by scripts/sync.ts against the committed files and a release record). Two static images,
 * light and dark, switched by the site's theme class: visible without JavaScript, nothing fetched
 * from elsewhere. The caption says what the reader is looking at and what the picture is: the
 * released window over synthetic data, never a real repository or run.
 *
 * On a narrow screen the whole window would be too small to read, so the frame shows the window's
 * content area at a legible size (the navigation column is cut off) and links to the full image.
 */
const props = defineProps<{
  /** The capture's id in the manifest. */
  name: string;
  /** The first image of a page: fetched at once instead of when it scrolls into view. */
  eager?: boolean;
  /** A different caption for this placement; the manifest's own is the default. */
  caption?: string;
}>();
const { captures } = useDesktop();
const capture = computed(() => {
  const found = captures.items[props.name];
  if (!found) throw new Error(`no desktop capture named ${props.name}`);
  return found;
});
</script>

<template>
  <figure :data-testid="`capture-${name}`">
    <div class="capture-frame overflow-hidden plate bg-default">
      <img
        class="capture-image dark:hidden"
        :src="capture.light"
        :alt="capture.alt"
        :width="capture.width"
        :height="capture.height"
        :loading="eager ? 'eager' : 'lazy'"
        :fetchpriority="eager ? 'high' : undefined"
        decoding="async"
      >
      <img class="capture-image hidden dark:block" :src="capture.dark" :alt="capture.alt" :width="capture.width" :height="capture.height" loading="lazy" decoding="async">
    </div>
    <figcaption class="mt-3 text-sm text-muted">
      <span class="text-toned">{{ caption ?? capture.shows }}</span>
      <span class="mt-1 block">
        {{ productName(captures.release.version) }} {{ captures.release.version }} · the released window over synthetic data ·
        <a :href="capture.light" class="font-medium text-highlighted underline underline-offset-4 dark:hidden">Full size</a>
        <a :href="capture.dark" class="hidden font-medium text-highlighted underline underline-offset-4 dark:inline">Full size</a>
      </span>
    </figcaption>
  </figure>
</template>

<style scoped>
.capture-image {
  width: 100%;
  height: auto;
}
/* Narrow screens: the content area at a legible size instead of the whole window in miniature.
   The window's navigation column is its first fifth; the frame starts just after it. */
@media (max-width: 639px) {
  .capture-frame {
    aspect-ratio: 5 / 4;
  }
  .capture-image {
    width: 190%;
    max-width: none;
    margin-left: -36%;
  }
}
</style>
