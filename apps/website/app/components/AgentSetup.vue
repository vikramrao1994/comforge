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
/** Said where everybody sees it, with the prompt open below: the clipboard still holds something else. */
const failed = ref(false);
const integrated = computed(() => catalog.agents.some((a) => a.id === agent.value && a.integration));
/** How long the confirmation stays: a reading time for the feedback, not a motion duration. */
const FEEDBACK_MS = 2000;
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  if (timer) clearTimeout(timer);
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(prompt.value);
    copied.value = true;
    failed.value = false;
    status.value = "Prompt copied to the clipboard";
  } catch {
    copied.value = false;
    failed.value = true;
    status.value = "";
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
        <!-- The chosen path: a heavier border and the lane's node filled with the signal (the visual grammar). -->
        <label
          v-for="c in CONNECTIONS"
          :key="c.id"
          class="group flex min-h-11 cursor-pointer items-center gap-2.5 rounded-(--radius-group) border border-(--border-subtle) px-3 py-2 text-sm font-semibold text-highlighted transition-[border-color] duration-(--motion-fast) has-checked:border-2 has-checked:border-(--ui-primary) has-checked:bg-elevated has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ui-primary)"
        >
          <input v-model="connection" type="radio" name="setup-connection" :value="c.id" :disabled="!mounted" class="sr-only">
          <span class="size-2.5 flex-none rounded-full border-[1.5px] border-(--site-connector) group-has-checked:border-(--site-signal) group-has-checked:bg-(--site-signal)" aria-hidden="true" />
          <span>{{ c.label }}</span>
        </label>
      </div>
    </fieldset>
    <div class="mt-5 flex flex-wrap items-center gap-3">
      <UButton size="lg" class="min-h-11" :disabled="!mounted" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" data-testid="setup-copy" @click="copy">
        {{ copied ? "Copied" : "Copy setup prompt" }}
      </UButton>
      <UButton :to="customize" size="lg" class="min-h-11" color="neutral" variant="outline" trailing-icon="i-lucide-arrow-right" data-testid="setup-customize">Choose another path</UButton>
    </div>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <div role="alert"><p v-if="failed" class="mt-3 text-sm font-medium text-highlighted" data-testid="setup-failed">The prompt could not be copied. It is open below: select it and copy it with your keyboard.</p></div>
    <p class="mt-3 text-sm text-muted">{{ integrated ? "This connects your agent." : "Your agent uses the comforge command directly." }} To only check a repository, or to govern deliveries, choose another path. You decide every permission.</p>
    <details class="mt-4 text-sm" :open="failed || undefined">
      <summary class="inline-flex min-h-11 cursor-pointer items-center font-semibold text-highlighted">Read the prompt first</summary>
      <!-- The document is measured (check-output): this text comes with the script that the button needs anyway. -->
      <pre v-if="mounted" class="code-surface mt-2 max-h-80 overflow-auto rounded-lg p-4 font-mono text-xs whitespace-pre-wrap" tabindex="0" aria-label="Setup prompt" data-testid="setup-prompt">{{ prompt }}</pre>
      <p v-else class="mt-2 text-muted">The whole prompt is on <NuxtLink to="/start" class="underline">the setup page</NuxtLink>.</p>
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
.setup-agent:has(:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
</style>
