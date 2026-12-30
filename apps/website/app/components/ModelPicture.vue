<script setup lang="ts">
/**
 * The bounded model's picture (issue #239, R3): its states and transitions, the way taken, the token, the result, and
 * the engine that watches. It draws one moment and decides nothing (utils/modelScene.ts). A part of its own because
 * nothing of it is on the page that the server sends.
 */
import type { ModelGraph } from "../../lib/modelGraph";
import type { Shape } from "../utils/handoffMotion";
import { engineShapes, type Picture, seenOf, tokenShapes, wayOf } from "../utils/modelScene";

const props = defineProps<{ graph: ModelGraph; view: Picture; /** Which of the two is on it. */ after: boolean }>();
const seen = computed(() => (props.after ? props.graph.after : props.graph.before));
type Point = { x: number; y: number };
const n = (v: number) => Math.round(v * 10) / 10;
const box = ([x, y, w, h, r, turn, ink]: Shape) => ({ x: n(x - w), y: n(y - h), width: n(2 * w), height: n(2 * h), rx: n(Math.min(r, w, h)), transform: n(turn) ? `rotate(${n(turn)})` : undefined, class: `i${ink}` });
/** Within a column a transition goes round the states between its ends, so that it does not seem to join them. */
const line = (a: Point, b: Point) => (a.x === b.x ? `M${a.x} ${a.y}Q${a.x + 10 + Math.abs(a.y - b.y) / 5} ${(a.y + b.y) / 2} ${b.x} ${b.y}` : `M${a.x} ${a.y}L${b.x} ${b.y}`);
const dots = (layer: readonly Point[]) => layer.map((p) => `M${p.x} ${p.y}h0`).join("");
const edges = computed(() => seen.value.edges.map(([a, b]) => line(a, b)).join(""));
const way = computed(() => wayOf(props.graph, props.view).map((p, i) => `${i ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join(""));
const end = props.graph.trace.at(-1) ?? { x: 0, y: 0 };
</script>

<template>
      <svg viewBox="0 0 470 200">
        <path :d="edges" class="model-edges" />
        <path v-for="(l, d) in seen.layers" :key="d" :d="dots(l)" class="model-states" :style="{ opacity: 0.35 + 0.65 * seenOf(view, d, seen.layers.length) }" :data-seen="after && seenOf(view, d, seen.layers.length) === 1 || undefined" />
        <path :d="way" class="model-way" />
        <circle v-if="(view[3] ?? 0) > 0.01" :cx="end.x" :cy="end.y" :r="n(17 * (view[3] ?? 0))" class="model-end i9" data-result="counterexample" />
        <circle v-if="(view[4] ?? 0) > 0.01" :cx="end.x" :cy="end.y" :r="n(17 * (view[4] ?? 0))" class="model-end i8" data-result="proved" />
        <rect v-for="(s, i) in [...tokenShapes(view), ...engineShapes(view)]" :key="i" v-bind="box(s)" />
      </svg>
</template>

<style>
.model-stage path { fill: none; stroke-linecap: round; }
.model-edges { stroke: var(--border-subtle); stroke-width: 1; }
.model-states { stroke: var(--ui-text-dimmed); stroke-width: 6; }
.model-states[data-seen] { stroke: var(--ui-success); }
.model-way { stroke: var(--ui-text-highlighted); stroke-width: 2.5; }
.model-end { opacity: 0.35; }
</style>
