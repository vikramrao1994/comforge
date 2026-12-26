<script setup lang="ts">
/**
 * The repository's own rules, to read (issue #223): each with what it does, what breaking it means,
 * where it comes from, where that file stands, and what is known to run it. It changes nothing: a
 * change is drafted as a specification, or edited below through the reviewed preview.
 */
import { computed, nextTick, ref, watch } from "vue";
import { ruleActor, ruleFlow } from "../../actorSources.ts";
import ActorHandoff from "../../components/ActorHandoff.vue";
import ActorAvatar from "../../components/ActorAvatar.vue";
import StatusTag from "../../components/StatusTag.vue";
import SkeletonRows from "../../components/SkeletonRows.vue";
import { copyText } from "../../copy.ts";
import { withoutHome } from "../../evidenceText.ts";
import { AREAS, type Area, areaOf, enforcement, matching, type PolicyFile, ruleEvidence, rulesFrom, standing } from "../../governance.ts";
import { emptyDraft, isDirty, loadDraft, saveDraft } from "../../spec.ts";
import { useDispatcher } from "../../store.ts";
import type { RepositoryHandle } from "../../types.ts";
import { localName, type Place, useWorkspace } from "../../workspaceStore.ts";

const props = defineProps<{ place: Place; handle: RepositoryHandle | null; focus?: string }>();
const store = useDispatcher();
const workspace = useWorkspace();
const known = computed(() => workspace.of(props.place));
const files = computed<Record<string, PolicyFile | undefined>>(() => known.value.policies);
const rules = computed(() => rulesFrom(Object.values(known.value.policies)));
const filter = ref<{ area: Area | "all"; query: string }>({ area: areaOf(props.focus) ?? "all", query: "" });
watch(
  () => props.focus,
  (f) => {
    const area = areaOf(f);
    if (area) filter.value.area = area;
  },
);
const shown = computed(() => matching(rules.value, filter.value));
const counts = computed(() => AREAS.map((a) => ({ ...a, count: rules.value.filter((r) => r.area === a.value).length })));
const chosen = ref<string | null>(null);
const current = computed(() => shown.value.find((r) => r.id === chosen.value) ?? shown.value[0] ?? null);
const file = computed(() => (current.value ? files.value[AREAS.find((a) => a.value === current.value?.area)?.kind ?? ""] : null));
const runs = computed(() => (current.value ? enforcement(current.value.area, files.value.config) : null));
// The guardian of the chosen rule (#227): this computer's reading of the file. Configured is not enforced.
const guardian = computed(() => {
  const [rule, f] = [current.value, file.value];
  if (!rule || !runs.value) return null;
  const stands = !f || f.unread || f.problem ? "unreadable" : !f.exists ? "missing" : standing(f).label.tone === "ok" ? "base" : "other";
  return ruleActor({ id: rule.id, name: rule.path, runs: runs.value.known, standing: stands, stands: standing(f).label.text, head: props.handle?.head ?? null }, { repositoryKey: props.place.key });
});
const boundary = computed(() => {
  const [rule, f] = [current.value, file.value];
  if (!rule || !runs.value || !f?.exists || f.unread || f.problem) return null;
  return ruleFlow({ id: rule.id, name: "Rule", runs: runs.value.known, standing: "other" }, runs.value.text);
});
const areaIcon = (area: Area) => AREAS.find((a) => a.value === area)?.icon ?? "i-lucide-circle";
async function onKey(event: KeyboardEvent) {
  const at = shown.value.findIndex((r) => r.id === current.value?.id);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.value.length - 1 }[event.key];
  const next = to === undefined ? undefined : shown.value[to];
  if (!next) return;
  event.preventDefault();
  chosen.value = next.id;
  await nextTick();
  document.getElementById(`rule-${next.id}`)?.focus();
}
const replacing = ref(false);
/** A committed policy is changed by a reviewed merge: the window writes the request, not the change. */
function draft() {
  const rule = current.value;
  if (!rule) return;
  const other = loadDraft();
  if (!replacing.value && other && isDirty(other)) {
    replacing.value = true;
    return;
  }
  const name = props.place.key ?? (props.handle ? localName(props.handle) : "");
  saveDraft({
    ...emptyDraft("refactor"),
    repositoryKey: props.place.key,
    repositoryName: name,
    commit: props.handle?.head ?? null,
    title: `Change the rule "${rule.title}"`,
    body: `## Motivation\n\n\n## The rule today\n\n\`\`\`text\n${ruleEvidence(rule, file.value)}\n\`\`\`\n\n## Change\n\n\n## Behaviour that must not change\n\n- Every other rule of \`${rule.path}\`\n\n## Acceptance\n\n- [ ] The policy change is a change of its own, reviewed by the owner\n- [ ] \`comforge security check\` names it as a policy change\n`,
  });
  store.go({ name: "new", query: "written" });
}
watch(current, () => {
  replacing.value = false;
});
</script>

<template>
  <section aria-labelledby="rules-title">
    <div class="section-head">
      <h2 id="rules-title">Rules</h2>
      <small v-if="known.readAt" class="muted">{{ rules.length }} in {{ Object.values(files).filter((f) => f?.exists).length }} file{{ Object.values(files).filter((f) => f?.exists).length === 1 ? "" : "s" }}</small>
    </div>
    <!-- Where each file stands: what is here, what is committed, what governed work is judged by. -->
    <ul v-if="known.readAt" class="policy-files" aria-label="Policy files">
      <li v-for="f in files" :key="f?.kind" :title="standing(f).detail"><code>{{ f?.path }}</code><StatusTag :label="standing(f).label" /></li>
    </ul>
    <SkeletonRows v-if="!known.readAt" label="Reading the repository's policies…" />
    <p v-else-if="!rules.length && Object.values(files).some((f) => f?.unread || f?.problem)" class="muted">No rule can be shown: the files above could not be read.</p>
    <p v-else-if="!rules.length" class="muted">The repository has no rule of its own yet. Set up Comforge proposes some from its structure, below.</p>
    <template v-else>
      <div class="toolbar">
        <UInput v-model="filter.query" class="search" type="search" icon="i-lucide-search" placeholder="Filter rules" aria-label="Filter rules" maxlength="100" />
        <div class="segmented" role="group" aria-label="Area">
          <UButton v-for="a in counts.filter((x) => x.count)" :key="a.value" size="sm" color="neutral" variant="ghost" :icon="a.icon" :aria-pressed="filter.area === a.value" @click="filter.area = filter.area === a.value ? 'all' : a.value">{{ a.label }} <span class="tab-count">{{ a.count }}</span></UButton>
        </div>
      </div>
      <p v-if="!shown.length" class="muted">No rule matches.</p>
      <div v-else class="finding-split">
        <ul class="finding-list" aria-label="Rules" @keydown="onKey">
          <li v-for="r in shown" :key="r.id" class="finding" :data-current="current?.id === r.id || undefined">
            <UIcon :name="areaIcon(r.area)" class="size-4 rule-glyph" aria-hidden="true" />
            <button :id="`rule-${r.id}`" type="button" class="finding-open" :aria-current="current?.id === r.id ? 'true' : undefined" :tabindex="current?.id === r.id ? 0 : -1" @click="chosen = r.id">
              <span class="finding-title">{{ r.title }}</span>
              <span class="finding-meta">{{ r.does ?? r.type }}</span>
            </button>
            <StatusTag :label="r.consequence" still />
          </li>
        </ul>
        <section v-if="current && runs" :key="current.id" class="finding-inspector" aria-labelledby="rule-title">
          <!-- The guardian (#227), in the head: what reads the rule, said once; where it stands and what runs it are the facts below. -->
          <div class="finding-inspector-head"><StatusTag :label="current.consequence" still /><small>{{ current.type }}</small><span v-if="guardian" class="agent-line rule-guardian"><ActorAvatar :actor="guardian" :size="18" still /><small>{{ guardian.who }}</small></span></div>
          <h3 id="rule-title">{{ current.title }}</h3>
          <p>{{ current.does ?? "This version of Studio does not know this type of rule. The engine that reads it does." }}</p>
          <p v-if="current.why">{{ current.why }}</p>
          <dl class="facts">
            <template v-for="f in current.facts" :key="f.label">
              <dt>{{ f.label }}</dt>
              <dd>{{ f.value }}</dd>
            </template>
            <dt>Source</dt>
            <dd><code>{{ current.path }}</code> <small class="muted">{{ current.pointer }}</small></dd>
            <dt>Stands</dt>
            <dd><StatusTag :label="standing(file).label" still /> <small class="muted">{{ standing(file).detail }}</small></dd>
            <dt>Run by</dt>
            <dd><StatusTag v-if="!runs.known" :label="{ text: 'Not verified', tone: 'neutral' }" still /> {{ runs.text }}</dd>
          </dl>
          <details v-if="current.exceptions.length">
            <summary>{{ current.exceptions.length }} exception{{ current.exceptions.length === 1 ? "" : "s" }}</summary>
            <ul><li v-for="e in current.exceptions" :key="e">{{ e }}</li></ul>
          </details>
          <p v-if="current.fix"><strong>When it stops you.</strong> {{ current.fix }}</p>
          <p v-if="replacing" class="field-error" role="status">You have another unpublished draft. Press again to replace it.</p>
          <div class="bar">
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-file-text" @click="draft">{{ replacing ? "Replace it" : "Draft a change" }}</UButton>
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-copy" @click="copyText(withoutHome(ruleEvidence(current, file), handle?.path), 'Rule', `${current.path}${current.pointer}`)">Copy evidence</UButton>
          </div>
          <!-- The boundary, drawn (#227, R1): the policy file on one side, a validation command on the other,
               and "Not verified" across the line where none was seen to run the rule. After the actions. -->
          <ActorHandoff v-if="boundary" :key="current.id" :handoff="boundary" compact class="mt-3" />
        </section>
      </div>
    </template>
  </section>
</template>
