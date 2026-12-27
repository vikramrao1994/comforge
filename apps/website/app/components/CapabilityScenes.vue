<script setup lang="ts">
/**
 * Six things Comforge does, each as one gesture and one sentence (issue #227, R3), with the way to the
 * chapter or guide that shows it in full. Drawings at rest, server-rendered and never hydrated: they
 * are read, not played. Five are recorded steps; the one that is a schematic says so.
 */
import "../assets/css/actors.css";
import data from "../../.generated/data/scenes.json";
import { ORIGINS, type Scene } from "../../lib/scenes";
import { CAPABILITIES } from "../utils/homepage";
import { lineOf, OUTCOMES } from "../utils/sceneLine";

const SCENES = (data as unknown as { capabilities: Scene[] }).capabilities;
const blocks = CAPABILITIES.map((c) => ({ ...c, scene: SCENES.find((s) => s.id === c.id) })).filter((c): c is typeof c & { scene: Scene } => !!c.scene);
</script>

<template>
  <ul class="capabilities" data-testid="capabilities">
    <li v-for="c in blocks" :key="c.id" class="capability" :data-capability="c.id">
      <h3 class="text-xl font-semibold tracking-tight text-highlighted">{{ c.title }}</h3>
      <HandoffLine :line="lineOf(c.scene)" :size="44" class="mt-4" />
      <p class="capability-foot">
        <span>{{ OUTCOMES[c.scene.outcome] }} · {{ ORIGINS[c.scene.origin] }}</span>
        <NuxtLink :to="c.link.to" no-prefetch class="capability-link">{{ c.link.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
      </p>
    </li>
  </ul>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). */
/* A page is read, not worked in: more air between who, their prop and the sentence than in Studio. */
.capabilities .flow-end { gap: 8px; }
.capabilities .flow-words { margin-top: 0.5rem; font-size: 1rem; }
.capabilities { display: grid; gap: 0 3rem; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 900px) { .capabilities { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* Grouped by type, space and a hairline: no card inside a band. */
.capability-foot { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 1rem; margin-top: auto; padding-top: 0.75rem; color: var(--ui-text-muted); font-size: 0.875rem; }
.capability-link { display: inline-flex; min-height: 2.75rem; align-items: center; gap: 0.25rem; color: var(--ui-text-highlighted); font-weight: 600; text-underline-offset: 4px; }
.capability-link:hover { text-decoration: underline; }
.capability { display: flex; flex-direction: column; min-width: 0; padding-block: 1.75rem; border-top: 1px solid var(--ui-border); }
</style>
