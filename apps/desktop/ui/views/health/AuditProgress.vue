<script setup lang="ts">
/** A running audit, check by check, as its record says. Nothing is estimated and nothing loops. */
import { computed, ref } from "vue";
import AgentAvatar from "../../../../website/app/components/AgentAvatar.vue";
import StatusTag from "../../components/StatusTag.vue";
import { identity } from "../../agents.ts";
import HealthMatrix from "./HealthMatrix.vue";
import { CHECK_LABEL, checkName, progress, reasonWords, type Run } from "../../audits.ts";

const props = defineProps<{ run: Run }>();
const emit = defineEmits<{ cancel: [] }>();
const at = computed(() => progress(props.run));
const now = computed(() => props.run.checks.find((c) => c.state === "running"));
const asked = ref(false);
const stopping = computed(() => asked.value || props.run.cancelRequested);
function cancel() {
  asked.value = true;
  // The button is about to be disabled, which would drop the focus.
  document.getElementById("audit-progress")?.focus();
  emit("cancel");
}
</script>

<template>
  <section class="panel" aria-labelledby="audit-progress">
    <div class="section-head">
      <h2 id="audit-progress" tabindex="-1">Audit in progress</h2>
      <span class="packet">commit <b>{{ run.commit.slice(0, 12) }}</b></span>
    </div>
    <progress class="audit-progress" :value="at.done" :max="at.total" :aria-label="`${at.done} of ${at.total} checks done`" />
    <p class="muted" role="status">{{ stopping ? "Stopping…" : `${at.done} of ${at.total} checks done` }}<template v-if="now && !stopping"> · {{ checkName(now.id) }}</template></p>
    <div class="bar">
      <UButton color="neutral" variant="outline" icon="i-lucide-circle-stop" :disabled="stopping" @click="cancel">Cancel audit</UButton>
      <small class="muted">You can leave this screen; the audit goes on.</small>
    </div>
    <HealthMatrix :run="run" :findings="null" live />
    <details>
      <summary>Check by check</summary>
    <ul class="evidence-list">
      <li v-for="c in run.checks" :key="c.id" class="evidence-row" :aria-current="c.state === 'running' ? 'step' : undefined">
        <span class="evidence-title audit-step">
          <AgentAvatar v-if="c.id === 'deep.investigation'" :identity="identity(c.state === 'pending' ? null : 'claude-code')" :size="24" tone="info" :active="c.state === 'running'" />
          {{ checkName(c.id) }}
        </span>
        <StatusTag :label="CHECK_LABEL[c.state]" />
        <small v-if="reasonWords(c.reasonCode)" class="muted evidence-detail">{{ reasonWords(c.reasonCode) }}</small>
      </li>
    </ul>
    </details>
  </section>
</template>
