<script setup lang="ts">
/**
 * Structured editors for the repository's own policy files. The published policy engine judges
 * every draft in the preview (valid or not, tightened or relaxed); the exact text and its
 * difference are shown before anything is written, and the write is confirmed natively.
 */
import IconAction from "../../components/IconAction.vue";
import { computed, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import FlowStepper, { type FlowStep } from "../../components/FlowStepper.vue";
import StateBanner from "../../components/StateBanner.vue";
import StatusTag from "../../components/StatusTag.vue";
import type { Label } from "../../model.ts";
import {
  ACTIONS,
  addDomain,
  domainsOf,
  type Policy,
  type PolicyKind,
  removeDomain,
  rulesOf,
  SEVERITIES,
  setMayImport,
  setRuleField,
  setTdd,
  setValidationCommands,
  type Tdd,
  tddOf,
  type ValidationCommand,
  validationCommands,
} from "../../policyDraft.ts";
import { useBridge, useDispatcher } from "../../store.ts";

const props = defineProps<{ handle: string }>();
const emit = defineEmits<{ editing: [boolean] }>();
const store = useDispatcher();
const bridge = useBridge();

const KINDS: { label: string; value: PolicyKind }[] = [
  { label: "Lifecycle configuration", value: "config" },
  { label: "Architecture", value: "architecture" },
  { label: "Hygiene", value: "hygiene" },
  { label: "Security", value: "security" },
];
const kind = ref<PolicyKind>("config");
const file = ref<{ path: string; exists: boolean; revision: string | null; value: Policy | null; problem: string | null } | null>(null);
const draft = ref<Policy | null>(null);
const problem = ref<string | null>(null);
const preview = ref<Record<string, any> | null>(null);
/** Where the edit is: a draft, under review, or written locally (never "on the base branch" here). */
const stage = ref<"edit" | "review" | "written">("edit");
/** The write was refused because the file or the preview changed since it was reviewed. */
const conflict = ref<string | null>(null);
const STALE = new Set(["plan-stale", "plan-expired", "policy-stale"]);
const steps = computed<FlowStep[]>(() => {
  const at = { edit: 0, review: 1, written: 3 }[stage.value];
  return ["Edit", "Review", "Confirm", "Written locally", "On the base branch"].map((name, i) => ({
    name,
    // The base branch is never claimed here: it changes only by a reviewed merge, on GitHub.
    state: i < at ? "done" : i === at ? "current" : "todo",
  }));
});

async function load() {
  preview.value = null;
  problem.value = null;
  conflict.value = null;
  stage.value = "edit";
  file.value = await store.run("policy", () => bridge.repositoryRead(props.handle, "policyRead", { kind: kind.value }));
  draft.value = file.value?.value ? JSON.parse(JSON.stringify(file.value.value)) : null;
  syncForms();
}
watch(kind, load, { immediate: true });

// ── Forms over the draft ────────────────────────────────────────────────────────────────
const commands = ref<ValidationCommand[]>([]);
const tdd = ref<Tdd>({ mode: "off", runnerKind: "none", run: "", testPaths: "" });
const newDomain = ref({ id: "", root: "", description: "" });
function syncForms() {
  if (!draft.value || kind.value !== "config") return;
  commands.value = validationCommands(draft.value);
  tdd.value = tddOf(draft.value);
}
const domains = computed(() => (draft.value ? domainsOf(draft.value) : []));
const rules = computed(() => (draft.value ? rulesOf(draft.value) : []));
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(file.value?.value ?? null));

type Edit = { ok: true; draft: Policy } | { ok: false; reason: string };
const done = (d: Policy): Edit => ({ ok: true, draft: d });
function edit(change: (d: Policy) => Edit) {
  if (!draft.value) return;
  const r = change(draft.value);
  if (!r.ok) {
    problem.value = r.reason;
    return;
  }
  problem.value = null;
  draft.value = r.draft;
  preview.value = null;
  stage.value = "edit";
}
const applyCommands = () => edit((d) => setValidationCommands(d, commands.value));
const applyTdd = () => edit((d) => setTdd(d, tdd.value));
function toggleImport(id: string, target: string, on: boolean) {
  edit((d) => {
    const current = domainsOf(d).find((x) => x.id === id)?.mayImport ?? [];
    return done(setMayImport(d, id, on ? [...current, target] : current.filter((t) => t !== target)));
  });
}
function addNewDomain() {
  edit((d) => addDomain(d, { ...newDomain.value, mayImport: [] }));
  if (!problem.value) newDomain.value = { id: "", root: "", description: "" };
}

// ── Advanced: the whole file as JSON ────────────────────────────────────────────────────
const json = ref("");
function openJson(event: Event) {
  if ((event.target as HTMLDetailsElement).open) json.value = JSON.stringify(draft.value, null, 2);
}
function useJson() {
  try {
    const parsed = JSON.parse(json.value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("the file is one JSON object");
    edit(() => done(parsed as Policy));
    syncForms();
  } catch (error) {
    problem.value = `Not valid JSON: ${(error as Error).message}`;
  }
}

// ── Preview and write ───────────────────────────────────────────────────────────────────
async function review() {
  if (!draft.value) return;
  conflict.value = null;
  preview.value = await store.run("policy-preview", () =>
    bridge.repositoryPreview(props.handle, "policy", { kind: kind.value, draft: draft.value as Policy }),
  );
  if (preview.value) stage.value = "review";
}
async function write() {
  const p = preview.value?.plan;
  if (!p) return;
  const done = await store.run("policy-apply", () => bridge.repositoryApply(p.planId, p.digest));
  if (done) {
    store.notice = `${file.value?.path} was written locally. Commit it and merge it through review: governed work reads the policy from the base branch.`;
    await load();
    stage.value = "written";
  } else if (store.lastError && STALE.has(store.lastError.code)) {
    // Nothing was written. The draft is kept; the review must be made again against the file now.
    conflict.value = store.lastError.code;
    store.lastError = null;
    preview.value = null;
    stage.value = "edit";
  }
}
const verdict = computed<Label | null>(() => {
  const c = preview.value?.preview?.classification as string | undefined;
  if (!c) return null;
  if (c === "tightened") return { text: "Stricter", tone: "ok" };
  if (c === "equivalent" || c === "unchanged") return { text: "Same enforcement", tone: "neutral" };
  if (c === "relaxed") return { text: "Relaxes the policy", tone: "warn" };
  if (c === "mixed") return { text: "Stricter and relaxed in places", tone: "warn" };
  return { text: "Effect unknown", tone: "warn" };
});
const relaxes = computed(() => ["relaxed", "mixed", "unknown"].includes(preview.value?.preview?.classification ?? ""));
// The screen around it draws its own button quietly meanwhile.
watch(() => dirty.value || preview.value !== null, (now) => emit("editing", now));
</script>

<template>
  <section aria-labelledby="policy-editor">
    <div class="row">
      <USelect v-model="kind" :items="KINDS" aria-label="Policy file" />
    </div>
    <p class="muted">
      Edit <code>{{ file?.path ?? "…" }}</code> here. Each change is previewed and judged by the published Comforge policy engine first, then written locally after you confirm. Values not shown here are kept as they are.
    </p>
    <FlowStepper :steps="steps" label="Policy edit stages" class="my-2" />
    <StateBanner
      v-if="conflict"
      tone="warn"
      live
      headline="Nothing was written: the file or the preview changed since you reviewed it."
      why="Your draft is kept. Preview it again to review it against the file as it is now, or discard it and read the file again."
      :code="conflict"
    >
      <template #actions>
        <UButton :disabled="store.busy !== null" @click="review">Preview again</UButton>
        <UButton color="neutral" variant="outline" @click="load">Discard and reload</UButton>
      </template>
    </StateBanner>
    <AppNotice v-if="file && !file.exists">This file does not exist yet. Create it with <strong>Set up Comforge</strong> above, then edit it here.</AppNotice>
    <AppNotice v-if="file?.problem" tone="error">The file is not valid JSON ({{ file.problem }}). Fix it in your editor; nothing is written over it here.</AppNotice>
    <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>

    <template v-if="draft && !preview">
      <template v-if="kind === 'config'">
        <h3>Validation commands</h3>
        <p class="muted">What <code>comforge verify</code> runs on every governed change, in order. Words only: no shell.</p>
        <div v-for="(command, i) in commands" :key="i" class="bar">
          <UInput v-model="command.name" :aria-label="`Name of command ${i + 1}`" class="w-40" spellcheck="false" />
          <UInput v-model="command.run" :aria-label="`Command ${i + 1}`" class="w-full" spellcheck="false" />
          <IconAction action="delete" :label="`Remove command ${i + 1}`" @click="commands.splice(i, 1)" />
        </div>
        <div class="bar">
          <UButton color="neutral" variant="outline" @click="commands.push({ name: '', run: '' })">Add command</UButton>
          <UButton color="neutral" variant="outline" @click="applyCommands">Use these commands</UButton>
        </div>
        <h3>Test-driven development</h3>
        <div class="grid">
          <div>
            <label for="tdd-mode">Mode</label>
            <USelect id="tdd-mode" v-model="tdd.mode" :items="['off', 'observe', 'enforce']" class="w-full" />
          </div>
          <div>
            <label for="tdd-runner">Test runner</label>
            <USelect
              id="tdd-runner"
              v-model="tdd.runnerKind"
              :items="[{ label: 'None', value: 'none' }, 'bun', 'vitest', 'go', 'pytest', 'generic']"
              class="w-full"
            />
          </div>
        </div>
        <label for="tdd-run">Focused test command</label>
        <UInput id="tdd-run" v-model="tdd.run" class="w-full" spellcheck="false" placeholder="bun test" />
        <label for="tdd-paths">Test paths (one per line)</label>
        <UTextarea id="tdd-paths" v-model="tdd.testPaths" class="w-full" :rows="2" spellcheck="false" />
        <small>A generic runner never proves a failing test first, so enforce needs bun, vitest, go or pytest. Cargo has no focused runner.</small>
        <div><UButton color="neutral" variant="outline" @click="applyTdd">Use these settings</UButton></div>
      </template>

      <template v-else-if="kind === 'architecture'">
        <h3>Domains and allowed dependencies</h3>
        <p class="muted">A domain owns a folder. An import between domains is allowed only where it is ticked.</p>
        <div class="list">
          <div v-for="domain in domains" :key="domain.id">
            <div class="row">
              <div>
                <strong>{{ domain.id }}</strong> <code>{{ domain.root }}</code><br />
                <small>{{ domain.description }}</small>
              </div>
              <IconAction action="delete" :label="`Remove domain ${domain.id}`" @click="edit((d) => done(removeDomain(d, domain.id)))" />
            </div>
            <div class="bar" role="group" :aria-label="`${domain.id} may import`">
              <UCheckbox
                v-for="other in domains.filter((o) => o.id !== domain.id)"
                :key="other.id"
                :model-value="domain.mayImport.includes(other.id)"
                :label="`may import ${other.id}`"
                @update:model-value="(on: boolean | 'indeterminate') => toggleImport(domain.id, other.id, on === true)"
              />
            </div>
          </div>
        </div>
        <div class="grid">
          <UInput v-model="newDomain.id" aria-label="New domain id" placeholder="domain id" spellcheck="false" />
          <UInput v-model="newDomain.root" aria-label="New domain folder" placeholder="src/area" spellcheck="false" />
        </div>
        <UInput v-model="newDomain.description" aria-label="New domain description" placeholder="What it owns" class="w-full" />
        <UButton color="neutral" variant="outline" :disabled="!newDomain.id || !newDomain.root" @click="addNewDomain">Add domain</UButton>
      </template>

      <template v-if="kind !== 'config'">
        <h3>Rules</h3>
        <div class="list">
          <div v-for="rule in rules" :key="rule.id" class="row">
            <div>
              <strong>{{ rule.id }}</strong><br />
              <small>{{ rule.type }}</small>
            </div>
            <div class="bar">
              <USelect
                v-if="rule.severity"
                :model-value="rule.severity"
                :items="[...SEVERITIES]"
                :aria-label="`Severity of ${rule.id}`"
                @update:model-value="(v: unknown) => edit((d) => done(setRuleField(d, rule.id, 'severity', String(v))))"
              />
              <USelect
                v-if="rule.action"
                :model-value="rule.action"
                :items="[...ACTIONS]"
                :aria-label="`Action of ${rule.id}`"
                @update:model-value="(v: unknown) => edit((d) => done(setRuleField(d, rule.id, 'action', String(v))))"
              />
              <UInput
                v-if="rule.maxBytes !== undefined"
                type="number"
                :model-value="rule.maxBytes"
                :aria-label="`Largest file in bytes for ${rule.id}`"
                class="w-32"
                @change="(e: Event) => edit((d) => done(setRuleField(d, rule.id, 'maxBytes', Number((e.target as HTMLInputElement).value))))"
              />
            </div>
          </div>
        </div>
        <small v-if="kind === 'security'">A security policy is read from the base branch when a change is judged: an edit here is a proposal the owner reviews in a change of its own.</small>
      </template>

      <details @toggle="openJson">
        <summary>Advanced: edit the whole file as JSON</summary>
        <UTextarea v-model="json" class="w-full font-mono" :rows="14" spellcheck="false" aria-label="The policy file as JSON" />
        <UButton color="neutral" variant="outline" @click="useJson">Use this JSON</UButton>
      </details>

      <div class="bar">
        <UButton :color="dirty ? 'primary' : 'neutral'" :variant="dirty ? 'solid' : 'outline'" :disabled="store.busy !== null || !dirty" @click="review" icon="i-lucide-eye">Preview changes</UButton>
        <UButton color="neutral" variant="outline" :disabled="!dirty" @click="load">Discard</UButton>
      </div>
    </template>

    <div v-if="preview" class="panel">
      <div class="row">
        <h3>Review: {{ preview.preview.path }}</h3>
        <StatusTag v-if="verdict" :label="verdict" />
      </div>
      <ul v-if="preview.preview.changes?.length">
        <li v-for="(change, i) in preview.preview.changes" :key="i">
          <strong>{{ change.effect === "tightened" ? "Stricter" : change.effect === "relaxed" ? "Relaxed" : "Effect unknown" }}:</strong> {{ change.detail }} <small>({{ change.code }})</small>
        </li>
      </ul>
      <AppNotice v-if="relaxes" tone="warn">
        <template v-if="preview.preview.classification === 'unknown'">The policy engine cannot tell whether this change relaxes what the policy enforces, compared with the file on disk; treat it as one. </template>
        <template v-else>This change relaxes what the policy enforces, compared with the file on disk. </template>
        A relaxation needs the owner's review before it is merged.
      </AppNotice>
      <details open>
        <summary>Exact difference</summary>
        <pre class="diff code-surface">{{ preview.preview.diff.lines.join("\n") }}</pre>
      </details>
      <div class="bar">
        <UButton color="neutral" variant="outline" @click="(preview = null), (stage = 'edit')">Back</UButton>
        <UButton :disabled="store.busy !== null || preview.preview.unchanged" @click="write" icon="i-lucide-save">Write file</UButton>
      </div>
      <small>Written locally only. Nothing is committed or pushed.</small>
    </div>
  </section>
</template>
