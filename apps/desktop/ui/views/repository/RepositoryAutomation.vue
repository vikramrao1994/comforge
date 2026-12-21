<script setup lang="ts">
/**
 * Repository › Automation (issue #206): this computer's route for the repository, its doctor,
 * what happens after a person merges, and the dispatcher-wide limits as they apply. What a job may
 * do after delivery (CI corrections, review revisions) is a capability: see Capabilities. Each mode is a released engine
 * mode, never a toggle the engine would ignore. These settings allow rounds; none authorizes one:
 * each still needs the follow-up budget the owner approves with a job, against the current head.
 * Merging stays a person's decision. The dispatcher-wide limits are Settings' to change; here they
 * are shown as they apply.
 */
import { computed } from "vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import { cleanupOf, type CleanupMode, LIMITS, limitOf, setCleanup } from "../../permissions.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useDispatcher } from "../../store.ts";
import type { RepositoryHandle } from "../../types.ts";
import { durationText } from "../../units.ts";
import RepositoryDispatcher from "./RepositoryDispatcher.vue";

defineProps<{ handle: RepositoryHandle | null }>();
const key = defineModel<string | null>("repositoryKey", { required: true });
const store = useDispatcher();
const repo = useRepositoryDraft();
const CLEANUP = [
  { value: "off" as const, label: "Off" },
  { value: "manual" as const, label: "Watch" },
  { value: "plan" as const, label: "Plan" },
  { value: "execute" as const, label: "Run" },
];
const cleanup = computed(() => cleanupOf(repo.entry.value));
function setCleanupMode(mode: CleanupMode) {
  const d = repo.draft.value;
  if (d && key.value) repo.draft.value = setCleanup(d, key.value, mode);
}
const limitText = (field: (typeof LIMITS)[number]["field"]) => {
  const v = limitOf(repo.saved.value, field);
  return field === "attemptTimeoutSeconds" ? durationText(v) : String(v);
};
</script>

<template>
  <RepositoryDispatcher v-model:repository-key="key" :handle="handle" />

  <template v-if="repo.entry.value">
    <section class="pref-section" aria-labelledby="auto-merge">
      <h2 id="auto-merge" class="pref-heading">After a person merges</h2>
      <div class="pref-group">
        <PreferenceRow label="Cleanup" :description="cleanup === 'execute' ? 'Runs the lifecycle\'s own cleanup of the dispatcher\'s checkout and branch, with its checks.' : cleanup === 'plan' ? 'Records the exact cleanup steps; runs nothing.' : cleanup === 'manual' ? 'Notes the merge and waits for you.' : 'The dispatcher does not watch for the merge.'">
          <template #default="{ labelledby, describedby }">
            <ChoiceControl :model-value="cleanup" :items="CLEANUP" :labelledby="labelledby" :describedby="describedby" @update:model-value="setCleanupMode" />
          </template>
        </PreferenceRow>
      </div>
    </section>

    <section class="pref-section" aria-labelledby="auto-limits">
      <div class="section-head">
        <h2 id="auto-limits" class="pref-heading">Limits</h2>
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-settings" @click="store.go({ name: 'settings', query: 'dispatcher' })">Change in Settings</UButton>
      </div>
      <dl class="limits-line">
        <template v-for="l in LIMITS" :key="l.field">
          <dt>{{ l.label.replace(" (seconds)", "") }}</dt>
          <dd>{{ limitText(l.field) }}</dd>
        </template>
      </dl>
      <p class="pref-note">These apply to every repository this dispatcher runs. How long an approval lasts and how many launches it covers are chosen with each job.</p>
    </section>
  </template>
</template>
