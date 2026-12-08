<script setup lang="ts">
/**
 * Commands with copy feedback. `compact` is the one-command form (the hero's install line): the
 * first tab's code on one scrolling line, labelled by the tab, with the same copy behaviour.
 */
const props = defineProps<{ tabs: { label: string; code: string }[]; source?: string; compact?: boolean }>();
const uid = useId();
const current = ref(0);
const copied = ref(false);
const status = ref("");
/** How long the confirmation stays: a reading time for the feedback, not a motion duration. */
const FEEDBACK_MS = 2000;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  const code = props.tabs[current.value]?.code ?? "";
  if (clearTimer) clearTimeout(clearTimer);
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(code);
    copied.value = true;
    status.value = "Copied to clipboard";
  } catch {
    copied.value = false;
    status.value = "Copy failed: select the text and copy it manually";
  }
  clearTimer = setTimeout(() => {
    copied.value = false;
    status.value = "";
    clearTimer = null;
  }, FEEDBACK_MS);
}
onBeforeUnmount(() => {
  if (clearTimer) clearTimeout(clearTimer);
});
function onKey(e: KeyboardEvent, i: number) {
  const n = props.tabs.length;
  const next = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : -1;
  if (next < 0) return;
  e.preventDefault();
  current.value = next;
  (document.getElementById(`${uid}-tab-${next}`) as HTMLElement | null)?.focus();
}
</script>

<template>
  <div v-if="compact" class="code-surface flex items-center rounded-lg border border-default">
    <pre tabindex="0" role="group" :aria-label="tabs[0]?.label" class="min-w-0 flex-1 overflow-x-auto py-2.5 pl-4 font-mono text-xs leading-relaxed focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--site-code-fg)"><span class="select-none text-(--site-code-muted)" aria-hidden="true">$ </span><code>{{ tabs[0]?.code }}</code></pre>
    <!-- Icon only, so the command fits on one line; the name and the result are still announced. -->
    <button type="button" class="mx-1.5 inline-flex size-8 flex-none pointer-coarse:size-11 items-center justify-center rounded text-(--site-code-muted) hover:bg-(--site-code-border) hover:text-white focus-visible:outline-2 focus-visible:outline-(--site-code-fg)" :aria-label="`Copy ${(tabs[0]?.label ?? 'command').toLowerCase()}`" data-testid="install-copy" @click="copy">
      <Transition name="state" mode="out-in">
        <UIcon :key="copied ? 'done' : status ? 'failed' : 'idle'" :name="copied ? 'i-lucide-check' : status ? 'i-lucide-x' : 'i-lucide-copy'" aria-hidden="true" />
      </Transition>
    </button>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
  </div>
  <div v-else class="code-surface overflow-hidden rounded-lg border border-default shadow-sm">
    <div class="flex items-center border-b border-(--site-code-border)">
      <div role="tablist" aria-label="Install paths" class="flex overflow-x-auto">
        <button
          v-for="(t, i) in tabs"
          :id="`${uid}-tab-${i}`"
          :key="t.label"
          role="tab"
          type="button"
          :aria-selected="i === current"
          :tabindex="i === current ? 0 : -1"
          :aria-controls="`${uid}-panel`"
          class="whitespace-nowrap px-4 py-2 text-sm pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--site-code-fg)"
          :class="i === current ? 'border-b-2 border-(--site-code-fg) font-semibold text-white' : 'text-(--site-code-muted) hover:text-white'"
          @click="current = i"
          @keydown="onKey($event, i)"
        >{{ t.label }}</button>
      </div>
      <button type="button" class="ml-auto mr-2 inline-flex items-center gap-1 rounded px-2 py-1 text-xs pointer-coarse:min-h-11 text-(--site-code-muted) hover:bg-(--site-code-border) hover:text-white focus-visible:outline-2 focus-visible:outline-(--site-code-fg)" data-testid="copy-button" @click="copy">
        <Transition name="state" mode="out-in">
          <span :key="copied ? 'done' : status ? 'failed' : 'idle'" class="inline-flex items-center gap-1">
            <UIcon :name="copied ? 'i-lucide-check' : status ? 'i-lucide-x' : 'i-lucide-copy'" aria-hidden="true" />
            {{ copied ? "Copied" : status ? "Copy failed" : "Copy" }}
          </span>
        </Transition>
      </button>
    </div>
    <pre :id="`${uid}-panel`" role="tabpanel" :aria-labelledby="`${uid}-tab-${current}`" tabindex="0" class="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed"><code>{{ tabs[current]?.code }}</code></pre>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <p v-if="source" class="border-t border-(--site-code-border) px-4 py-2 text-xs text-(--site-code-muted)">Verbatim from <NuxtLink :to="source" class="underline underline-offset-2 hover:text-white">the quickstart</NuxtLink>.</p>
  </div>
</template>
