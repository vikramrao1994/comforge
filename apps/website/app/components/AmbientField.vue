<script setup lang="ts">
// The homepage's one ambient scene (docs/contributing/website-frontend.md#ambient-scene): a
// sparse, irregular field of star-like dots in the slate tokens, behind the hero's content.
// Decorative only (aria-hidden, no pointer events, never moves text or controls). The field is
// deterministic CSS: no random numbers, so the server and the client draw the same field.
//
// Motion, finite: one ripple from the centre outwards (--motion-ambient), played once and never
// replayed (not on hover, focus, theme change, resize or a return to the top). Four rings of the
// same field light up in turn and fade; the dots themselves never move. It runs only when armed
// here: never without JavaScript, with reduced motion (at startup or when the preference changes)
// or without IntersectionObserver; it is paused while the scene is off screen or the page is
// hidden. No timer and no frame loop.
const root = ref<HTMLElement | null>(null);
const reduced = useReducedMotion();
const { observed, visible } = useSceneVisibility(root);
// Armed once, after mount; a change to reduced motion disarms it for good (it settles, static).
const armed = ref(false);
onMounted(() => {
  armed.value = observed.value && !reduced.value;
});
watch(reduced, (r) => {
  if (r) armed.value = false;
});
</script>

<template>
  <div
    ref="root"
    class="ambient pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    aria-hidden="true"
    data-testid="ambient-field"
    :data-armed="armed ? '' : undefined"
    :data-paused="visible ? undefined : ''"
  >
    <div class="ambient-stars absolute inset-0" />
    <div v-for="i in 4" :key="i" class="ambient-ring ambient-stars absolute inset-0" />
  </div>
</template>

<style scoped>
.ambient {
  /* Where the ripple starts: the centre of the hero's text. */
  --origin: 50% 38%;
}
/* The field: eight dots, each repeating on its own tile; the tiles' sizes share no factor, so
   the pattern does not visibly repeat. Drawn once; a ring is the same field, brighter. */
.ambient-stars {
  --star: color-mix(in srgb, var(--ui-text-muted) 42%, transparent);
  --s: radial-gradient(var(--star) 0.75px, transparent 1.25px);
  --m: radial-gradient(var(--star) 1.1px, transparent 1.6px);
  --fade: radial-gradient(ellipse 62% 70% at var(--origin), black 35%, transparent 82%);
  background-image: var(--s), var(--m), var(--s), var(--s), var(--m), var(--s), var(--s), var(--m);
  background-size: 173px 173px, 197px 197px, 229px 229px, 251px 251px, 283px 283px, 313px 313px, 347px 347px, 379px 379px;
  background-position: 23px 41px, 97px 13px, 151px 88px, 61px 172px, 211px 59px, 7px 251px, 289px 117px, 131px 301px;
  mask-image: var(--fade);
}
/* A ring of the ripple: the field, brighter, inside one band around the origin; invisible at rest. */
.ambient-ring {
  --star: color-mix(in srgb, var(--ui-text-toned) 85%, transparent);
  --fade: radial-gradient(circle at var(--origin), transparent calc(var(--r) - 90px), black var(--r), transparent calc(var(--r) + 90px));
  background-color: color-mix(in srgb, var(--ui-text-muted) 5%, transparent);
  transform-origin: var(--origin);
  opacity: 0;
}
.ambient-ring:nth-of-type(2) { --r: 110px; --i: 0; }
.ambient-ring:nth-of-type(3) { --r: 290px; --i: 1; }
.ambient-ring:nth-of-type(4) { --r: 490px; --i: 2; }
.ambient-ring:nth-of-type(5) { --r: 720px; --i: 3; }
[data-armed] .ambient-ring {
  animation: ambient-ripple calc(var(--motion-ambient) * 0.55) var(--motion-ease-standard) 1 both;
  animation-delay: calc(var(--motion-ambient) * 0.15 * var(--i));
}
[data-paused] * {
  animation-play-state: paused;
}
@keyframes ambient-ripple {
  0% { opacity: 0; transform: scale(0.96); }
  40% { opacity: 1; }
  100% { opacity: 0; transform: scale(1); }
}
/* Reduced motion: no ambient animation at all, the field stays as drawn. */
@media (prefers-reduced-motion: reduce) {
  .ambient-ring {
    animation: none !important;
    opacity: 0;
  }
}
</style>
