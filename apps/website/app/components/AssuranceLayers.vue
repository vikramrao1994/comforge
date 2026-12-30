<script setup lang="ts">
/**
 * Four of the five layers of assurance (issue #239): for each what is asked, one picture, how it can end, and where it
 * stands. The pictures are recorded steps at rest (lib/scenes.ts) and the recorded model. Server-rendered and never
 * hydrated: they are read, not played. The fifth layer, behavior, is played: it is ModelExample, after these.
 */
import data from "../../.generated/data/scenes.json";
import { ORIGINS, type Scene } from "../../lib/scenes";
import { LAYERS } from "../utils/homepage";
import { wordOf } from "../utils/handoffProjection";

const SCENES = (data as unknown as { capabilities: Scene[] }).capabilities;
const layers = LAYERS.map((l) => ({ ...l, scene: SCENES.find((s) => s.id === l.id) })).filter((l): l is typeof l & { scene: Scene } => !!l.scene);
</script>

<template>
  <ul class="capabilities" data-testid="capabilities">
    <li v-for="l in layers" :key="l.id" class="capability" :data-capability="l.id">
      <h3 class="flex flex-wrap items-baseline justify-between gap-x-4 text-xl font-semibold tracking-tight text-highlighted">{{ l.title }} <small class="text-sm font-normal text-muted">{{ l.adoption }}</small></h3>
      <p class="mt-1 text-toned">{{ l.asks }}</p>
      <HandoffStage :scene="l.scene" :detail="0" class="mt-4" />
      <p class="mt-3 text-sm text-toned">{{ l.scene.text }}</p>
      <p class="capability-foot">
        <span>{{ wordOf(l.scene) }} · {{ ORIGINS[l.scene.origin] }}</span>
        <NuxtLink :to="l.link.to" no-prefetch class="capability-link">{{ l.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
      </p>
    </li>
  </ul>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). */
.capabilities { display: grid; gap: 0 3rem; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 900px) {
  .capabilities { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
/* Grouped by type, space and a hairline: no card inside a band. */
.capability-foot { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 1rem; margin-top: auto; padding-top: 0.75rem; color: var(--ui-text-muted); font-size: 0.875rem; }
.capability-link { display: inline-flex; min-height: 2.75rem; align-items: center; gap: 0.25rem; color: var(--ui-text-highlighted); font-weight: 600; text-underline-offset: 4px; }
.capability-link:hover { text-decoration: underline; }
.capability { display: flex; flex-direction: column; min-width: 0; padding-block: 1.75rem; border-top: 1px solid var(--ui-border); }
</style>
