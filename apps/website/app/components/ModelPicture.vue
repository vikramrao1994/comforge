<script setup lang="ts">
/**
 * The bounded model's picture (issue #239, R3): its states and transitions, the way taken, the token, the result, and
 * the engine that watches. It draws one moment and decides nothing (utils/modelScene.ts). A part of its own because
 * nothing of it is on the page that the server sends.
 */
import type { ModelGraph } from "../../lib/modelGraph";
import type { Shape } from "../utils/handoffMotion";
import { engineShapes, type Picture, pointsOf, seenOf, tokenShapes } from "../utils/modelScene";

const props = defineProps<{ graph: ModelGraph; view: Picture; /** The states that were walked through. */ way: readonly number[] }>();
const all = pointsOf(props.graph);
const n = (v: number) => Math.round(v * 10) / 10;
const box = ([x, y, w, h, r, turn, ink]: Shape) => ({ x: n(x - w), y: n(y - h), width: n(2 * w), height: n(2 * h), rx: n(Math.min(r, w, h)), transform: n(turn) ? `rotate(${n(turn)})` : undefined, class: `i${ink}` });
const line = (a: number, b: number) => `M${all[a]?.x} ${all[a]?.y}L${all[b]?.x} ${all[b]?.y}`;
const dots = (layer: readonly { x: number; y: number }[]) => layer.map((p) => `M${p.x} ${p.y}h0`).join("");
const edges = props.graph.edges.map(([a, b]) => line(a, b)).join("");
const taken = computed(() => props.way.slice(1).map((b, i) => line(props.way[i] ?? 0, b)).join(""));
const end = all[props.graph.trace.at(-1) ?? 0] ?? { x: 0, y: 0 };
</script>

<template>
      <svg viewBox="0 0 470 200">
        <path :d="edges" class="model-edges" />
        <path v-for="(l, d) in graph.layers" :key="d" :d="dots(l)" class="model-states" :style="{ opacity: 0.35 + 0.65 * seenOf(view, d, graph.layers.length) }" :data-seen="seenOf(view, d, graph.layers.length) === 1 || undefined" />
        <path :d="taken" class="model-way" />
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
