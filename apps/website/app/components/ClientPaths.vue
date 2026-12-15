<script setup lang="ts">
/**
 * Connected agents (#165): choose a client, see which of the three paths it takes to the same
 * repository records, how, and how far that was verified. The paths are where access holds: the
 * local CLI and its hook on the agent's own checkout; an MCP host's read-only principal; a principal
 * the host authorized to write. A path a client can take is not a permission it has: the host
 * decides that per principal. Verification wording is CLIENTS' (docs/integrations/README.md).
 *
 * The choice changes in place (one named state change, `--motion-base`); the server HTML is the
 * first client's complete state with every client's verification listed, and the choices are
 * disabled until hydrated, so nothing shifts.
 */
import { CONNECTED_CLIENTS, LANES } from "~/utils/homepage";

const active = ref(0);
const mounted = ref(false);
const root = ref<HTMLElement | null>(null);
onMounted(() => {
  mounted.value = true;
});
const client = computed(() => CONNECTED_CLIENTS[active.value] ?? CONNECTED_CLIENTS[0]);
const uses = (lane: string) => (client.value.lanes as readonly string[]).includes(lane);

function onKey(e: KeyboardEvent, i: number) {
  const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const n = (i + d + CONNECTED_CLIENTS.length) % CONNECTED_CLIENTS.length;
  active.value = n;
  (root.value?.querySelector(`#client-tab-${n}`) as HTMLElement | null)?.focus();
}
</script>

<template>
  <div ref="root" class="paths grid gap-8 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-12" data-testid="client-paths">
    <div role="tablist" aria-label="Clients" aria-orientation="vertical" class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-1">
      <button
        v-for="(c, i) in CONNECTED_CLIENTS"
        :id="`client-tab-${i}`"
        :key="c.id"
        type="button"
        role="tab"
        class="client"
        :aria-selected="i === active"
        aria-controls="client-panel"
        :tabindex="i === active ? 0 : -1"
        :disabled="!mounted"
        :data-testid="`client-${c.id}`"
        @click="active = i"
        @keydown="onKey($event, i)"
      >
        <span class="font-semibold text-highlighted">{{ c.name }}</span>
        <span class="block text-xs text-muted" data-testid="client-verified">verified: {{ c.verified.split(/[:,]/)[0] }}</span>
      </button>
    </div>

    <div id="client-panel" role="tabpanel" :aria-labelledby="`client-tab-${active}`" class="min-w-0">
      <!-- The three paths, each a lane into the same records; the chosen client's lanes are live. -->
      <ol class="lanes" aria-label="Paths to the repository's records">
        <li v-for="l in LANES" :key="l.id" class="lane" :data-on="uses(l.id) ? '' : undefined" :data-testid="`lane-${l.id}`">
          <span class="lane-node" aria-hidden="true" />
          <span class="min-w-0">
            <span class="block font-semibold text-highlighted">{{ l.label }}</span>
            <span class="block text-sm text-muted">{{ l.detail }}</span>
          </span>
          <span class="lane-wire" aria-hidden="true" />
          <span class="lane-state font-mono text-xs">{{ uses(l.id) ? `${client.name}'s path` : "not used" }}</span>
        </li>
      </ol>
      <Transition name="state" mode="out-in">
        <p :key="client.id" class="mt-5 text-sm text-highlighted" data-testid="client-detail">
          {{ client.through }} <span class="text-muted">Verified: {{ client.verified }}.</span>{{ " " }}
          <NuxtLink :to="client.to" class="text-primary underline underline-offset-2">Setup and limits</NuxtLink>
        </p>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.client {
  display: flex;
  min-height: 2.75rem;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-bg);
  padding: 0.625rem 0.875rem;
  text-align: left;
  transition: border-color var(--motion-fast) var(--motion-ease-standard);
}
.client[aria-selected="true"] { border: 2px solid var(--ui-primary); padding: calc(0.625rem - 1px) calc(0.875rem - 1px); }
.client:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.lanes { display: grid; gap: 0.75rem; }
/* A lane: its node, what it carries, a fine connector into the records, and its state in words. */
.lane {
  display: grid;
  grid-template-columns: 0.75rem minmax(0, 1fr);
  align-items: center;
  gap: 0.25rem 0.875rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-bg);
  padding: 0.75rem 1rem;
  transition: border-color var(--motion-base) var(--motion-ease-standard);
}
@media (min-width: 768px) {
  .lane { grid-template-columns: 0.75rem minmax(0, 15rem) minmax(2rem, 1fr) auto; }
}
.lane-node {
  width: 0.625rem;
  height: 0.625rem;
  border: 1.5px solid var(--site-connector);
  border-radius: 9999px;
}
.lane-wire {
  display: none;
  height: 0;
  border-top: 1px dashed var(--site-connector);
}
@media (min-width: 768px) {
  .lane-wire { display: block; }
}
.lane-state { grid-column: 2 / -1; color: var(--ui-text-muted); }
@media (min-width: 768px) {
  .lane-state { grid-column: auto; }
}
/* A live lane: the signal, and a heavier border, node and connector, and its state named. */
.lane[data-on] { border-color: var(--site-signal); }
.lane[data-on] .lane-node { border-color: var(--site-signal); background: var(--site-signal); }
.lane[data-on] .lane-wire { border-top: 2px solid var(--site-signal); }
.lane[data-on] .lane-state { color: var(--ui-text-highlighted); font-weight: 600; }
</style>
