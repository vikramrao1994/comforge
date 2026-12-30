<script setup lang="ts">
/**
 * The hero's row of figures as the camera sees it (issue #239), drawn as SVG. It decides nothing: where everything
 * is at a moment is utils/handoffWorld.ts. Each figure keeps its own group and each name its own element for as
 * long as it is in the picture, so a step changes where they are and never which they are. Hidden from assistive
 * technology, which is told the same in words (`saidOf`).
 */
import type { Party, Scene } from "../../lib/scenes";
import { BOX, type Detail, type Shape } from "../utils/handoffMotion";
import { roleOf, saidOf } from "../utils/handoffProjection";
import { drawn, GATE, placeOf, type State } from "../utils/handoffWorld";

const props = withDefaults(defineProps<{ scenes: readonly Scene[]; scene: Scene; view: State; /** Covered by the canvas: the picture rests here, while the names over it go on. */ rest?: State | null; /** Where the token was, for its wake. */ was?: readonly (readonly [number, number])[]; detail?: Detail }>(), { detail: 1, rest: null, was: () => [] });
const parts = computed(() => drawn(props.rest ?? props.view, props.detail, props.rest ? [] : props.was));
/** Everybody in the row, once, by the name that the steps give them. */
const people = [...new Map(props.scenes.flatMap((s) => [s.from, s.to]).map((p: Party) => [roleOf(p), p.who] as const))];
const n = (v: number) => Math.round(v * 10) / 10;
const across = (x: number) => `${n((100 * (x - (props.view[0] ?? 0))) / BOX.w)}%`;
const box = ([x, y, w, h, r, turn]: Shape) => ({ x: n(x - w), y: n(y - h), width: n(2 * w), height: n(2 * h), rx: n(Math.min(r, w, h)), transform: n(turn) ? `rotate(${n(turn)})` : undefined });
const here = (role: string) => role === roleOf(props.scene.from) || role === roleOf(props.scene.to);
/** Said over the gate while it is shut on a commit, as soon as the failure is seen. */
const stopped = computed(() => (props.scene.boundary && (props.view[5] ?? 0) > 0.5 ? props.scene.boundary.label : ""));
</script>

<template>
  <div class="stage">
    <p class="sr-only">{{ saidOf(scene) }}</p>
    <div class="stage-box" aria-hidden="true">
      <svg :viewBox="`0 ${BOX.y} ${BOX.w} ${BOX.h}`"><g v-for="p in parts" :key="p.id" :data-part="p.id"><rect v-for="(s, i) in p.shapes" :key="i" v-bind="box(s)" :class="`i${s[6]}`" /></g></svg>
      <slot />
      <span v-if="stopped" class="world-stop" :style="{ right: `calc(100% - ${across(placeOf('checks') + GATE)})` }">{{ stopped }}</span>
    </div>
    <p class="stage-names world-names" aria-hidden="true"><span v-for="[role, who] in people" :key="role" :data-here="here(role) || undefined" :style="{ left: across(placeOf(role)) }">{{ who }}</span><b>{{ scene.object.label }}</b></p>
  </div>
</template>

<style>
/* Not scoped, as HandoffStage: an attribute on every element costs the homepage document. The inks are there. */
.world-names { position: relative; justify-content: center; overflow: clip; }
.world-names span { position: absolute; width: 26%; transform: translateX(-50%); }
/* Who goes by on the way to another step goes by behind it. */
.world-names b { z-index: 1; background: var(--ui-bg); }
.world-stop { position: absolute; top: 0; padding-right: 6px; color: var(--ui-error); font-size: min(0.75rem, 5vw); font-weight: 600; line-height: 1.2; }
@media (min-width: 640px) { .world-stop { font-size: 0.9375rem; } }
/* Large text: only who takes part in this step, beside each other in the drawing's order; and where a line holds a
   word or two (320 px at 200 %), under each other. */
@container (max-width: 14rem) {
  .world-names { justify-content: space-between; }
  .world-names span { position: static; transform: none; }
  .world-names span:not([data-here]) { display: none; }
  .world-names b { order: 1; }
  .world-names [data-here] ~ [data-here] { order: 2; }
}
</style>
