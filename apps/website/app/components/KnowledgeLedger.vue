<script setup lang="ts">
/**
 * What stays while the agents change (issue #239, R1): the records of one recorded trial, each in a place that is
 * its own from the first turn to the last, and beside them whoever is connected. Choosing a turn exchanges the
 * agent and marks what it read and what it left (lib/knowledge.ts); no record moves, and none leaves with an agent. A
 * replay: nothing here reads a repository. The server sends the turn in which the second agent takes over.
 */
import data from "../../.generated/data/knowledge.json";
import type { Ledger } from "../../lib/knowledge";
import { identity } from "../utils/agentIdentity";
import { SHARED } from "../utils/connected";

const { records, turns, source } = data as unknown as Ledger;
const at = ref(2);
const used = ref(false);
const mounted = ref(false);
onMounted(() => (mounted.value = true));
const turn = computed(() => turns[at.value] ?? turns[0]);
/** The turn that left a record: before it, the record is not there. */
const since = new Map(turns.flatMap((t, i) => t.leaves.map((r) => [r, i] as const)));
const stateOf = (id: string) => {
  if ((since.get(id) ?? 0) > at.value) return { id: "missing", says: "not there yet" };
  if (turn.value?.leaves.includes(id)) return { id: "left", says: "left by it" };
  return turn.value?.reads.includes(id) ? { id: "read", says: "read by it" } : { id: "kept", says: "kept" };
};
function choose(i: number) {
  used.value = true;
  at.value = (i + turns.length) % turns.length;
}
const root = ref<HTMLElement | null>(null);
async function onKey(e: KeyboardEvent) {
  const to = { ArrowRight: at.value + 1, ArrowLeft: at.value - 1, Home: 0, End: turns.length - 1 }[e.key];
  if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  choose(to);
  await nextTick();
  root.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
}
</script>

<template>
  <figure ref="root" class="ledger" data-testid="knowledge-ledger" :data-turn="turn?.id">
    <div class="ledger-turns" role="tablist" aria-label="Who worked, one after another" @keydown="onKey">
      <button v-for="(t, i) in turns" :id="`turn-${t.id}`" :key="t.id" type="button" role="tab" aria-controls="ledger-turn" :aria-selected="i === at" :tabindex="i === at ? 0 : -1" :disabled="!mounted" @click="choose(i)">{{ t.who }}</button>
    </div>
    <div class="ledger-body">
      <div id="ledger-turn" class="ledger-agent" role="tabpanel" :aria-labelledby="`turn-${turn?.id}`">
        <Transition name="harness" mode="out-in">
          <div v-if="turn" :key="turn.id">
            <p class="flex items-center gap-3 text-xl font-semibold text-highlighted"><AgentAvatar :identity="identity(turn.runner ?? 'custom')" :size="44" aria-hidden="true" />{{ turn.who }}</p>
            <p class="mt-2 text-toned">{{ turn.did }}</p>
            <p class="mt-1 text-sm text-muted">{{ turn.live ? "A real session in this trial." : "A stand-in, not a hosted model." }} {{ turn.flaw }}</p>
          </div>
        </Transition>
      </div>
      <div class="ledger-kept">
        <p class="font-semibold text-highlighted">What stays</p>
        <ul>
          <li v-for="r in records" :key="r.id" :data-record="r.id" :data-state="stateOf(r.id).id">
            <span>{{ r.kind }}</span> <code v-if="stateOf(r.id).id !== 'missing'">{{ r.ref }}{{ r.state ? ` · ${r.state}` : "" }}</code> <small>{{ stateOf(r.id).says }}</small>
          </li>
        </ul>
      </div>
    </div>
    <p class="sr-only" role="status">{{ used && turn ? `${turn.who}. ${turn.did}` : "" }}</p>
    <figcaption class="mt-3 text-sm text-muted">
      Recorded trial: one task, three coding agents, a synthetic GitHub, one computer: until the pull request the commits and their results were there. <a :href="`https://github.com/vikramrao1994/comforge/blob/main/${source}`" class="underline underline-offset-2">The record</a>.
      <span data-testid="per-client">{{ SHARED.own.label }} {{ SHARED.own.detail }}</span>
    </figcaption>
  </figure>
</template>

<style>
/* Not scoped: its class names are its own, and an attribute on every element costs the homepage document. */
.ledger-turns { display: flex; flex-wrap: wrap; gap: 2px; padding: 3px; border-radius: 10px; background: var(--surface-inset); }
.ledger-turns button { flex: 1 1 7rem; min-height: 2.75rem; padding-inline: 0.5rem; border-radius: 8px; color: var(--ui-text-toned); font-size: 0.875rem; cursor: pointer; }
.ledger-turns button:hover { color: var(--ui-text-highlighted); }
.ledger-turns button[aria-selected="true"], .ledger-turns button[aria-pressed="true"] { background: var(--ui-bg); color: var(--ui-text-highlighted); font-weight: 600; box-shadow: inset 0 0 0 1px var(--border-subtle); }
.ledger-turns button:focus-visible, .model-steps button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
.ledger-body { display: grid; gap: 1.5rem 3rem; margin-top: 1.5rem; }
/* Room for the longest turn, so that the records under it keep their place on a phone too. */
.ledger-agent { min-height: 11.5rem; }
@media (min-width: 900px) { .ledger-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); } .ledger-agent { min-height: 0; } }
.ledger-kept li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) 6rem; align-items: center; gap: 0.75rem; min-height: 3.25rem; border-top: 1px solid var(--border-subtle); color: var(--ui-text-highlighted); transition: color var(--motion-base) var(--motion-ease-standard); }
.ledger-kept ul { margin-top: 0.5rem; }
.ledger-kept small { grid-column: 3; justify-self: end; padding: 1px 8px; border: 1px solid transparent; border-radius: 99px; color: var(--ui-text-muted); }
.ledger-kept [data-state="read"] small { border-color: var(--ui-border-accented); color: var(--ui-text-highlighted); }
.ledger-kept [data-state="left"] small { background: var(--ui-text-highlighted); color: var(--ui-bg); }
.ledger-kept [data-state="missing"] { color: var(--ui-text-muted); }
/* One agent goes, the next one comes; what is beside them does not move. */
.harness-enter-active, .harness-leave-active { transition: opacity var(--motion-base) var(--motion-ease-standard), transform var(--motion-base) var(--motion-ease-standard); }
.harness-enter-from { opacity: 0; transform: translateX(1.5rem); }
.harness-leave-to { opacity: 0; transform: translateX(-1.5rem); }
@media (prefers-reduced-motion: reduce) { .harness-enter-active, .harness-leave-active { transition: none; } }
</style>
