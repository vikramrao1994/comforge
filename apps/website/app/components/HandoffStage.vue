<script setup lang="ts">
/**
 * One recorded step, drawn (issue #227, R4 and R5): who stands at each end, the thing between them, and where it
 * stopped. The homepage's own drawing (Comforge Studio keeps HandoffLine). It decides nothing: what may be
 * said is utils/handoffProjection.ts, where everything is at `progress` is utils/handoffMotion.ts. Hidden
 * from assistive technology, which is told the same in words (`saidOf`).
 */
import type { Scene } from "../../lib/scenes";
import { BARRIER, BOX, type Detail, flipped, type Shape, shapesOf } from "../utils/handoffMotion";
import { handoffOf, saidOf } from "../utils/handoffProjection";

const props = withDefaults(defineProps<{ scene: Scene; /** 1: the still picture. */ progress?: number; detail?: Detail }>(), { progress: 1, detail: 1 });
const handoff = computed(() => handoffOf(props.scene));
const back = computed(() => flipped(handoff.value));
const shapes = computed(() => shapesOf(handoff.value, props.progress, props.detail));
/** As they stand, from left to right: what is sent back comes from the right. */
const ends = computed(() => (back.value ? [props.scene.to, props.scene.from] : [props.scene.from, props.scene.to]));
/** A tenth where it moves; a still further down the page is sent in whole units, which cost less. */
const unit = props.detail ? 10 : 1;
const n = (v: number) => Math.round(v * unit) / unit;
const box = ([x, y, w, h, r, turn]: Shape) => ({ x: n(x - w), y: n(y - h), width: n(2 * w), height: n(2 * h), rx: n(Math.min(r, w, h)), transform: n(turn) ? `rotate(${n(turn)})` : undefined });
</script>

<template>
  <div class="stage" :data-way="back ? 'back' : 'forward'">
    <p class="sr-only">{{ saidOf(scene) }}</p>
    <div class="stage-box" aria-hidden="true">
      <svg :viewBox="`0 ${BOX.y} ${BOX.w} ${BOX.h}`"><rect v-for="(s, i) in shapes" :key="i" v-bind="box(s)" :class="`i${s[6]}`" /></svg>
      <slot />
      <span v-if="scene.boundary" class="stage-stop" :data-unknown="scene.boundary.unknown || undefined" :style="{ left: `${(100 * BARRIER.x) / BOX.w}%` }">{{ scene.boundary.label }}</span>
    </div>
    <!-- What passes, in words, between the two names: the token is only its sign, and nothing can lie on it. -->
    <p class="stage-names" aria-hidden="true"><span>{{ ends[0]?.who }}</span><b>{{ scene.object.label }}</b><span>{{ ends[1]?.who }}<small v-if="handoff.outcome === 'blocked'">not reached</small></span></p>
  </div>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document,
   which has a budget (#227, R3). The inks by number (utils/handoffMotion.ts); a robot has
   the colour of an agent without a brand of its own (main.css): the runs name roles, not products. */
.stage { --agent: var(--agent-custom); --client: color-mix(in oklab, var(--ui-info) 55%, var(--ui-text-dimmed)); }
.stage-box { position: relative; }
.stage svg { display: block; width: 100%; }
/* Each turns about its own centre: said once here, not with every shape. */
.stage rect { transform-box: fill-box; transform-origin: center; }
.stage-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; }
/* From the first finished frame, over the same picture; the SVG leaves once it is covered. */
.stage[data-lit] .stage-canvas { opacity: 1; transition: opacity var(--motion-fast) var(--motion-ease-standard); }
.stage[data-lit] svg { visibility: hidden; transition: visibility var(--motion-fast); }
.i0 { fill: var(--border-subtle); } .i1 { fill: var(--agent); } .i2 { fill: color-mix(in oklab, var(--agent) 72%, var(--site-code-bg)); } .i3 { fill: color-mix(in oklab, var(--agent) 45%, white); } .i4 { fill: var(--site-code-bg); } .i5 { fill: var(--site-code-fg); } .i6 { fill: var(--ui-bg-accented); } .i7 { fill: var(--ui-text-dimmed); } .i8 { fill: var(--ui-success); } .i9 { fill: var(--ui-error); } .i10 { fill: var(--client); } .i11 { fill: color-mix(in oklab, var(--client) 72%, var(--site-code-bg)); } .i12 { fill: color-mix(in oklab, var(--client) 45%, white); } .i13 { fill: var(--ui-bg); } .i14 { fill: var(--ui-text-highlighted); }
.stage-stop { position: absolute; top: 0; right: 0; padding-left: 6px; color: var(--ui-error); font-size: min(0.75rem, 5vw); font-weight: 600; line-height: 1.2; }
/* Nothing was stopped: what is known ends here. */
.stage-stop[data-unknown] { color: var(--ui-text-toned); }
/* Two lines are kept for a name, so that nothing under it moves from one step to the next. */
.stage-names { display: flex; flex-wrap: wrap; min-height: 2.75rem; justify-content: space-between; gap: 0.125rem 0; padding-top: 0.25rem; border-top: 2px solid var(--ui-text-highlighted); font-size: clamp(0.6875rem, 3vw, 0.75rem); font-weight: 600; color: var(--ui-text-highlighted); }
.stage-names span { width: 26.4%; min-width: min-content; text-align: center; line-height: 1.25; }
.stage-names b { align-self: start; max-width: 46%; padding: 1px 6px; border: 1px solid var(--ui-border-accented); border-radius: 6px; text-align: center; line-height: 1.25; }
.stage-names small { display: block; font-weight: 400; color: var(--ui-text-toned); }
@media (min-width: 640px) { .stage-stop { font-size: 0.9375rem; } .stage-names { font-size: 0.875rem; } }
</style>
