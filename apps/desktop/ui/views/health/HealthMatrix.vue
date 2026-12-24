<script setup lang="ts">
/**
 * The seven categories of an audit, each with the state its own checks recorded (issue #223): while it
 * runs and after. Nothing between two records is shown: a category whose checks have not begun
 * says so. A finished one filters the findings; choosing it again shows all.
 */
import { computed } from "vue";
import StatusTag from "../../components/StatusTag.vue";
import { category, coverage, type Finding, type Run, SCOPES, type Scope } from "../../audits.ts";

const props = defineProps<{ run: Run; findings: Finding[] | null; live?: boolean; chosen?: Scope | "all" }>();
const emit = defineEmits<{ choose: [Scope] }>();
const tiles = computed(() =>
  SCOPES.map((s) => {
    const checks = props.run.checks.filter((c) => c.scope === s.value && !c.id.startsWith("deep."));
    const waiting = props.live && checks.length > 0 && checks.every((c) => c.state === "pending");
    const c = category(s.value, props.run, props.findings);
    // While it runs there is no report: what a check found is known, that a category is healthy is not.
    const done = props.live && checks.length > 0 && !checks.some((x) => x.state === "pending" || x.state === "running");
    const found = done && checks.some((x) => x.state === "findings");
    return {
      value: s.value,
      icon: s.icon,
      name: s.label,
      label: waiting ? ({ text: "Waiting", tone: "neutral" } as const) : found ? ({ text: "Findings", tone: "warn" } as const) : done && c.label.text === "Read the report" ? ({ text: "Checked", tone: "info" } as const) : c.label,
      detail: waiting ? `${checks.length} check${checks.length === 1 ? "" : "s"}` : c.detail,
      read: waiting ? null : coverage(s.value, props.run),
    };
  }),
);
</script>

<template>
  <ul class="health-tiles" aria-label="Categories">
    <li v-for="t in tiles" :key="t.value">
      <component
        :is="live ? 'div' : 'button'"
        :type="live ? undefined : 'button'"
        class="health-tile"
        :data-tone="t.label.tone"
        :aria-pressed="live ? undefined : chosen === t.value"
        @click="live || emit('choose', t.value)"
      >
        <span class="health-tile-name"><UIcon :name="t.icon" class="size-4" aria-hidden="true" />{{ t.name }}</span>
        <StatusTag :label="t.label" :still="!live" />
        <small>{{ t.detail }}<template v-if="t.read"> · {{ t.read }}</template></small>
      </component>
    </li>
  </ul>
</template>
