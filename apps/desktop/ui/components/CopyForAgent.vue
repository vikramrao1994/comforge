<script setup lang="ts">
/**
 * Text for the person's own coding agent (issue #223): choose which one, read what will be copied, copy
 * it. Nothing is started and nothing is allowed by it; the note says so where the button is.
 */
import { ref } from "vue";
import ChoiceControl from "./ChoiceControl.vue";
import { useAudits } from "../auditStore.ts";
import { copyText } from "../copy.ts";
import { PROMPT_CLIENTS, type PromptClient, withoutHome } from "../evidenceText.ts";

const props = defineProps<{ id: string; label: string; note: string; make: (client: PromptClient) => string | null | Promise<string | null> }>();
const client = ref<PromptClient>("claude-code");
const shown = ref<string | null>(null);
const working = ref(false);
let generation = 0;
async function text(): Promise<string | null> {
  const mine = ++generation;
  working.value = true;
  try {
    const made = await props.make(client.value);
    // Another choice was made meanwhile: this text is for the one before.
    return made === null || mine !== generation ? null : withoutHome(made, useAudits().folder);
  } catch {
    return null;
  } finally {
    if (mine === generation) working.value = false;
  }
}
async function copy() {
  const t = await text();
  if (t) await copyText(t, "Prompt", "Paste it in your own terminal. No agent was started.");
}
async function toggle(event: Event) {
  shown.value = (event.target as HTMLDetailsElement).open ? await text() : null;
}
async function choose(next: PromptClient) {
  client.value = next;
  if (shown.value !== null) shown.value = await text();
}
</script>

<template>
  <div class="copy-agent">
    <div class="bar">
      <span :id="`${id}-label`" class="copy-agent-label">{{ label }}</span>
      <ChoiceControl :model-value="client" :items="PROMPT_CLIENTS" :labelledby="`${id}-label`" :describedby="`${id}-note`" @update:model-value="choose" />
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-copy" :disabled="working" @click="copy">Copy prompt</UButton>
    </div>
    <small :id="`${id}-note`" class="muted">{{ note }}</small>
    <details @toggle="toggle">
      <summary>Read it first</summary>
      <pre v-if="shown" class="handoff-prompt">{{ shown }}</pre>
    </details>
  </div>
</template>
