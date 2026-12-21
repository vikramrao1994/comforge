<script setup lang="ts">
/**
 * Settings › Dispatcher (issue #206 §2): the limits that apply to every repository this dispatcher
 * runs: attempts, the attempt timeout, concurrency. They live here, once; a repository shows them
 * read-only. A job's own budget, expiry, agents and delivery are chosen with its approval. One
 * draft, one review, one save through the native confirmation, which names what widens.
 */
import { computed, ref, watch } from "vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import { changed } from "../../draft.ts";
import { useFeedback } from "../../feedback.ts";
import { LIMITS, type LimitField, limitOf, setLimit } from "../../permissions.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { DispatchConfig } from "../../types.ts";
import { type DurationUnit, durationText, joinDuration, splitDuration } from "../../units.ts";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();
const saved = computed(() => store.config?.config ?? null);
const draft = ref<DispatchConfig | null>(null);
const reload = () => {
  draft.value = saved.value ? (JSON.parse(JSON.stringify(saved.value)) as DispatchConfig) : null;
};
reload();
watch(saved, () => {
  if (!changed(draft.value, saved.value) || draft.value === null) reload();
});
const dirty = computed(() => changed(draft.value, saved.value));
const changes = computed(() =>
  LIMITS.filter((l) => limitOf(saved.value, l.field) !== limitOf(draft.value, l.field)).map((l) => ({
    text: `${l.label.replace(" (seconds)", "")}: ${show(l.field, limitOf(saved.value, l.field))} → ${show(l.field, limitOf(draft.value, l.field))}`,
    widens: limitOf(draft.value, l.field) > limitOf(saved.value, l.field),
  })),
);
const show = (field: LimitField, v: number) => (field === "attemptTimeoutSeconds" ? durationText(v) : String(v));
const problem = ref<Record<string, string>>({});

function setCount(field: LimitField, raw: string) {
  const spec = LIMITS.find((l) => l.field === field);
  const n = Number(raw);
  if (!draft.value || !spec) return;
  if (!Number.isInteger(n) || n < spec.min || n > spec.max) {
    problem.value = { ...problem.value, [field]: `A whole number from ${spec.min} to ${spec.max}.` };
    return;
  }
  problem.value = { ...problem.value, [field]: "" };
  draft.value = setLimit(draft.value, field, n);
}
// The timeout in the largest unit that holds it exactly: what is saved is what is shown.
const timeout = computed(() => splitDuration(limitOf(draft.value, "attemptTimeoutSeconds")));
const UNITS = [
  { label: "seconds", value: "seconds" as const },
  { label: "minutes", value: "minutes" as const },
  { label: "hours", value: "hours" as const },
];
function setAttemptTimeout(value: number, unit: DurationUnit) {
  const spec = LIMITS.find((l) => l.field === "attemptTimeoutSeconds");
  const seconds = joinDuration(value, unit);
  if (!draft.value || !spec) return;
  if (seconds === null || seconds < spec.min || seconds > spec.max) {
    problem.value = { ...problem.value, attemptTimeoutSeconds: `From ${durationText(spec.min)} to ${durationText(spec.max)}, in whole units.` };
    return;
  }
  problem.value = { ...problem.value, attemptTimeoutSeconds: "" };
  draft.value = setLimit(draft.value, "attemptTimeoutSeconds", seconds);
}

async function save() {
  if (!draft.value) return;
  const result = await store.run("save", () => bridge.configSave(draft.value as unknown as Record<string, unknown>, store.config?.revision ?? null));
  if (!result) {
    if (store.lastError?.code === "config-stale")
      feedback.notify({ key: "limits:stale", tone: "warn", title: "The configuration changed elsewhere", detail: "Reload it and review your changes again.", sticky: true });
    return;
  }
  const restart = Boolean((result as { restartRequired?: boolean }).restartRequired);
  await store.loadConfig();
  reload();
  feedback.notify({
    key: "limits:saved",
    tone: restart ? "warn" : "ok",
    title: restart ? "Saved · restart the dispatcher to use it" : "Saved",
    detail: "Limits apply to every repository. Jobs already running keep the limits they started with.",
  });
}
</script>

<template>
  <section class="pref-section" aria-labelledby="limits-heading">
    <h2 id="limits-heading" class="pref-heading">Limits for every repository</h2>
    <p v-if="!draft" class="pref-description">No dispatch configuration yet: add a repository's route first.</p>
    <div v-else class="pref-group">
      <template v-for="l in LIMITS" :key="l.field">
        <PreferenceRow v-if="l.field === 'attemptTimeoutSeconds'" label="Attempt timeout" :description="problem[l.field] || `An attempt still running after this is stopped. ${durationText(l.min)} to ${durationText(l.max)}.`">
          <div class="duration">
            <UInput type="number" size="sm" :min="1" :model-value="timeout.value" aria-label="Attempt timeout" :aria-invalid="Boolean(problem[l.field]) || undefined" @change="(e: Event) => setAttemptTimeout(Number((e.target as HTMLInputElement).value), timeout.unit)" />
            <USelect size="sm" :model-value="timeout.unit" :items="UNITS" aria-label="Unit" @update:model-value="(u: DurationUnit) => setAttemptTimeout(timeout.value, u)" />
          </div>
        </PreferenceRow>
        <PreferenceRow v-else :label="l.label" :description="problem[l.field] || `${l.min} to ${l.max}.`">
          <UInput type="number" size="sm" :min="l.min" :max="l.max" :model-value="limitOf(draft, l.field)" :aria-label="l.label" :aria-invalid="Boolean(problem[l.field]) || undefined" @change="(e: Event) => setCount(l.field, (e.target as HTMLInputElement).value)" />
        </PreferenceRow>
      </template>
    </div>
    <p class="pref-note">How long a job's approval lasts, how many launches and follow-up rounds it covers, its agents and its delivery are chosen when you approve that job.</p>
    <div v-if="dirty" class="limits-review" role="region" aria-label="Unsaved limits">
      <ul class="changes">
        <li v-for="c in changes" :key="c.text" :data-widens="c.widens || undefined">
          <UIcon v-if="c.widens" name="i-lucide-triangle-alert" class="size-4" aria-hidden="true" />{{ c.text }}
        </li>
      </ul>
      <div class="bar">
        <UButton :disabled="store.busy !== null" icon="i-lucide-save" @click="save">Save limits</UButton>
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="reload">Discard</UButton>
      </div>
    </div>
  </section>
</template>
