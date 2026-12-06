<script setup lang="ts">
import data from "../../.generated/data/benchmarks.json";
import { ARM_LABELS, type Arm, METRICS, type MetricId } from "../../lib/benchmarks";

const g = data.guided;
const arms: Arm[] = ["A", "B", "C"];
const metricIds = Object.keys(METRICS) as MetricId[];
const metric = ref<MetricId>("inputEquivalent");
const view = ref<"total" | "task">("total");
const tasks = Object.keys(g.tasks);

const fmt = (m: MetricId, x: number) =>
  m === "inputEquivalent" ? `${(x / 1000).toLocaleString("en-US", { maximumFractionDigits: 0 })}k`
  : m === "cacheNeutralUsd" ? `$${x.toFixed(2)}`
  : m === "minutes" ? `${x.toFixed(1)} min`
  : x.toFixed(2);

function value(arm: Arm, task?: string): number {
  const rows = g.rows.filter((r) => r.arm === arm && (!task || r.task === task));
  const sum = rows.reduce((s, r) => s + (r[metric.value] as number), 0);
  return metric.value === "quality" ? sum / rows.length : sum;
}

const groups = computed(() =>
  (view.value === "total" ? [undefined] : tasks).map((t) => ({
    task: t,
    label: t ? `${t} · ${g.tasks[t as keyof typeof g.tasks].category}` : "All six tasks",
    bars: arms.map((a) => ({ arm: a, value: value(a, t) })),
  })),
);
const max = computed(() => (metric.value === "quality" ? 5 : Math.max(...groups.value.flatMap((x) => x.bars.map((b) => b.value)))));
const def = computed(() => METRICS[metric.value]);
const cost = g.setup.cost as { inputEquivalentUsdPerMTok: number; outputUsdPerMTok: number };
const change = g.aggregate.change;
const pct = (x: number) => `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;
// Three steps of one neutral scale, lightest to strongest; every bar also carries its arm label and value.
const armColor: Record<Arm, string> = { A: "bg-slate-300 dark:bg-slate-600", B: "bg-slate-500 dark:bg-slate-400", C: "bg-(--ui-primary)" };
</script>

<template>
  <div class="space-y-6" data-testid="benchmark-explorer">
    <div class="flex flex-wrap items-end gap-6">
      <fieldset>
        <legend class="mb-2 text-sm font-medium">Metric</legend>
        <div class="flex flex-wrap gap-2">
          <label v-for="m in metricIds" :key="m" class="cursor-pointer rounded-md border px-3 py-1.5 text-sm has-[:checked]:border-(--ui-primary) has-[:checked]:bg-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--ui-primary) border-default">
            <input v-model="metric" type="radio" name="metric" :value="m" class="sr-only">{{ METRICS[m].label }}
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend class="mb-2 text-sm font-medium">View</legend>
        <div class="flex gap-2">
          <label v-for="o in [{ v: 'total', l: 'Totals' }, { v: 'task', l: 'Per task' }]" :key="o.v" class="cursor-pointer rounded-md border border-default px-3 py-1.5 text-sm has-[:checked]:border-(--ui-primary) has-[:checked]:bg-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--ui-primary)">
            <input v-model="view" type="radio" name="view" :value="o.v" class="sr-only">{{ o.l }}
          </label>
        </div>
      </fieldset>
    </div>

    <p class="text-sm text-muted"><strong class="text-default">{{ def.label }}</strong> ({{ def.unit }}{{ def.lowerIsBetter ? ", lower is better" : ", higher is better" }}): {{ def.definition }}<template v-if="metric === 'cacheNeutralUsd'"> Prices used: ${{ cost.inputEquivalentUsdPerMTok }}/MTok input-equivalent, ${{ cost.outputUsdPerMTok }}/MTok output.</template></p>

    <div class="flex flex-wrap gap-4 text-xs" aria-hidden="true">
      <span v-for="a in arms" :key="a" class="inline-flex items-center gap-1.5"><span class="size-3 rounded-sm" :class="armColor[a]" />{{ ARM_LABELS[a] }}</span>
    </div>

    <div class="space-y-5" aria-hidden="true">
      <div v-for="grp in groups" :key="grp.label">
        <p class="mb-1.5 text-sm font-medium">{{ grp.label }}</p>
        <div v-for="b in grp.bars" :key="b.arm" class="flex items-center gap-3 py-0.5">
          <span class="w-16 shrink-0 text-xs text-muted">{{ ARM_LABELS[b.arm] }}</span>
          <div class="h-5 flex-1 rounded-sm bg-elevated">
            <div class="bar h-5 rounded-sm" :class="armColor[b.arm]" :style="{ width: `${Math.max(1, (b.value / max) * 100)}%` }" />
          </div>
          <span class="w-20 shrink-0 text-right font-mono text-xs tabular-nums">{{ fmt(metric, b.value) }}</span>
        </div>
      </div>
    </div>

    <table class="w-full text-sm" data-testid="benchmark-table">
      <caption class="mb-2 text-left text-sm font-medium">{{ def.label }} by {{ view === "total" ? "configuration" : "task and configuration" }} (table form of the chart)</caption>
      <thead><tr class="border-b border-default text-left"><th scope="col" class="py-2 pr-4">{{ view === "total" ? "Scope" : "Task" }}</th><th v-for="a in arms" :key="a" scope="col" class="py-2 pr-4 text-right">{{ ARM_LABELS[a] }}</th></tr></thead>
      <tbody>
        <tr v-for="grp in groups" :key="grp.label" class="border-b border-default">
          <th scope="row" class="py-2 pr-4 text-left font-normal">{{ grp.label }}</th>
          <td v-for="b in grp.bars" :key="b.arm" class="py-2 pr-4 text-right font-mono tabular-nums">{{ fmt(metric, b.value) }}</td>
        </tr>
      </tbody>
    </table>

    <div class="grid gap-4 sm:grid-cols-3">
      <div class="rounded-lg border border-default p-4"><p class="text-xs text-muted">Input-equivalent tokens, guided vs vanilla</p><p class="mt-1 text-2xl font-bold">{{ pct(change.C.inputEquivalent) }}</p><p class="text-xs text-muted">passive {{ pct(change.B.inputEquivalent) }}</p></div>
      <div class="rounded-lg border border-default p-4"><p class="text-xs text-muted">Cache-neutral cost, guided vs vanilla</p><p class="mt-1 text-2xl font-bold">{{ pct(change.C.cacheNeutralUsd) }}</p><p class="text-xs text-muted">passive {{ pct(change.B.cacheNeutralUsd) }}</p></div>
      <div class="rounded-lg border border-default p-4"><p class="text-xs text-muted">Harness wall clock, guided vs vanilla</p><p class="mt-1 text-2xl font-bold">{{ pct(change.C.wallMs) }}</p><p class="text-xs text-muted">passive {{ pct(change.B.wallMs) }}</p></div>
    </div>
    <p class="text-xs text-muted">Changes are computed from unrounded totals by the repository's own aggregation (<code>tooling/benchmarks/guided.ts</code>). {{ g.status }}.</p>
  </div>
</template>

<style scoped>
/* A metric change re-scales the bars: a state change, so the base token. */
.bar { transition: width var(--motion-base) var(--motion-ease-standard); }
</style>
