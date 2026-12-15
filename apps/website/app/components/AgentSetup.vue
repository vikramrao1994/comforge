<script setup lang="ts">
/**
 * Adoption on the homepage (#162): choose the agent, copy the setup prompt. The prompt is the
 * generator's own (utils/setupPrompt.ts over the CLI's adoption catalog) with its recommended
 * defaults; every other option is one link away on /start, which receives the choice in its URL.
 * Where it connects (#165): on this machine, or also through a remote MCP host the owner runs; the
 * remote prompt lists the host's prerequisites and leaves deploying it to the owner.
 * Client-side only; disabled until mounted, so the server HTML is a complete, readable state.
 */
import adoption from "../../.generated/data/adoption.json";
import type { AdoptionData } from "../../lib/adoptionTypes";
import { CONNECTIONS, type Connection, DEFAULT_OPTIONS, type PromptOptions, renderPrompt, toQuery } from "~/utils/setupPrompt";

const catalog = adoption as AdoptionData;
const agent = ref(DEFAULT_OPTIONS.agent);
const connection = ref<Connection>(DEFAULT_OPTIONS.connection);
const options = computed<PromptOptions>(() => ({ ...DEFAULT_OPTIONS, capabilities: [], agent: agent.value, connection: connection.value }));
const prompt = computed(() => renderPrompt(options.value, catalog));
const customize = computed(() => ({ path: "/start", query: toQuery(options.value) }));
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});

const copied = ref(false);
const status = ref("");
/** How long the confirmation stays: a reading time for the feedback, not a motion duration. */
const FEEDBACK_MS = 2000;
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  if (timer) clearTimeout(timer);
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(prompt.value);
    copied.value = true;
    status.value = "Prompt copied to the clipboard";
  } catch {
    copied.value = false;
    status.value = "Copy failed: open the prompt below and copy it with your keyboard";
  }
  timer = setTimeout(() => {
    copied.value = false;
    timer = null;
  }, FEEDBACK_MS);
}
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <div data-testid="agent-setup">
    <fieldset>
      <legend class="text-sm font-medium text-toned">Your coding agent</legend>
      <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label v-for="a in catalog.agents" :key="a.id" class="setup-agent">
          <input v-model="agent" type="radio" name="setup-agent" :value="a.id" :disabled="!mounted" class="sr-only">
          {{ a.label }}
        </label>
      </div>
    </fieldset>
    <fieldset class="mt-5" data-testid="setup-connection">
      <legend class="text-sm font-medium text-toned">Connect</legend>
      <div class="mt-3 grid gap-2 sm:grid-cols-2">
        <label v-for="c in CONNECTIONS" :key="c.id" class="setup-connection">
          <input v-model="connection" type="radio" name="setup-connection" :value="c.id" :disabled="!mounted" class="sr-only">
          <span class="setup-node" aria-hidden="true" />
          <span>{{ c.label }}</span>
        </label>
      </div>
    </fieldset>
    <div class="mt-5 flex flex-wrap items-center gap-3">
      <UButton size="lg" class="min-h-11" :disabled="!mounted" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" data-testid="setup-copy" @click="copy">
        {{ copied ? "Copied" : "Copy setup prompt" }}
      </UButton>
      <UButton :to="customize" size="lg" class="min-h-11" color="neutral" variant="outline" trailing-icon="i-lucide-arrow-right" data-testid="setup-customize">Choose every option</UButton>
    </div>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <p class="mt-3 text-sm text-muted">Paste it into your agent. It follows the official documentation; you decide every permission.</p>
    <details class="mt-4 text-sm">
      <summary class="inline-flex min-h-11 cursor-pointer items-center font-semibold text-highlighted">Read the prompt first</summary>
      <pre class="code-surface mt-2 max-h-80 overflow-auto rounded-lg p-4 font-mono text-xs whitespace-pre-wrap" tabindex="0" aria-label="Setup prompt" data-testid="setup-prompt">{{ prompt }}</pre>
    </details>
  </div>
</template>

<style scoped>
.setup-agent {
  display: flex;
  min-height: 3rem;
  cursor: pointer;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  padding: 0.5rem 0.75rem;
  text-align: center;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  transition: border-color var(--motion-fast) var(--motion-ease-standard);
}
.setup-agent:has(:checked) {
  border: 2px solid var(--ui-primary);
  background: var(--ui-bg-elevated);
}
.setup-connection {
  display: flex;
  min-height: 2.75rem;
  cursor: pointer;
  align-items: center;
  gap: 0.625rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  padding: 0.5rem 0.75rem;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  transition: border-color var(--motion-fast) var(--motion-ease-standard);
}
/* The lane's node (the visual grammar): hollow, filled with the signal on the chosen path. */
.setup-node {
  width: 0.625rem;
  height: 0.625rem;
  flex: none;
  border: 1.5px solid var(--site-connector);
  border-radius: 9999px;
}
.setup-connection:has(:checked) { border: 2px solid var(--ui-primary); background: var(--ui-bg-elevated); }
.setup-connection:has(:checked) .setup-node { border-color: var(--site-signal); background: var(--site-signal); }
.setup-connection:has(:focus-visible) { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.setup-agent:has(:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
</style>
