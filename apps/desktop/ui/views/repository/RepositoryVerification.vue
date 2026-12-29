<script setup lang="ts">
/**
 * What an optional, experimental model checker said about this repository's graph and about models of
 * Comforge (issue #232). Studio's own CLI cannot ask it, so nothing is started here: the commands are
 * there to copy, and a report that the person opens is shown as it is, beside the commit it is of. It is
 * apart from the repository's checks, and passes none of them.
 */
import { computed, nextTick, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import EmptyState from "../../components/EmptyState.vue";
import StatusTag from "../../components/StatusTag.vue";
import { copyText } from "../../copy.ts";
import { withoutHome } from "../../evidenceText.ts";
import type { RepositoryHandle } from "../../types.ts";
import { type Answer, changesAt, countsOf, handoffText, isCurrent, labelOf, MAX_REPORT_BYTES, type OwnModel, parseRun, useOpenedReports, type VerificationOutcome } from "../../verification.ts";
import type { Place } from "../../workspaceStore.ts";

const props = defineProps<{ place: Place; handle: RepositoryHandle | null }>();
const COMMANDS = [
  { text: "comforge verification doctor --json > verification.json", says: "whether an engine is set up and answers" },
  { text: "comforge verification check --scope all --json > verification.json", says: "ask it, and write the report to open here" },
  { text: "comforge verification check --scope consumer --json > verification.json", says: "ask about the models that this repository brings itself, in comforge.models.json" },
];
const opened = useOpenedReports();
const id = computed(() => props.place.key ?? props.place.handle ?? "");
const report = computed(() => opened.get(id.value) ?? null);
const run = computed(() => report.value?.run ?? null);
const current = computed(() => (run.value ? isCurrent(run.value, props.handle?.head) : false));
const problem = ref<string | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const only = ref<VerificationOutcome | null>(null);
const chosen = ref<string | null>(null);
const step = ref(0);
const counts = computed(() => (run.value ? countsOf(run.value).filter((c) => c.count > 0) : []));
const shown = computed(() => (run.value?.answers ?? []).filter((a) => only.value === null || a.outcome === only.value));
const answer = computed<Answer | null>(() => shown.value.find((a) => a.id === chosen.value) ?? null);
const last = computed(() => (answer.value?.witness.length ?? 1) - 1);
const changes = computed(() => (answer.value && step.value > 0 ? changesAt(answer.value.witness, step.value) : []));
watch(answer, () => {
  step.value = 0;
});

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // The same file can be chosen again: it may have been written anew.
  input.value = "";
  if (!file) return;
  if (file.size > MAX_REPORT_BYTES) {
    problem.value = "The file is larger than 4 MB. Nothing of it is shown.";
    return;
  }
  const read = parseRun(await file.text());
  problem.value = read.ok ? null : read.problem;
  if (!read.ok) return;
  only.value = chosen.value = null;
  opened.set(id.value, { run: read.run, name: file.name });
  await nextTick();
  document.getElementById("verification-report")?.focus();
}
function close() {
  opened.delete(id.value);
  only.value = chosen.value = null;
}
/** How many guards the model needs, and how many of them are as the repository says. */
const guardsOf = (own: OwnModel) => {
  const held = own.guards.filter((g) => g.ok);
  const redundant = held.filter((g) => g.expected === "redundant").length;
  return `Left out one at a time: ${held.length - redundant} needed, ${redundant} redundant, ${own.guards.length - held.length} not as declared`;
};
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const handoff = () => answer.value && run.value && copyText(withoutHome(handoffText(run.value, answer.value), props.handle?.path ?? null), "Finding", "Paste it in your own terminal. No agent was started.");
</script>

<template>
  <div>
    <div class="section-head">
      <p class="pref-note">A model checker looks for a sequence of events that breaks a rule. It is separate from this repository's checks: it passes none of them and allows nothing.</p>
      <span class="bar">
        <input ref="picker" type="file" accept="application/json,.json" class="sr-only" tabindex="-1" aria-hidden="true" data-testid="verification-file" @change="onFile" />
        <UButton size="sm" color="neutral" variant="outline" class="shrink-0 whitespace-nowrap" icon="i-lucide-folder-open" @click="picker?.click()">{{ run ? "Open another report" : "Open a report" }}</UButton>
      </span>
    </div>
    <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>

    <EmptyState v-if="!run" title="No report opened" body="Studio does not run the engine. It is optional, off until comforge.config.json enables it, and you build it yourself. Run these in the repository, then open the file." icon="i-lucide-flask-conical">
      <ul class="evidence-list">
        <li v-for="c in COMMANDS" :key="c.text" class="evidence-row">
          <code class="evidence-title">{{ c.text }}</code>
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-copy" :aria-label="`Copy: ${c.text}`" @click="copyText(c.text, 'Command', 'Paste it in your own terminal. Nothing was started.')">Copy</UButton>
          <small class="muted evidence-detail">{{ c.says }}</small>
        </li>
      </ul>
    </EmptyState>

    <div v-else role="group" aria-label="The opened report">
      <p id="verification-report" class="audit-line" tabindex="-1">
        <StatusTag v-if="!run.setup" :label="current ? { text: 'Of this commit', tone: 'info' } : { text: 'Of another commit', tone: 'warn' }" still />
        <span><code>{{ report?.name }}</code><template v-if="!run.setup"> · commit <code>{{ run.head.slice(0, 7) }}</code></template>. Opened from a file: Studio did not run it.</span>
        <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-x" @click="close">Close</UButton>
      </p>
      <AppNotice v-if="!current && !run.setup" tone="warn">The repository is at {{ handle?.head ? handle.head.slice(0, 7) : "an unknown commit" }}. This says nothing about it: run the check again.</AppNotice>
      <dl v-if="run.setup" class="facts" data-testid="verification-setup">
        <dt>Engine</dt>
        <dd><StatusTag :label="run.setup.label" still /></dd>
        <template v-if="run.detail"><dt>It says</dt><dd>{{ run.detail }}</dd></template>
        <template v-if="run.setup.contained"><dt>Contained</dt><dd>{{ run.setup.contained }}</dd></template>
        <dt>Next</dt>
        <dd>{{ run.setup.next }}</dd>
      </dl>
      <AppNotice v-else-if="run.answers.length === 0" tone="warn">Nothing was asked: {{ run.detail || run.state }}.</AppNotice>
      <template v-else>
        <AppNotice v-if="run.notAsked?.length" tone="warn">Not asked in this run: {{ run.notAsked.join(", ") }}.</AppNotice>
        <p v-if="run.answers.some((a) => a.own)" class="pref-note">These models, their names and bounds are the repository's own words. Studio checks that the file agrees with itself, and does not check its digests: someone could have edited it.</p>
        <div class="toolbar" role="group" aria-label="Show">
          <UButton size="sm" color="neutral" :variant="only === null ? 'soft' : 'ghost'" :aria-pressed="only === null" @click="only = null">All {{ run.answers.length }}</UButton>
          <UButton v-for="c in counts" :key="c.outcome" size="sm" color="neutral" :variant="only === c.outcome ? 'soft' : 'ghost'" :aria-pressed="only === c.outcome" @click="only = c.outcome">{{ c.label }} {{ c.count }}</UButton>
        </div>
        <ul class="evidence-list group-block">
          <li v-for="a in shown" :key="a.id" class="evidence-row" :aria-current="answer?.id === a.id || undefined">
            <span class="evidence-title">{{ sentence(a.says) }}</span>
            <StatusTag :label="labelOf(a, current)" still />
            <small class="muted evidence-detail"><code>{{ a.model }}</code> · {{ a.states.toLocaleString("en") }} states, {{ a.complete ? "all of them" : "not all" }}<template v-if="a.reason"> · {{ a.reason }}</template><template v-if="a.tolerated.length"> · incomplete facts let pass</template></small>
            <UButton size="sm" color="neutral" variant="outline" class="justify-self-start" :aria-expanded="answer?.id === a.id" aria-controls="verification-answer" @click="chosen = answer?.id === a.id ? null : a.id">{{ answer?.id === a.id ? "Close" : "Look at it" }}</UButton>
          </li>
        </ul>
        <section v-if="answer" id="verification-answer" class="finding-inspector" aria-labelledby="verification-answer-title">
          <div class="graph-inspector-head">
            <h3 id="verification-answer-title">{{ answer.model }}</h3>
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-copy" @click="handoff">Copy for an agent</UButton>
          </div>
          <dl class="facts">
            <dt>Within</dt>
            <dd>{{ Object.entries(answer.bounds).map(([k, v]) => `${k} ${v}`).join(" · ") || "—" }}</dd>
            <dt>Seen</dt>
            <dd>{{ answer.states.toLocaleString("en") }} states, {{ answer.transitions.toLocaleString("en") }} transitions, {{ answer.complete ? "all of them" : "not all of them" }}</dd>
            <template v-if="answer.detail"><dt>It says</dt><dd>{{ answer.detail }}</dd></template>
            <template v-if="answer.property"><dt>Broken</dt><dd><code>{{ answer.property }}</code></dd></template>
            <template v-if="answer.gaps.length"><dt>Missing</dt><dd>{{ answer.gaps.join("; ") }}</dd></template>
            <template v-if="answer.tolerated.length"><dt>Let pass</dt><dd>{{ answer.tolerated.join("; ") }}. The policy allows this, so the proof is in spite of it.</dd></template>
            <template v-if="answer.notCovered.length"><dt>Rules not covered</dt><dd>{{ answer.notCovered.join(", ") }}</dd></template>
            <template v-if="answer.own"><dt>Taken for granted</dt><dd>{{ answer.own.assumptions.join("; ") }}</dd></template>
            <template v-if="answer.own?.guards.length"><dt>Guards</dt><dd>{{ guardsOf(answer.own) }}</dd></template>
            <dt>Engine</dt>
            <dd>{{ answer.engine || "not asked" }}</dd>
            <template v-if="answer.contained"><dt>Contained</dt><dd>{{ answer.contained }}</dd></template>
          </dl>
          <p v-if="answer.outcome === 'proved'" class="pref-note">Proved of the model, within these bounds. Not of the code that the model describes.</p>
          <ul v-if="answer.own?.guards.some((g) => !g.ok)" class="evidence-list" aria-label="Guards that are not as declared">
            <li v-for="g in answer.own.guards.filter((x) => !x.ok)" :key="g.name" class="evidence-row"><span class="evidence-title">Without <code>{{ g.name }}</code>: {{ g.found }}, and the repository declares {{ g.expected }}</span></li>
          </ul>
          <ul v-if="answer.found.length" class="evidence-list">
            <li v-for="f in answer.found.slice(0, 50)" :key="f" class="evidence-row"><span class="evidence-title">{{ f }}</span></li>
          </ul>
          <p v-if="answer.found.length > 50" class="pref-note">The first 50 of {{ answer.found.length }}.</p>
          <template v-if="answer.witness.length > 1">
            <div class="section-head group-block">
              <h3>The way there, step {{ step }} of {{ last }}</h3>
              <span class="bar">
                <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-chevron-left" :disabled="step === 0" @click="step--">Back</UButton>
                <UButton size="sm" color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :disabled="step === last" @click="step++">Next</UButton>
              </span>
            </div>
            <p role="status">{{ step === 0 ? "Where it begins." : `${answer.witness[step]?.action}${step === last ? ": here the rule is broken." : "."}` }}</p>
            <table v-if="changes.length" class="table">
              <caption class="sr-only">What this step changed</caption>
              <thead><tr><th scope="col">Changed</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
              <tbody><tr v-for="c in changes" :key="c.name"><th scope="row"><code>{{ c.name }}</code></th><td>{{ c.before }}</td><td>{{ c.after }}</td></tr></tbody>
            </table>
            <details class="group-block">
              <summary>{{ last > 500 ? `The first 500 of ${last} steps` : `All ${last} steps` }}</summary>
              <ol><li v-for="(s, i) in answer.witness.slice(1, 501)" :key="i" :aria-current="step === i + 1 ? 'step' : undefined">{{ s.action }}</li></ol>
            </details>
          </template>
        </section>
      </template>
    </div>
  </div>
</template>
