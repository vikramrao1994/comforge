<script setup lang="ts">
/**
 * One recorded step, drawn (issue #227, R4): who stands at each end, the thing between them, and where it
 * stopped. The homepage's own drawing (Comforge Studio keeps HandoffLine). It decides nothing: what may be
 * said is utils/handoffProjection.ts, where everything is at `progress` is utils/handoffMotion.ts. Hidden
 * from assistive technology, which is told the same in words (`saidOf`).
 */
import type { Scene } from "../../lib/scenes";
import { BOX, flipped, packetAt, type Shape, shapesOf } from "../utils/handoffMotion";
import { handoffOf, saidOf } from "../utils/handoffProjection";

const props = withDefaults(defineProps<{ scene: Scene; /** 1: the still picture. */ progress?: number }>(), { progress: 1 });
const handoff = computed(() => handoffOf(props.scene));
const back = computed(() => flipped(handoff.value));
const shapes = computed(() => shapesOf(handoff.value, props.progress));
const place = computed(() => {
  const t = packetAt(handoff.value, props.progress);
  return back.value ? 1 - t : t;
});
/** As they stand, from left to right: what is sent back comes from the right. */
const ends = computed(() => (back.value ? [props.scene.to, props.scene.from] : [props.scene.from, props.scene.to]));
const n = (v: number) => Math.round(v * 10) / 10;
const box = ([x, y, w, h, r, turn]: Shape) => ({ x: n(x - w), y: n(y - h), width: n(2 * w), height: n(2 * h), rx: n(Math.min(r, w, h)), transform: n(turn) ? `rotate(${n(turn)})` : undefined });
</script>

<template>
  <div class="stage" :data-way="back ? 'back' : 'forward'">
    <p class="sr-only">{{ saidOf(scene) }}</p>
    <div class="stage-box" aria-hidden="true" :data-stop="handoff.outcome === 'blocked' || undefined" :style="{ '--t': place }">
      <svg :viewBox="`0 ${BOX.y} ${BOX.w} ${BOX.h}`"><rect v-for="(s, i) in shapes" :key="i" v-bind="box(s)" :class="`i${s[6]}`" /></svg>
      <slot />
      <i class="stage-way" />
      <span class="stage-packet"><UIcon :name="scene.object.icon" class="size-4 shrink-0" />{{ scene.object.label }}</span>
      <span v-if="scene.boundary" class="stage-stop" :data-unknown="scene.boundary.unknown || undefined">{{ scene.boundary.label }}</span>
    </div>
    <p class="stage-names" aria-hidden="true"><span v-for="e in ends" :key="e.who">{{ e.who }}<small v-if="e === scene.to && handoff.outcome === 'blocked'">not reached</small></span></p>
  </div>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). The inks by number (utils/handoffMotion.ts); a robot has
   the colour of an agent without a brand of its own (main.css): the runs name roles, not products. */
.stage { --agent: var(--agent-custom); --ink-0: var(--border-subtle); --ink-1: var(--agent); --ink-2: color-mix(in oklab, var(--agent) 72%, var(--site-code-bg)); --ink-3: color-mix(in oklab, var(--agent) 45%, white); --ink-4: var(--site-code-bg); --ink-5: var(--site-code-fg); --ink-6: var(--ui-bg-accented); --ink-7: var(--ui-text-dimmed); --ink-8: var(--ui-success); --ink-9: var(--ui-error); }
.stage-box { position: relative; --from: 17%; --to: 79%; }
.stage svg { display: block; width: 100%; }
/* Each turns about its own centre: said once here, not with every shape. */
.stage rect { transform-box: fill-box; transform-origin: center; }
.stage-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; }
/* From the first finished frame, over the same picture; the SVG leaves once it is covered. */
.stage[data-lit] .stage-canvas { opacity: 1; transition: opacity var(--motion-fast) var(--motion-ease-standard); }
.stage[data-lit] svg { visibility: hidden; transition: visibility var(--motion-fast); }
.i0 { fill: var(--ink-0); } .i1 { fill: var(--ink-1); } .i2 { fill: var(--ink-2); } .i3 { fill: var(--ink-3); } .i4 { fill: var(--ink-4); } .i5 { fill: var(--ink-5); } .i6 { fill: var(--ink-6); } .i7 { fill: var(--ink-7); } .i8 { fill: var(--ink-8); } .i9 { fill: var(--ink-9); }
/* The way, with its direction, so that a still picture has one too. */
.stage-way { position: absolute; top: 70%; left: 23%; right: 23%; border-top: 2px solid var(--ui-border-accented); }
.stage-way::after { content: ""; position: absolute; top: -6px; left: 6%; width: 10px; height: 10px; border: solid var(--ui-text-toned); border-width: 2px 2px 0 0; transform: rotate(45deg); }
.stage[data-way="back"] .stage-way { transform: scaleX(-1); }
/* The thing: from the hands of one to the hands of the other, whatever its name is long. */
.stage-packet { position: absolute; top: 70%; left: calc(var(--from) + (var(--to) - var(--from)) * var(--t)); transform: translate(calc(var(--t) * -100%), -50%); display: inline-flex; align-items: center; gap: 0.375rem; padding: 0.3125rem 0.625rem; border: 1px solid var(--ui-text-highlighted); border-radius: 6px; background: var(--ui-bg); color: var(--ui-text-highlighted); font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
/* The way of what was stopped ends before the boundary, whatever its name is long. */
.stage-box[data-stop] { --to: 71%; }
.stage-stop { position: absolute; top: 6%; bottom: 4%; left: 73%; border-left: 3px solid var(--ui-error); padding-left: 0.375rem; color: var(--ui-error); font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
/* Nothing was stopped: what is known ends here. */
.stage-stop[data-unknown] { border-left: 3px dashed var(--ui-text-muted); color: var(--ui-text-toned); }
/* Two lines are kept for a name, so that nothing under it moves from one step to the next. */
@media (max-width: 379px) { .stage-packet, .stage-stop { font-size: 0.6875rem; padding-inline: 0.375rem; } }
.stage-names { display: flex; min-height: 2.75rem; justify-content: space-between; padding-top: 0.5rem; border-top: 2px solid var(--ui-text-highlighted); font-size: clamp(0.625rem, 3vw, 0.75rem); font-weight: 600; color: var(--ui-text-highlighted); }
.stage-names span { width: 26.4%; text-align: center; line-height: 1.25; }
.stage-names small { display: block; font-weight: 400; color: var(--ui-text-toned); }
@media (min-width: 640px) { .stage-box { --from: 24%; --to: 76%; } .stage-packet, .stage-stop { font-size: 0.9375rem; } .stage-names { font-size: 0.875rem; } }
</style>
