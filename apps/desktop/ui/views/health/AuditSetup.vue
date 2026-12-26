<script setup lang="ts">
/**
 * What to audit, and what that means, before it starts: the categories, quick or deep, and then the
 * engine's own plan (the exact commit, what can and cannot run, what an agent may read). A deep
 * audit whose agent cannot be limited to the snapshot is offered as the quick one it would be.
 */
import { computed, onMounted, ref, watch } from "vue";
import { auditActor } from "../../actorSources.ts";
import ActorScene from "../../components/ActorScene.vue";
import AppNotice from "../../components/AppNotice.vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import { type AuditPlan, checkName, reasonWords, SCOPES, type Scope } from "../../audits.ts";
import { useAudits } from "../../auditStore.ts";
import { type ClientOptions, DEFAULT, modelItems, modelNote } from "../../profiles.ts";
import { useBridge } from "../../store.ts";

const props = defineProps<{ initial: Scope[] }>();
const emit = defineEmits<{ close: []; started: [] }>();
const audits = useAudits();
const scopes = ref<Scope[]>([...props.initial]);
const mode = ref<"quick" | "deep">("quick");
const model = ref(DEFAULT);
const options = ref<ClientOptions | null>(null);
const plan = ref<AuditPlan | null>(null);
const working = ref(false);
const MODES: { value: "quick" | "deep"; label: string }[] = [
  { value: "quick", label: "Quick" },
  { value: "deep", label: "Deep" },
];

onMounted(async () => {
  // Which models may be chosen is the configuration's to say; without it the default is used.
  try {
    const r = await useBridge().read<{ clients: ClientOptions[] }>("launchOptions", { client: "claude-code" });
    options.value = r.clients?.[0] ?? null;
  } catch {
    options.value = null;
  }
});
// A plan is about one choice: another choice needs another plan. The newest answer wins.
let generation = 0;
watch(
  [scopes, mode, model],
  async () => {
    const mine = ++generation;
    plan.value = null;
    if (scopes.value.length === 0) return;
    working.value = true;
    const p = await audits.plan({
      scopes: SCOPES.map((s) => s.value).filter((s) => scopes.value.includes(s)),
      mode: mode.value,
      ...(mode.value === "deep" && model.value !== DEFAULT ? { model: model.value } : {}),
    });
    if (mine !== generation) return;
    plan.value = p;
    working.value = false;
  },
  { immediate: true, deep: true },
);
const set = (s: Scope, on: boolean | "indeterminate") => {
  scopes.value = on === true ? [...scopes.value, s] : scopes.value.filter((x) => x !== s);
};
// Who would audit (#227), from the plan itself: planned, nothing started.
const actor = computed(() => (plan.value ? auditActor({ runId: `plan:${plan.value.id}`, mode: plan.value.isolation === "unavailable" ? "quick" : plan.value.mode, state: "planned", commit: plan.value.commit, current: true, checks: plan.value.checks.map((c) => ({ id: c.id, state: "pending" })) }) : null));
const runnable = computed(() => plan.value?.checks.filter((c) => c.availability === "available") ?? []);
const idle = computed(() => plan.value?.checks.filter((c) => c.availability !== "available") ?? []);
async function start() {
  if (!plan.value || working.value) return;
  working.value = true;
  if (await audits.start(plan.value)) emit("started");
  working.value = false;
}
</script>

<template>
  <section class="panel" aria-labelledby="audit-setup-title">
    <div class="section-head">
      <h2 id="audit-setup-title" tabindex="-1">Audit repository</h2>
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-x" aria-label="Close" @click="emit('close')" />
    </div>
    <div class="audit-setup">
      <div>
        <fieldset class="checks">
          <legend>Categories</legend>
          <UCheckbox v-for="s in SCOPES" :key="s.value" :model-value="scopes.includes(s.value)" :label="s.label" @update:model-value="set(s.value, $event)" />
        </fieldset>
        <p id="audit-depth" class="label">Depth</p>
        <ChoiceControl v-model="mode" :items="MODES" labelledby="audit-depth" describedby="audit-depth-note" />
        <p id="audit-depth-note" class="pref-note">{{ mode === "quick" ? "Fixed checks. No agent, no model." : "Also starts Claude Code on your account. It can only read a copy of this commit." }}</p>
        <template v-if="mode === 'deep' && options">
          <label for="audit-model">Model</label>
          <USelect id="audit-model" v-model="model" :items="modelItems(options)" class="w-full" />
          <p class="pref-note">{{ modelNote(options) }}</p>
        </template>
      </div>
      <div aria-live="polite" :aria-busy="working">
        <p v-if="scopes.length === 0" class="muted">Choose at least one category.</p>
        <p v-else-if="!plan" class="muted">{{ working ? "Looking at the commit…" : "No plan." }}</p>
        <template v-else>
          <ActorScene v-if="actor" :actor="actor" compact :held="false" class="mb-3" />
          <dl class="facts">
            <dt>Commit</dt>
            <dd>{{ plan.ref }} · <span class="packet">commit <b>{{ plan.commit.slice(0, 12) }}</b></span></dd>
            <dt>Reads</dt>
            <dd>{{ plan.files }} files, {{ runnable.length }} of {{ plan.checks.length }} checks apply</dd>
            <dt>Access</dt>
            <dd>{{ plan.effectivePolicy }}</dd>
          </dl>
          <AppNotice v-if="plan.dirty">Your uncommitted changes are not part of it.</AppNotice>
          <AppNotice v-if="mode === 'deep' && plan.isolation === 'unavailable'" tone="warn">No agent can investigate here, so only the fixed checks would run.</AppNotice>
          <details v-if="idle.length">
            <summary>{{ idle.length }} check{{ idle.length === 1 ? "" : "s" }} will not run</summary>
            <ul>
              <li v-for="c in idle" :key="c.id">{{ checkName(c.id) }}: {{ reasonWords(c.reasonCode) }}</li>
            </ul>
          </details>
        </template>
      </div>
    </div>
    <div class="bar">
      <UButton icon="i-lucide-play" :disabled="!plan || working || audits.running" :loading="working && plan !== null" @click="start">Run audit</UButton>
      <small class="muted">Read-only. An audit approves nothing and starts no job.</small>
    </div>
  </section>
</template>
