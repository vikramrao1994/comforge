<script setup lang="ts">
// The homepage's one ambient scene (docs/contributing/website-frontend.md#ambient-scene): a
// low-contrast grid under a neutral light, drawn with the slate tokens, behind the hero's content.
// Decorative only (aria-hidden, no pointer events, never moves text or controls).
//
// Motion, all finite: one entrance sweep (--motion-ambient, once, never replayed) and a short pulse
// along the grid while the reader points at or focuses one of the hero's actions (.ambient-trigger,
// --motion-slow, once per interaction). Both run only when armed here: never without JavaScript,
// with reduced motion (at startup or when the preference changes) or without IntersectionObserver;
// paused while the scene is off screen or the page is hidden. No timer and no frame loop.
const root = ref<HTMLElement | null>(null);
const reduced = useReducedMotion();
const armed = ref(false);
const offscreen = ref(false);
const hidden = ref(false);
let observer: IntersectionObserver | null = null;
const onVisibility = () => {
  hidden.value = document.hidden;
};

onMounted(() => {
  const el = root.value;
  if (!el || typeof IntersectionObserver !== "function") return;
  if (reduced.value || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  observer = new IntersectionObserver((entries) => {
    offscreen.value = !entries.some((e) => e.isIntersecting);
  });
  observer.observe(el);
  document.addEventListener("visibilitychange", onVisibility);
  armed.value = true;
});
// A preference that changes to reduced motion disarms the scene for good: it settles, static.
watch(reduced, (r) => {
  if (r) armed.value = false;
});
onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  document.removeEventListener("visibilitychange", onVisibility);
});
</script>

<template>
  <div
    ref="root"
    class="ambient pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    aria-hidden="true"
    data-testid="ambient-field"
    :data-armed="armed ? '' : undefined"
    :data-paused="offscreen || hidden ? '' : undefined"
  >
    <div class="ambient-light absolute inset-0" />
    <div class="ambient-grid absolute inset-0" />
    <div class="ambient-sweep absolute inset-y-0 left-0 w-1/3" />
    <div class="ambient-pulse absolute left-1/2 top-[168px] h-px w-28" />
  </div>
</template>

<style scoped>
.ambient-light {
  background: radial-gradient(ellipse 55% 45% at 50% 0%, color-mix(in srgb, var(--ui-text-muted) 12%, transparent), transparent 72%);
}
.ambient-grid {
  background-image:
    linear-gradient(to right, var(--ui-border) 1px, transparent 1px),
    linear-gradient(to bottom, var(--ui-border) 1px, transparent 1px);
  background-size: 56px 56px;
  background-position: center top;
  mask-image: radial-gradient(ellipse 65% 60% at 50% 0%, black 25%, transparent 78%);
  opacity: 0.55;
}
/* Invisible at rest: they appear only while their one animation runs. */
.ambient-sweep {
  opacity: 0;
  background: linear-gradient(to right, transparent, color-mix(in srgb, var(--ui-text-muted) 10%, transparent), transparent);
}
.ambient-pulse {
  opacity: 0;
  background: linear-gradient(to right, transparent, var(--ui-text-muted), transparent);
}
[data-armed] .ambient-sweep {
  animation: ambient-sweep var(--motion-ambient) var(--motion-ease-entrance) 1 both;
}
/* Whole selector global: Vue drops anything after the global part, which would animate the hero. */
:global(.ambient-scene:has(.ambient-trigger:hover, .ambient-trigger:focus-visible) .ambient[data-armed] .ambient-pulse) {
  animation: ambient-pulse var(--motion-slow) var(--motion-ease-standard) 1 both;
}
[data-paused] * {
  animation-play-state: paused;
}
@keyframes ambient-sweep {
  0% { opacity: 0; transform: translateX(-100%); }
  35% { opacity: 1; }
  100% { opacity: 0; transform: translateX(300%); }
}
@keyframes ambient-pulse {
  0% { opacity: 0; transform: translateX(-140%); }
  40% { opacity: 0.7; }
  100% { opacity: 0; transform: translateX(40%); }
}
/* Reduced motion: no ambient animation at all, the grid and light stay as drawn. */
@media (prefers-reduced-motion: reduce) {
  .ambient-sweep,
  .ambient-pulse {
    animation: none !important;
    opacity: 0;
  }
}
</style>
