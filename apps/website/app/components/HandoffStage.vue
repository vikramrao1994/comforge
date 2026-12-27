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
.stage { --agent: var(--agent-custom); --client: color-mix(in oklab, var(--ui-info) 55%, var(--ui-text-dimmed)); --ink-0: var(--border-subtle); --ink-1: var(--agent); --ink-2: color-mix(in oklab, var(--agent) 72%, var(--site-code-bg)); --ink-3: color-mix(in oklab, var(--agent) 45%, white); --ink-4: var(--site-code-bg); --ink-5: var(--site-code-fg); --ink-6: var(--ui-bg-accented); --ink-7: var(--ui-text-dimmed); --ink-8: var(--ui-success); --ink-9: var(--ui-error); --ink-10: var(--client); --ink-11: color-mix(in oklab, var(--client) 72%, var(--site-code-bg)); --ink-12: color-mix(in oklab, var(--client) 45%, white); --ink-13: var(--ui-bg); --ink-14: var(--ui-text-highlighted); }
.stage-box { position: relative; }
.stage svg { display: block; width: 100%; }
/* Each turns about its own centre: said once here, not with every shape. */
.stage rect { transform-box: fill-box; transform-origin: center; }
.stage-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; }
/* From the first finished frame, over the same picture; the SVG leaves once it is covered. */
.stage[data-lit] .stage-canvas { opacity: 1; transition: opacity var(--motion-fast) var(--motion-ease-standard); }
.stage[data-lit] svg { visibility: hidden; transition: visibility var(--motion-fast); }
.i0 { fill: var(--ink-0); } .i1 { fill: var(--ink-1); } .i2 { fill: var(--ink-2); } .i3 { fill: var(--ink-3); } .i4 { fill: var(--ink-4); } .i5 { fill: var(--ink-5); } .i6 { fill: var(--ink-6); } .i7 { fill: var(--ink-7); } .i8 { fill: var(--ink-8); } .i9 { fill: var(--ink-9); } .i10 { fill: var(--ink-10); } .i11 { fill: var(--ink-11); } .i12 { fill: var(--ink-12); } .i13 { fill: var(--ink-13); } .i14 { fill: var(--ink-14); }
.stage-stop { position: absolute; top: 0; padding-left: 0.375rem; color: var(--ui-error); font-size: 0.75rem; font-weight: 600; white-space: nowrap; }
/* Nothing was stopped: what is known ends here. */
.stage-stop[data-unknown] { color: var(--ui-text-toned); }
/* Two lines are kept for a name, so that nothing under it moves from one step to the next. */
.stage-names { display: flex; overflow-wrap: anywhere; min-height: 2.75rem; justify-content: space-between; padding-top: 0.5rem; border-top: 2px solid var(--ui-text-highlighted); font-size: clamp(0.6875rem, 3vw, 0.75rem); font-weight: 600; color: var(--ui-text-highlighted); }
.stage-names span { width: 26.4%; text-align: center; line-height: 1.25; }
.stage-names b { align-self: start; max-width: 46%; padding: 0.0625rem 0.5rem; border: 1px solid var(--ui-border-accented); border-radius: 6px; text-align: center; line-height: 1.25; }
.stage-names small { display: block; font-weight: 400; color: var(--ui-text-toned); }
@media (min-width: 640px) { .stage-stop { font-size: 0.9375rem; } .stage-names { font-size: 0.875rem; } }
</style>
