<script setup lang="ts">
/**
 * Import from `.env` files (issue #206 §3): a side sheet over the environment list, never part of
 * it. Names only. Nothing is selected for you; a bulk choice takes only the eligible names that do
 * not read as privileged, and a privileged-looking name is taken only by its own confirmed choice.
 * Template-only, empty, short and refused names are under their own filter, with the reason. One
 * native confirmation then moves every selected value at once, or none.
 */
import { computed, nextTick, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import {
  bulkEligible,
  type Candidate,
  type CandidateFilter,
  chooseSource,
  chosen,
  countsOf,
  eligible,
  type EnvDiscovery,
  filterCandidates,
  privileged,
  type Selection,
  selectEligible,
  STATUS_TEXT,
} from "../../permissions.ts";

const props = defineProps<{ open: boolean; discovery: EnvDiscovery | null; list: Candidate[]; busy: boolean; limit: number }>();
const emit = defineEmits<{ close: []; import: [selection: Selection, list: Candidate[]]; "update:list": [list: Candidate[]] }>();

const dialog = ref<HTMLDialogElement | null>(null);
let opener: HTMLElement | null = null;
watch(
  () => props.open,
  async (open) => {
    await nextTick();
    if (!dialog.value) return;
    if (open && !dialog.value.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      selection.value = {};
      query.value = "";
      filter.value = counts.value.available > 0 ? "available" : "all";
      dialog.value.showModal();
    } else if (!open && dialog.value.open) dialog.value.close();
  },
);
function closed() {
  emit("close");
  opener?.focus();
}

const query = ref("");
const filter = ref<CandidateFilter>("available");
const selection = ref<Selection>({});
/** The phase a selection gives: one choice for the whole import, changeable per name below. */
const phase = ref<"verify" | "agent" | "both">("verify");
const counts = computed(() => countsOf(props.list, selection.value));
const shown = computed(() => filterCandidates(props.list, filter.value, query.value, selection.value));
const FILTERS = computed(() => [
  { value: "available" as const, label: `New · ${counts.value.available}` },
  { value: "existing" as const, label: `Bound · ${counts.value.existing}` },
  { value: "ineligible" as const, label: `Not importable · ${counts.value.ineligible}` },
  { value: "selected" as const, label: `Selected · ${counts.value.selected}` },
]);
const PHASES = [
  { value: "verify" as const, label: "Verification" },
  { value: "agent" as const, label: "Agent" },
  { value: "both" as const, label: "Both" },
];
const phasesOf = (p: "verify" | "agent" | "both") => ({ agent: p !== "verify", verify: p !== "agent" });
const bulkCount = computed(() => props.list.filter((c) => bulkEligible(c) && !c.bound).length);
const heldBack = computed(() => props.list.filter((c) => eligible(c) && privileged(c.name)).length);

function selected(name: string) {
  const s = selection.value[name];
  return Boolean(s?.agent || s?.verify);
}
/** A privileged-looking name waiting for its own confirmation, inline (never a bulk choice). */
const confirming = ref<string | null>(null);
function pick(c: Candidate, on: boolean, confirmed = false) {
  if (!eligible(c)) return;
  if (on && privileged(c.name) && !confirmed) {
    confirming.value = c.name;
    return;
  }
  confirming.value = null;
  const next = { ...selection.value };
  if (on) next[c.name] = phasesOf(phase.value);
  else delete next[c.name];
  selection.value = next;
}
function setPhaseOf(name: string, p: "verify" | "agent" | "both") {
  if (selected(name)) selection.value = { ...selection.value, [name]: phasesOf(p) };
}
const phaseOfName = (name: string): "verify" | "agent" | "both" => {
  const s = selection.value[name];
  return s?.agent && s?.verify ? "both" : s?.agent ? "agent" : "verify";
};
function selectAllNew() {
  // Only names discovered now, eligible, not bound and not privileged-looking: never a later name.
  const fresh = props.list.filter((c) => !c.bound);
  selection.value = selectEligible(fresh, selection.value, phase.value, props.limit);
}
const selectedCount = computed(() => chosen(selection.value).length);
const files = computed(() => new Set(chosen(selection.value).map(([n]) => props.list.find((c) => c.name === n)?.file).filter(Boolean)).size);

function reason(c: Candidate): string {
  if (c.bound && eligible(c)) return "Bound · importing again replaces the stored value";
  if (eligible(c) && privileged(c.name)) return "Reads as an admin or production credential · confirm on its own";
  return STATUS_TEXT[c.status];
}
function source(c: Candidate, file: string) {
  if (props.discovery) emit("update:list", chooseSource(props.list, props.discovery, c.name, file));
}
</script>

<template>
  <dialog ref="dialog" class="sheet env-sheet" aria-labelledby="env-import-title" @close="closed" @cancel="closed">
    <div class="sheet-head">
      <h2 id="env-import-title">Import from .env files</h2>
      <UButton color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close" @click="dialog?.close()" />
    </div>
    <p class="sheet-note muted">
      {{ discovery?.files.filter((f) => !f.template).map((f) => f.file).join(", ") || "No development file" }} · names only, values stay in the files until you import them.
    </p>

    <label class="sr-only" for="env-search">Search names</label>
    <UInput id="env-search" v-model="query" icon="i-lucide-search" placeholder="Search names" class="w-full" spellcheck="false" autocomplete="off" />
    <div class="env-filters">
      <ChoiceControl v-model="filter" :items="FILTERS" aria-label="Show" />
    </div>

    <div class="env-bulk">
      <span id="env-phase-label" class="pref-label">Give selected values to</span>
      <ChoiceControl v-model="phase" :items="PHASES" labelledby="env-phase-label" />
      <UButton size="sm" color="neutral" variant="outline" :disabled="bulkCount === 0" @click="selectAllNew">Select {{ bulkCount }} new</UButton>
      <UButton size="sm" color="neutral" variant="ghost" :disabled="selectedCount === 0" @click="selection = {}">Clear</UButton>
    </div>
    <p v-if="heldBack" class="env-hint muted">
      <UIcon name="i-lucide-shield-alert" class="size-4" aria-hidden="true" />
      {{ heldBack }} name{{ heldBack === 1 ? " reads" : "s read" }} like an admin or production credential: never selected in bulk, each needs its own confirmation. Names are a hint, not proof.
    </p>

    <div v-if="confirming" class="env-confirm" role="alertdialog" aria-labelledby="env-confirm-text">
      <p id="env-confirm-text">
        <strong><code>{{ confirming }}</code> reads like an administrative or production credential.</strong>
        Include it only if it is a development value with limited reach: every program in the chosen phase can read it.
      </p>
      <div class="bar">
        <UButton size="sm" color="warning" @click="pick(list.find((c) => c.name === confirming) as Candidate, true, true)">Include {{ confirming }}</UButton>
        <UButton size="sm" color="neutral" variant="outline" @click="confirming = null">Keep it out</UButton>
      </div>
    </div>

    <ul class="env-list" aria-label="Discovered names">
      <li v-for="c in shown" :key="c.name" class="env-item" :data-off="!eligible(c) || undefined">
        <UCheckbox
          :model-value="selected(c.name)"
          :disabled="!eligible(c) || busy"
          :aria-label="`Import ${c.name}`"
          @update:model-value="(v: boolean | 'indeterminate') => pick(c, v === true)"
        />
        <div class="env-name">
          <code class="env-code"><UIcon v-if="eligible(c) && privileged(c.name)" name="i-lucide-shield-alert" class="size-3.5 env-flag" aria-hidden="true" />{{ c.name }}</code>
          <span class="pref-description">
            {{ reason(c) }}<template v-if="c.sources.length > 1"> · set in {{ c.sources.length }} files</template>
          </span>
        </div>
        <USelect
          v-if="c.sources.length > 1"
          size="xs"
          :model-value="c.file ?? undefined"
          :items="c.sources"
          :aria-label="`File ${c.name} is taken from`"
          @update:model-value="(f: string) => source(c, f)"
        />
        <span v-else class="pref-description env-file">{{ c.file ?? "template" }}</span>
        <USelect
          v-if="selected(c.name)"
          size="xs"
          :model-value="phaseOfName(c.name)"
          :items="PHASES"
          :aria-label="`Phase for ${c.name}`"
          @update:model-value="(p: 'verify' | 'agent' | 'both') => setPhaseOf(c.name, p)"
        />
      </li>
      <li v-if="shown.length === 0" class="env-item muted">No name matches.</li>
    </ul>

    <AppNotice v-if="selectedCount > limit" tone="warn">One import moves at most {{ limit }} values. Clear some, import, then select the rest.</AppNotice>
    <div class="env-foot">
      <span class="pref-description">
        <strong>{{ selectedCount }} selected</strong><template v-if="selectedCount"> from {{ files }} file{{ files === 1 ? "" : "s" }} · for this repository only</template>
      </span>
      <UButton :disabled="busy || selectedCount === 0 || selectedCount > limit" icon="i-lucide-key-round" @click="emit('import', selection, list)">Review import</UButton>
    </div>
    <p class="pref-description">A system confirmation names every value before anything is stored. Import development values only, with spending limits where the provider offers them.</p>
  </dialog>
</template>
