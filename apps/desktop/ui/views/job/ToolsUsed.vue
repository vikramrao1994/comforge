<script setup lang="ts">
/**
 * Job › Tools used (issue #206 R4 §2): per attempt, what the dispatcher's MCP proxy observed.
 * Observed servers list each authorized tool as used, failed, refused or not used; a server
 * nothing observes says so instead of guessing. Shown here only: it is not published.
 */
import { computed } from "vue";
import StatusTag from "../../components/StatusTag.vue";
import type { AttemptRecord } from "../../execution.ts";
import { toolUseOf } from "../../toolUse.ts";

const props = defineProps<{ attempts: (AttemptRecord & { tools?: unknown })[] }>();
const views = computed(() =>
  props.attempts
    .map((a) => ({ n: a.n ?? 0, view: toolUseOf(a.tools) }))
    .filter((x): x is { n: number; view: NonNullable<ReturnType<typeof toolUseOf>> } => x.view !== null)
    .reverse(),
);
</script>

<template>
  <p v-if="views.length === 0" class="muted">No tool use was recorded for this job: it had no MCP server, or it ran before dispatch 0.8.0.</p>
  <section v-for="v in views" :key="v.n" class="tools-attempt" :aria-label="`Attempt ${v.n}`">
    <h4 v-if="views.length > 1">Attempt {{ v.n }}</h4>
    <div class="tools-head">
      <StatusTag :label="v.view.assurance" />
    </div>
    <p class="muted">{{ v.view.assurance.why }} A tool call that succeeded says nothing about whether its answer was right.</p>
    <div v-for="s in v.view.servers" :key="s.server" class="tools-server">
      <div class="tools-head">
        <strong>{{ s.server }}</strong>
        <StatusTag :label="s.coverage" />
      </div>
      <p class="muted">{{ s.why }}</p>
      <ul class="tools-list">
        <li v-for="t in s.tools" :key="t.tool">
          <code>{{ t.tool }}</code>
          <StatusTag :label="t.label" />
          <span v-if="t.counts" class="muted">{{ t.counts }}</span>
          <span v-if="!t.authorized" class="muted">not allowed by the policy</span>
        </li>
      </ul>
    </div>
    <p v-if="v.view.discarded > 0" class="muted">{{ v.view.discarded }} line{{ v.view.discarded === 1 ? "" : "s" }} in the record did not match the policy and {{ v.view.discarded === 1 ? "was" : "were" }} not counted.</p>
    <p v-if="v.view.truncated" class="muted">The record was longer than is read: counts are a lower bound.</p>
  </section>
</template>

<style scoped>
.tools-server { display: grid; gap: 0.25rem; margin-block: 0.75rem; }
.tools-head { display: flex; align-items: center; gap: 0.5rem; }
.tools-list { display: grid; gap: 0.25rem; padding: 0; margin: 0; list-style: none; }
.tools-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
</style>
