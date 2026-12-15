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
 * disabled until hydrated, so nothing shifts. Styled with utilities, so it adds no scoped CSS
 * to the document's head.
 */
import { CONNECTED_CLIENTS, LANES } from "~/utils/connected";

const active = ref(0);
const mounted = ref(false);
const root = ref<HTMLElement | null>(null);
onMounted(() => {
  mounted.value = true;
});
const client = computed(() => CONNECTED_CLIENTS[active.value] ?? CONNECTED_CLIENTS[0]);
const uses = (lane: string) => (client.value.lanes as readonly string[]).includes(lane);

function onKey(e: KeyboardEvent, i: number) {
  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const n = (i + d + CONNECTED_CLIENTS.length) % CONNECTED_CLIENTS.length;
  active.value = n;
  (root.value?.querySelector(`#client-tab-${n}`) as HTMLElement | null)?.focus();
}
</script>

<template>
  <div ref="root" data-testid="client-paths">
    <h3 class="text-lg font-semibold text-highlighted">Which client, which path</h3>
    <div role="tablist" aria-label="Clients" class="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-b border-default">
      <button
        v-for="(c, i) in CONNECTED_CLIENTS"
        :id="`client-tab-${i}`"
        :key="c.id"
        type="button"
        role="tab"
        class="-mb-px flex min-h-11 flex-col items-start gap-0.5 border-b-2 border-transparent pb-2 pr-1 text-left transition-[border-color] duration-(--motion-fast) aria-selected:border-(--ui-primary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-primary)"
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

    <div id="client-panel" role="tabpanel" :aria-labelledby="`client-tab-${active}`" class="mt-2 min-w-0">
      <!-- The three paths, each a lane into the same records; the chosen client's lanes are live:
           the signal, a heavier border, node and connector, and the state named in words. -->
      <ol aria-label="Paths to the repository's records">
        <li
          v-for="l in LANES"
          :key="l.id"
          class="group grid grid-cols-[0.75rem_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1 border-b border-default py-3 md:grid-cols-[0.75rem_minmax(0,15rem)_minmax(2rem,1fr)_auto]"
          :data-on="uses(l.id) ? '' : undefined"
          :data-testid="`lane-${l.id}`"
        >
          <span class="size-2.5 rounded-full border-[1.5px] border-(--site-connector) group-data-[on]:border-(--site-signal) group-data-[on]:bg-(--site-signal)" aria-hidden="true" />
          <span class="min-w-0">
            <span class="block font-semibold text-highlighted">{{ l.label }}</span>
          </span>
          <span class="hidden border-t border-dashed border-(--site-connector) md:block group-data-[on]:border-t-2 group-data-[on]:border-solid group-data-[on]:border-(--site-signal)" aria-hidden="true" />
          <span class="col-start-2 font-mono text-xs text-muted md:col-start-auto group-data-[on]:font-semibold group-data-[on]:text-highlighted">{{ uses(l.id) ? `${client.name}'s path` : "not used" }}</span>
        </li>
      </ol>
      <Transition name="state" mode="out-in">
        <p :key="client.id" class="mt-5 text-sm text-highlighted" data-testid="client-detail">
          Verified: {{ client.verified }}.{{ " " }}
          <NuxtLink :to="client.to" class="text-primary underline underline-offset-2">Setup and limits</NuxtLink>
        </p>
      </Transition>
    </div>
  </div>
</template>
