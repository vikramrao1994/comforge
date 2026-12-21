<script setup lang="ts">
/**
 * The one governance default that is this computer's (issue #206 §2): the test-first mode new jobs
 * ask for. It can only raise the repository's committed mode, never lower it. The committed
 * policies themselves are the repository's files, edited below against the trusted base.
 */
import { computed, onMounted, ref } from "vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import { atLeast, NEEDS, setRepositoryTdd, type TddDefault, tddOfEntry } from "../../permissions.ts";
import { tddOf } from "../../policyDraft.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { RepositoryHandle } from "../../types.ts";

const props = defineProps<{ handle: RepositoryHandle | null }>();
const store = useDispatcher();
const bridge = useBridge();
const repo = useRepositoryDraft();
const ready = computed(() => atLeast(store.boot?.engine?.versions?.dispatch, NEEDS.dispatch));
const committed = ref<string | null>(null);
onMounted(async () => {
  if (!props.handle) return;
  const file = await bridge.repositoryRead<{ value?: Record<string, unknown> }>(props.handle.handle, "policyRead", { kind: "config" }).catch(() => null);
  committed.value = file?.value ? tddOf(file.value).mode : null;
});
const ITEMS = [
  { value: "default" as const, label: "Committed" },
  { value: "observe" as const, label: "Observe" },
  { value: "enforce" as const, label: "Enforce" },
];
const mode = computed(() => tddOfEntry(repo.entry.value) ?? "default");
function set(value: "default" | "observe" | "enforce") {
  const d = repo.draft.value;
  const key = repo.key.value;
  if (d && key) repo.draft.value = setRepositoryTdd(d, key, value === "default" ? null : (value as TddDefault));
}
</script>

<template>
  <section v-if="repo.entry.value" class="pref-section" aria-labelledby="gov-local">
    <h2 id="gov-local" class="pref-heading">On this computer</h2>
    <div class="pref-group">
      <PreferenceRow
        label="Test-first for new jobs"
        :description="ready ? `The repository commits ${committed ?? 'an unknown mode'}. This can only raise it; an approved job keeps its mode.` : `Needs dispatch ${NEEDS.dispatch}; until then the committed mode (${committed ?? 'unknown'}) applies.`"
      >
        <template #default="{ labelledby, describedby }">
          <ChoiceControl :model-value="mode" :items="ITEMS" :labelledby="labelledby" :describedby="describedby" :disabled="!ready" @update:model-value="set" />
        </template>
      </PreferenceRow>
    </div>
  </section>
</template>
