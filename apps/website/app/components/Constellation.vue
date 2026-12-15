<script setup lang="ts">
/**
 * The hero's constellation (#165): what Comforge connects, drawn with the visual grammar
 * (docs/contributing/website-frontend.md#visual-grammar). Your repository sits at the centre;
 * the records agents work with (decisions, rules, evidence, artifacts, pull requests) are on the
 * inner orbit; the tools you already have (your agents, GitHub) are on the outer one, each a live
 * path into the same repository. Every node is a link to the chapter that shows it, so the
 * picture is also the page's map.
 *
 * Static and server-rendered: the geometry (SVG) is decorative and aria-hidden; the labels are a
 * real list of links laid over it, so the relationships read without the drawing, without
 * JavaScript and in a screen reader. It is the hero's signature visual (revision 1 of #165): large,
 * on the hero's grid, the ways in drawn as live paths. Nothing here moves; the hero's one motion stays the ambient
 * ripple.
 *
 * Styled with utilities, so it adds no scoped CSS to the document's head. The page places it with
 * `hydrate-never`: it is links and geometry, with nothing to hydrate, so its code stays out of the
 * page's preloaded chunk.
 */
import { CONSTELLATION } from "~/utils/connected";

const W = 640;
const H = 440;
const C = { x: 320, y: 222 };
const ORBIT = { records: { rx: 196, ry: 118 }, paths: { rx: 296, ry: 190 } };
const at = (o: { rx: number; ry: number }, angle: number) => {
  const r = (angle * Math.PI) / 180;
  return { x: C.x + o.rx * Math.cos(r), y: C.y + o.ry * Math.sin(r) };
};
const records = CONSTELLATION.records.map((n) => ({ ...n, ...at(ORBIT.records, n.angle), kind: "record" as const }));
const paths = CONSTELLATION.tools.map((n) => ({ ...n, ...at(ORBIT.paths, n.angle), kind: "path" as const }));
/**
 * Where a label sits relative to its node, as custom properties: stacked above or below it on a
 * narrow screen (so no label leaves the frame), and for a record beside it, away from the centre,
 * from `sm` up. A tool's label is always stacked.
 */
const place = (n: { x: number; y: number; kind: "record" | "path" }) => {
  const stackY = n.y < C.y ? "calc(-100% - 8px)" : "8px";
  const beside = n.kind === "record" && Math.abs(n.x - C.x) > 8;
  return {
    left: `${(n.x / W) * 100}%`,
    top: `${(n.y / H) * 100}%`,
    "--nx": "-50%",
    "--ny": stackY,
    "--sx": beside ? (n.x < C.x ? "calc(-100% - 10px)" : "10px") : "-50%",
    "--sy": beside ? "-50%" : stackY,
  };
};
</script>

<template>
  <nav class="@container relative mx-auto aspect-[64/44] w-full max-w-[40rem] lg:max-w-none" aria-label="What Comforge connects" data-testid="constellation">
    <!-- A restrained glow where the paths meet: the signal at low strength, nothing else coloured. -->
    <div class="absolute inset-0 bg-[radial-gradient(ellipse_38%_42%_at_50%_50%,color-mix(in_srgb,var(--site-signal)_14%,transparent),transparent)]" aria-hidden="true" />
    <svg class="absolute inset-0 h-full w-full overflow-visible" :viewBox="`0 0 ${W} ${H}`" aria-hidden="true">
      <g class="fill-none stroke-(--site-connector)">
        <ellipse :cx="C.x" :cy="C.y" :rx="ORBIT.records.rx * 0.5" :ry="ORBIT.records.ry * 0.5" />
        <ellipse :cx="C.x" :cy="C.y" :rx="ORBIT.records.rx" :ry="ORBIT.records.ry" />
        <ellipse class="[stroke-dasharray:2_6]" :cx="C.x" :cy="C.y" :rx="ORBIT.paths.rx" :ry="ORBIT.paths.ry" />
        <line v-for="n in records" :key="`r-${n.label}`" :x1="C.x" :y1="C.y" :x2="n.x" :y2="n.y" />
      </g>
      <!-- A tool is a live path: drawn in the signal into the repository, ending in a diamond
           (not a dot) and named in mono. -->
      <g data-on class="stroke-(--site-signal)">
        <line v-for="n in paths" :key="`p-${n.label}`" class="opacity-70" :x1="C.x" :y1="C.y" :x2="n.x" :y2="n.y" />
        <rect
          v-for="n in paths"
          :key="`pn-${n.label}`"
          class="fill-(--ui-bg) stroke-[1.5]"
          :x="n.x - 5"
          :y="n.y - 5"
          width="10"
          height="10"
          :transform="`rotate(45 ${n.x} ${n.y})`"
        />
      </g>
      <circle v-for="n in records" :key="`rn-${n.label}`" class="fill-(--site-node)" :cx="n.x" :cy="n.y" r="5" />
      <rect class="fill-(--ui-primary)" :x="C.x - 34" :y="C.y - 34" width="68" height="68" rx="14" />
      <text class="fill-(--ui-bg) font-mono text-[24px] font-bold" :x="C.x" :y="C.y + 8" text-anchor="middle">&gt;_</text>
    </svg>
    <ul class="contents">
      <li class="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-[clamp(1.75rem,5.5cqw,3.25rem)] text-center">
        <span class="whitespace-nowrap rounded bg-default px-1.5 font-mono text-xs text-muted">your repository</span>
      </li>
      <li v-for="n in [...records, ...paths]" :key="`${n.kind}-${n.label}`" class="absolute [transform:translate(var(--nx),var(--ny))] sm:[transform:translate(var(--sx),var(--sy))]" :style="place(n)">
        <NuxtLink
          :to="n.to"
          class="inline-flex min-h-6 items-center whitespace-nowrap pointer-coarse:min-h-11 rounded-(--ui-radius) px-1 underline-offset-[3px] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-primary)"
          :class="n.kind === 'path' ? 'font-mono text-[0.6875rem] font-medium text-toned sm:text-sm' : 'text-xs font-semibold text-highlighted sm:text-base'"
          :data-kind="n.kind"
        >{{ n.label }}</NuxtLink>
      </li>
    </ul>
  </nav>
</template>
