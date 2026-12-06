<script setup lang="ts">
/**
 * The site's signature motif: Comforge's four layers (context, governance, artifacts, ledger) as
 * a stack of hexagonal plates on one spine, echoing the hexagon of the logo. Decorative only: the
 * consumer names the layers in text and marks the active one with aria-current; this drawing is
 * hidden from assistive technology. `stretch` lets the plates line up with four equal rows of
 * any height (the workflow); `leaders` draws a connector from each plate to its row.
 */
const props = withDefaults(defineProps<{ active?: number[]; leaders?: boolean; stretch?: boolean }>(), {
  active: () => [],
  leaders: false,
  stretch: false,
});

const LAYERS = 4;
const ROW = 46; // one row of the viewBox per layer
const CX = 38;
const W = 32; // half width of a plate
const H = 12; // half depth of its top face
const T = 8; // thickness
const width = computed(() => (props.leaders ? 96 : 76));
const plates = Array.from({ length: LAYERS }, (_, i) => {
  const mid = ROW / 2 + ROW * i; // the row's centre line
  const y = mid - T / 2; // centre of the top face
  return {
    mid,
    top: `M${CX - W} ${y}L${CX - W / 2} ${y - H}H${CX + W / 2}L${CX + W} ${y}L${CX + W / 2} ${y + H}H${CX - W / 2}Z`,
    side: `M${CX - W} ${y}L${CX - W / 2} ${y + H}H${CX + W / 2}L${CX + W} ${y}V${y + T}L${CX + W / 2} ${y + H + T}H${CX - W / 2}L${CX - W} ${y + T}Z`,
    spine: i < LAYERS - 1 ? `M${CX} ${y + H + T}V${y + ROW - H}` : "",
  };
});
</script>

<template>
  <svg class="forge-stack" :viewBox="`0 0 ${width} ${ROW * LAYERS}`" :preserveAspectRatio="stretch ? 'none' : 'xMidYMid meet'" aria-hidden="true" focusable="false">
    <g v-for="(p, i) in plates" :key="i" class="plate" :class="{ on: active.includes(i) }">
      <path v-if="p.spine" class="spine" :d="p.spine" />
      <path class="side" :d="p.side" />
      <path class="top" :d="p.top" />
      <path v-if="leaders" class="leader" :d="`M${CX + W} ${p.mid}H${width}`" />
    </g>
  </svg>
</template>

<style scoped>
/* Linework at the node edge contrast (about 3:1 on the canvas); the active plate is filled, so
   the state is carried by shape and weight as well as colour. */
.forge-stack { overflow: visible; }
.forge-stack path { vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke: color-mix(in oklab, var(--ui-text-muted) 85%, var(--ui-bg)); stroke-width: 1.25; transition: fill var(--motion-base) var(--motion-ease-standard), stroke var(--motion-base) var(--motion-ease-standard); }
.top { fill: var(--ui-bg); }
.side { fill: var(--ui-bg-accented); }
.spine, .leader { fill: none; }
.spine { stroke-dasharray: 2 3; }
.on .top { fill: var(--ui-primary); stroke: var(--ui-primary); }
.on .side { fill: color-mix(in oklab, var(--ui-primary) 55%, var(--ui-bg)); stroke: var(--ui-primary); }
.on .leader { stroke: var(--ui-primary); stroke-width: 2; }
</style>
