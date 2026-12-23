<script setup lang="ts">
/**
 * Agent and model of one approval (issue #216, R2): what the client documents and the configuration
 * allows, and what the launch may use. A choice is bound into the approval; it changes no
 * permission. With an engine that has none of this, nothing is shown. A choice is for one job and
 * one client: another of either starts again from no choice, and late answers are dropped.
 */
import { computed, ref, watch } from "vue";
import {
  type Choice,
  type ClientOptions,
  effortItems,
  type Estimate,
  estimateWords,
  modelItems,
  modelNote,
  NO_CHOICE,
  profileParams,
} from "../profiles.ts";
import { useBridge } from "../store.ts";

const props = defineProps<{ jobId: string; client: string }>();
const choice = defineModel<Choice>({ required: true });
const bridge = useBridge();
const options = ref<ClientOptions | null>(null);
const estimate = ref<Estimate | null>(null);
const problem = ref<string | null>(null);
const LIMITS = [
  { label: "Not set", value: 0 },
  { label: "8,000 per response", value: 8000 },
  { label: "16,000 per response", value: 16000 },
  { label: "32,000 per response", value: 32000 },
];

let generation = 0;
let asked = 0;
/** Another job or client: nothing of the one before is shown or approved. */
async function start() {
  const mine = ++asked;
  generation++;
  options.value = null;
  estimate.value = null;
  problem.value = null;
  choice.value = { ...NO_CHOICE };
  let found: ClientOptions | null = null;
  try {
    const r = await bridge.read<{ clients: ClientOptions[] }>("launchOptions", { client: props.client });
    found = r.clients?.find((c) => c.client === props.client) ?? null;
  } catch {
    // An engine without this, or a client it does not know: there is nothing to choose.
  }
  if (mine !== asked) return;
  options.value = found;
  if (found) await readEstimate();
}
async function readEstimate() {
  const mine = ++generation;
  try {
    const r = await bridge.read<{ estimate: Estimate }>("estimate", { jobId: props.jobId, client: props.client, ...profileParams(choice.value) });
    if (mine !== generation) return;
    estimate.value = r.estimate ?? null;
    problem.value = null;
  } catch (error) {
    if (mine !== generation) return;
    estimate.value = null;
    problem.value = (error as { message?: string }).message ?? "The engine did not answer.";
  }
}
watch(() => [props.jobId, props.client], start, { immediate: true });
watch(
  () => [choice.value.model, choice.value.effort, choice.value.maxOutputTokens],
  () => options.value && void readEstimate(),
);
const words = computed(() => estimateWords(estimate.value));
const set = (patch: Partial<Choice>) => {
  choice.value = { ...choice.value, ...patch };
};
</script>

<template>
  <div v-if="options" class="panel" role="group" aria-labelledby="agent-model">
    <h3 id="agent-model">Agent and model</h3>
    <div class="grid">
      <div>
        <label for="launch-model">Model for {{ options.title }}</label>
        <USelect id="launch-model" :model-value="choice.model" :items="modelItems(options)" :disabled="modelItems(options).length === 1" class="w-full" @update:model-value="set({ model: String($event) })" />
        <small class="muted">{{ modelNote(options) }}</small>
      </div>
      <div v-if="options.efforts.length">
        <label for="launch-effort">Effort</label>
        <USelect id="launch-effort" :model-value="choice.effort" :items="effortItems(options)" class="w-full" @update:model-value="set({ effort: String($event) })" />
      </div>
      <div v-if="options.budget.maxOutputTokens !== 'unsupported'">
        <label for="launch-limit">Output limit</label>
        <USelect id="launch-limit" :model-value="choice.maxOutputTokens" :items="LIMITS" class="w-full" @update:model-value="set({ maxOutputTokens: Number($event) })" />
        <small class="muted">For each response, by the client. Not a limit on the whole run.</small>
      </div>
    </div>
    <p v-if="problem" class="muted" role="status">{{ problem }}</p>
    <dl v-else class="facts">
      <dt>Starting context</dt>
      <dd>{{ words.context }}</dd>
      <dt>Expected total</dt>
      <dd>{{ words.total }}</dd>
    </dl>
    <details v-if="estimate?.assumptions.length">
      <summary>Assumptions</summary>
      <ul>
        <li v-for="a in estimate.assumptions" :key="a">{{ a }}</li>
      </ul>
    </details>
  </div>
</template>
