<script setup lang="ts">
/**
 * Repository › Automation (issue #206 §2): this computer's route for the repository, and what may
 * happen after a pull request is delivered and after it is merged. Each mode is a released engine
 * mode, never a toggle the engine would ignore. These settings allow rounds; none authorizes one:
 * each still needs the follow-up budget the owner approves with a job, against the current head.
 * Merging stays a person's decision. The dispatcher-wide limits are Settings' to change; here they
 * are shown as they apply.
 */
import { computed } from "vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import StateBanner from "../../components/StateBanner.vue";
import { atLeast, cleanupOf, type CleanupMode, LIMITS, limitOf, NEEDS, setCleanup, setFollowUp } from "../../permissions.ts";
import { useRepositoryDraft } from "../../repositoryDraft.ts";
import { useDispatcher } from "../../store.ts";
import type { FollowUpSetting, RepositoryHandle } from "../../types.ts";
import { durationText } from "../../units.ts";
import RepositoryDispatcher from "./RepositoryDispatcher.vue";

defineProps<{ handle: RepositoryHandle | null }>();
const key = defineModel<string | null>("repositoryKey", { required: true });
const store = useDispatcher();
const repo = useRepositoryDraft();
const versions = computed(() => store.boot?.engine?.versions ?? null);
const dispatchReady = computed(() => atLeast(versions.value?.dispatch, NEEDS.dispatch));
const follow = computed<FollowUpSetting>(() => repo.entry.value?.followUp ?? {});

const CI = [
  { value: "off" as const, label: "Off" },
  { value: "observe" as const, label: "Report" },
  { value: "correct" as const, label: "Correct" },
];
const REVIEWS = [
  { value: "manual" as const, label: "Ask each time" },
  { value: "authorized" as const, label: "From the budget" },
];
const CLEANUP = [
  { value: "off" as const, label: "Off" },
  { value: "manual" as const, label: "Watch" },
  { value: "plan" as const, label: "Plan" },
  { value: "execute" as const, label: "Run" },
];
function setPart(patch: Partial<FollowUpSetting>) {
  const d = repo.draft.value;
  if (d && key.value) repo.draft.value = setFollowUp(d, key.value, patch);
}
const cleanup = computed(() => cleanupOf(repo.entry.value));
function setCleanupMode(mode: CleanupMode) {
  const d = repo.draft.value;
  if (d && key.value) repo.draft.value = setCleanup(d, key.value, mode);
}
const requiredText = computed(() => (follow.value.requiredChecks ?? []).join(", "));
function setRequired(raw: string) {
  setPart({
    requiredChecks: raw
      .split(",")
      .map((n) => n.trim())
      .filter((n) => n.length > 0 && n.length <= 200)
      .slice(0, 32),
  });
}
const budgeted = computed(() => follow.value.ci === "correct" || follow.value.reviews === "authorized");
const clamp = (raw: string, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, Math.round(Number(raw)) || fallback));
const limitText = (field: (typeof LIMITS)[number]["field"]) => {
  const v = limitOf(repo.saved.value, field);
  return field === "attemptTimeoutSeconds" ? durationText(v) : String(v);
};
</script>

<template>
  <RepositoryDispatcher v-model:repository-key="key" :handle="handle" />

  <template v-if="repo.entry.value">
    <section class="pref-section" aria-labelledby="auto-after">
      <h2 id="auto-after" class="pref-heading">After delivery</h2>
      <template v-if="dispatchReady">
        <div class="pref-group">
          <PreferenceRow label="Failed checks" :description="follow.ci === 'correct' ? 'Correct failures on the delivered head, within an approved budget.' : follow.ci === 'observe' ? 'Report the delivered head\'s checks; nothing is changed.' : 'Nothing happens after delivery.'">
            <template #default="{ labelledby, describedby }">
              <ChoiceControl :model-value="follow.ci ?? 'off'" :items="CI" :labelledby="labelledby" :describedby="describedby" @update:model-value="(v) => setPart({ ci: v })" />
            </template>
          </PreferenceRow>
          <PreferenceRow label="Trusted review revisions" :description="follow.reviews === 'authorized' ? 'A trusted review starts a revision from the approved budget.' : 'You approve each revision yourself.'">
            <template #default="{ labelledby, describedby }">
              <ChoiceControl :model-value="follow.reviews ?? 'manual'" :items="REVIEWS" :labelledby="labelledby" :describedby="describedby" @update:model-value="(v) => setPart({ reviews: v })" />
            </template>
          </PreferenceRow>
          <div v-if="(follow.ci ?? 'off') !== 'off'" class="pref-row">
            <div class="pref-text">
              <label for="auto-required" class="pref-label">Required checks</label>
              <span class="pref-description">Without them a head is never called ready; a skipped check never counts as passing.</span>
            </div>
            <div class="pref-control"><UInput id="auto-required" size="sm" :model-value="requiredText" placeholder="test, lint" @change="(e: Event) => setRequired((e.target as HTMLInputElement).value)" /></div>
          </div>
          <div v-if="budgeted" class="pref-row">
            <div class="pref-text">
              <span id="auto-budget" class="pref-label">Budget offered with an approval</span>
              <span class="pref-description">You still choose and approve it for each job.</span>
            </div>
            <div class="pref-control budget">
              <UInput type="number" size="sm" :min="1" :max="5" :model-value="follow.rounds ?? 2" aria-label="Rounds (1 to 5)" @change="(e: Event) => setPart({ rounds: clamp((e.target as HTMLInputElement).value, 1, 5, 2) })" />
              <span class="pref-description">rounds over</span>
              <UInput type="number" size="sm" :min="1" :max="168" :model-value="follow.hours ?? 72" aria-label="Hours (1 to 168)" @change="(e: Event) => setPart({ hours: clamp((e.target as HTMLInputElement).value, 1, 168, 72) })" />
              <span class="pref-description">hours</span>
            </div>
          </div>
        </div>
        <p class="pref-note">A correction never disables a test, changes CI to pass, adds a secret or permission, force-pushes or merges. Cancelled and timed-out runs are reported as infrastructure, not corrected.</p>
      </template>
      <StateBanner v-else tone="neutral" headline="Available after the next engine update" :why="`Follow-up automation needs dispatch ${NEEDS.dispatch}; this build bundles ${versions?.dispatch ?? 'an unknown version'}.`" />
    </section>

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
