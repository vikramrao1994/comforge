<script setup lang="ts">
/**
 * The hero's constellation (#165): what Comforge connects, drawn with the visual grammar
 * (docs/contributing/website-frontend.md#visual-grammar). Your repository sits at the centre;
 * the records agents work with (decisions, rules, evidence, artifacts, pull requests) are on the
 * inner orbit; the ways in (MCP over HTTP or stdio, the CLI) are on the outer one. Every node is a
 * link to the chapter that shows it, so the picture is also the page's map.
 *
 * Static and server-rendered: the geometry (SVG) is decorative and aria-hidden; the labels are a
 * real list of links laid over it, so the relationships read without the drawing, without
 * JavaScript and in a screen reader. Nothing here moves; the hero's one motion stays the ambient
 * ripple.
 */
import { CONSTELLATION } from "~/utils/homepage";

const W = 400;
const H = 300;
const C = { x: 200, y: 150 };
const ORBIT = { records: { rx: 112, ry: 74 }, paths: { rx: 182, ry: 128 } };
const at = (o: { rx: number; ry: number }, angle: number) => {
  const r = (angle * Math.PI) / 180;
  return { x: C.x + o.rx * Math.cos(r), y: C.y + o.ry * Math.sin(r) };
};
const records = CONSTELLATION.records.map((n) => ({ ...n, ...at(ORBIT.records, n.angle), kind: "record" as const }));
const paths = CONSTELLATION.paths.map((n) => ({ ...n, ...at(ORBIT.paths, n.angle), kind: "path" as const }));
/** A label sits beside its node, on the side away from the centre. */
const place = (n: { x: number; y: number }) => ({
  left: `${(n.x / W) * 100}%`,
  top: `${(n.y / H) * 100}%`,
  transform: `translate(${n.x < C.x - 8 ? "calc(-100% - 10px)" : n.x > C.x + 8 ? "10px" : "-50%"}, ${Math.abs(n.x - C.x) <= 8 ? (n.y < C.y ? "calc(-100% - 8px)" : "8px") : "-50%"})`,
});
</script>

<template>
  <nav class="constellation relative mx-auto aspect-[4/3] w-full max-w-[34rem]" aria-label="What Comforge connects" data-testid="constellation">
    <svg class="absolute inset-0 h-full w-full overflow-visible" :viewBox="`0 0 ${W} ${H}`" aria-hidden="true">
      <ellipse class="orbit" :cx="C.x" :cy="C.y" :rx="ORBIT.records.rx * 0.55" :ry="ORBIT.records.ry * 0.55" />
      <ellipse class="orbit" :cx="C.x" :cy="C.y" :rx="ORBIT.records.rx" :ry="ORBIT.records.ry" />
      <ellipse class="orbit orbit-outer" :cx="C.x" :cy="C.y" :rx="ORBIT.paths.rx" :ry="ORBIT.paths.ry" />
      <line v-for="n in records" :key="`r-${n.label}`" class="spoke" :x1="C.x" :y1="C.y" :x2="n.x" :y2="n.y" />
      <line v-for="n in paths" :key="`p-${n.label}`" class="spoke spoke-path" :x1="C.x" :y1="C.y" :x2="n.x" :y2="n.y" />
      <circle v-for="n in records" :key="`rn-${n.label}`" class="node" :cx="n.x" :cy="n.y" r="4" />
      <rect v-for="n in paths" :key="`pn-${n.label}`" class="node-path" data-on :x="n.x - 4" :y="n.y - 4" width="8" height="8" :transform="`rotate(45 ${n.x} ${n.y})`" />
      <rect class="mark" :x="C.x - 24" :y="C.y - 24" width="48" height="48" rx="10" />
      <text class="mark-glyph" :x="C.x" :y="C.y + 6" text-anchor="middle">&gt;_</text>
    </svg>
    <ul class="contents">
      <li class="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-8 text-center">
        <span class="whitespace-nowrap font-mono text-xs text-muted">your repository</span>
      </li>
      <li v-for="n in [...records, ...paths]" :key="`${n.kind}-${n.label}`" class="absolute" :style="place(n)">
        <NuxtLink :to="n.to" class="node-link" :class="n.kind === 'path' ? 'node-link-path' : ''" :data-kind="n.kind">{{ n.label }}</NuxtLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.orbit {
  fill: none;
  stroke: var(--site-connector);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.orbit-outer { stroke-dasharray: 2 5; }
.spoke {
  stroke: var(--site-connector);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.spoke-path { stroke-dasharray: 2 4; }
.node { fill: var(--site-node); }
/* A way in is a live path: a diamond (not a dot), named in mono, and stroked with the signal. */
.node-path[data-on] {
  fill: var(--ui-bg);
  stroke: var(--site-signal);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
.mark { fill: var(--ui-primary); }
.mark-glyph {
  fill: var(--ui-bg);
  font-family: var(--font-mono);
  font-size: 17px;
  font-weight: 700;
}
.node-link {
  display: inline-flex;
  min-height: 1.5rem;
  align-items: center;
  white-space: nowrap;
  border-radius: var(--ui-radius);
  padding: 0 0.25rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  text-underline-offset: 3px;
}
.node-link:hover { text-decoration: underline; }
.node-link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
/* The ways in are named in mono, like the commands they are. */
.node-link-path {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--ui-text-toned);
}
@media (max-width: 639px) {
  .node-link { font-size: 0.75rem; }
  .node-link-path { font-size: 0.6875rem; }
}
</style>
