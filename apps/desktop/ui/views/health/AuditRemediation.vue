<script setup lang="ts">
/**
 * A specification drafted from the selected findings, to edit here. Continuing opens it in New
 * specification, where the engine's dry run, the native confirmation and the repository's own
 * authorization are the same as for any other. Nothing is published from this panel.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { flowEnd, localFlow } from "../../actorSources.ts";
import ActorHandoff from "../../components/ActorHandoff.vue";
import AppNotice from "../../components/AppNotice.vue";
import CopyForAgent from "../../components/CopyForAgent.vue";
import MarkdownView from "../../components/MarkdownView.vue";
import { useAudits } from "../../auditStore.ts";
import { implementationPrompt, type PromptClient } from "../../evidenceText.ts";
import { emptyDraft, isDirty, loadDraft, saveDraft } from "../../spec.ts";
import { useDispatcher } from "../../store.ts";

const emit = defineEmits<{ close: [] }>();
const audits = useAudits();
// A local step, already done by the person's press: the selected evidence is in a draft that is theirs.
const drafted = computed(() => {
  const n = audits.drafting?.from.length ?? audits.selected.length;
  return localFlow(`draft:${audits.run?.runId ?? ""}:${n}`, flowEnd("inspector", "local-engine", "Audit report"), flowEnd("neutral", "human", "You"), { kind: "evidence", label: `${n} finding${n === 1 ? "" : "s"}` }, `The evidence of ${n} finding${n === 1 ? "" : "s"} is in a draft that is yours to edit. Nothing is published and no agent is started`, { verb: "find", proof: "Your own selection, in this window" });
});
const store = useDispatcher();
/** Kept in the store as it is typed: leaving the screen loses none of it. */
const field = <K extends "ticket" | "title" | "body">(name: K) =>
  computed({
    get: () => audits.drafting?.[name] ?? "",
    set: (v: string) => {
      if (audits.drafting) Object.assign(audits.drafting, { [name]: v, edited: true });
    },
  });
const [ticket, title, body] = [field("ticket"), field("title"), field("body")];
const replacing = ref(false);
const loading = ref(false);

// The newest selection's draft wins, whatever order the answers come in.
let generation = 0;
async function read() {
  const mine = ++generation;
  const { place, open, selected } = audits;
  const from = [...selected];
  if (!open || from.length === 0) return;
  loading.value = true;
  const d = await audits.draft();
  if (mine !== generation) return;
  loading.value = false;
  if (!d || audits.place !== place) return;
  audits.drafting = { run: open, from, ticket: d.suggestedTicket, title: d.title, body: d.body, risk: d.risk, edited: false };
}
onMounted(() => {
  if (!audits.drafting) void read();
});
onBeforeUnmount(() => {
  generation += 1;
});
const differs = computed(() => {
  const d = audits.drafting;
  return Boolean(d && audits.selected.length && (d.run !== audits.open || [...d.from].sort().join() !== [...audits.selected].sort().join()));
});
// Another selection is another draft; the person's own words are never replaced under them.
watch(
  () => audits.selected.join(),
  () => {
    if (!audits.drafting?.edited && audits.selected.length) void read();
  },
);
function proceed() {
  const other = loadDraft();
  if (!replacing.value && other && isDirty(other) && other.body !== body.value) {
    replacing.value = true;
    return;
  }
  saveDraft({ ...emptyDraft("audit"), repositoryKey: audits.key, commit: audits.run?.commit ?? null, repositoryName: audits.name, ticket: ticket.value.trim(), title: title.value.trim().slice(0, 256), body: body.value });
  audits.drafting = null;
  store.go({ name: "new", query: "written" });
}
const complete = computed(() => Boolean(ticket.value.trim() && title.value.trim() && body.value.trim()));
const prompt = (client: PromptClient) =>
  implementationPrompt({ client, repository: audits.name, commit: audits.run?.commit ?? null, ticket: ticket.value.trim(), title: title.value.trim(), body: body.value });
</script>

<template>
  <section class="panel" aria-labelledby="remediation-title">
    <div class="section-head">
      <h2 id="remediation-title" tabindex="-1">Specification draft</h2>
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-x" aria-label="Close" @click="emit('close')" />
    </div>
    <p v-if="loading" class="muted">Drafting from {{ audits.selected.length }} finding{{ audits.selected.length === 1 ? "" : "s" }}…</p>
    <template v-else-if="body">
      <!-- Evidence to a draft, by your own press (#227, R1): nothing is published, and no agent is started. -->
      <ActorHandoff :handoff="drafted" compact />
      <AppNotice v-if="audits.run && !audits.run.current" tone="warn">The findings are about an older commit. Audit again first, or check that they still hold.</AppNotice>
      <AppNotice v-if="differs && audits.drafting?.edited" tone="warn">You edited this draft, and the selection has changed since: it covers {{ audits.drafting.from.length }} finding{{ audits.drafting.from.length === 1 ? "" : "s" }}, not the {{ audits.selected.length }} selected now. <UButton size="xs" color="neutral" variant="outline" @click="read">Draft again, without my changes</UButton></AppNotice>
      <div class="grid">
        <div>
          <label for="remediation-ticket">Ticket</label>
          <UInput id="remediation-ticket" v-model="ticket" class="w-full" maxlength="40" />
          <small class="muted">The same selection always gets this ticket, so publishing it twice finds the first issue.</small>
        </div>
        <div>
          <label for="remediation-name">Title</label>
          <UInput id="remediation-name" v-model="title" class="w-full" maxlength="256" />
          <small class="muted">Risk: {{ audits.drafting?.risk }}</small>
        </div>
      </div>
      <div class="editor">
        <textarea v-model="body" class="editor-text" aria-label="Specification" spellcheck="true" maxlength="60000" />
        <div class="editor-preview"><MarkdownView :source="body" /></div>
      </div>
      <AppNotice v-if="replacing" tone="warn">You have another unpublished specification draft. Continuing replaces it.</AppNotice>
      <div class="bar">
        <UButton icon="i-lucide-arrow-right" :disabled="!complete" @click="proceed">{{ replacing ? "Replace it and continue" : audits.key ? "Continue to review and publish" : "Keep as a draft" }}</UButton>
        <small class="muted">{{ audits.key ? "Publishing a specification does not authorize its implementation." : "Publishing needs the repository's route to GitHub. The draft stays on this computer until then." }}</small>
      </div>
      <CopyForAgent id="draft-prompt" label="Or do it in your own terminal" note="The draft as context for an agent you start yourself. Copying starts nothing and allows nothing." :make="prompt" />
    </template>
  </section>
</template>
