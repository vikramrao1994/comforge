<script setup lang="ts">
/**
 * A specification drafted from the selected findings, to edit here. Continuing opens it in New
 * specification, where the engine's dry run, the native confirmation and the repository's own
 * authorization are the same as for any other. Nothing is published from this panel.
 */
import { computed, onMounted, ref, watch } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import CopyForAgent from "../../components/CopyForAgent.vue";
import MarkdownView from "../../components/MarkdownView.vue";
import { useAudits } from "../../auditStore.ts";
import { implementationPrompt, type PromptClient } from "../../evidenceText.ts";
import { emptyDraft, isDirty, loadDraft, saveDraft } from "../../spec.ts";
import { useDispatcher } from "../../store.ts";

const emit = defineEmits<{ close: [] }>();
const audits = useAudits();
const store = useDispatcher();
const ticket = ref("");
const title = ref("");
const body = ref("");
const risk = ref("");
const edited = ref(false);
const replacing = ref(false);
const loading = ref(false);

async function read() {
  loading.value = true;
  const d = await audits.draft();
  loading.value = false;
  if (!d) return;
  ticket.value = d.suggestedTicket;
  title.value = d.title;
  body.value = d.body;
  risk.value = d.risk;
  edited.value = false;
}
onMounted(read);
// Another selection is another draft; the person's own words are never replaced under them.
watch(
  () => audits.selected.join(),
  () => {
    if (!edited.value && audits.selected.length) void read();
  },
);
function proceed() {
  const other = loadDraft();
  if (!replacing.value && other && isDirty(other) && other.body !== body.value) {
    replacing.value = true;
    return;
  }
  saveDraft({ ...emptyDraft("audit"), repositoryKey: audits.key, commit: audits.run?.commit ?? null, repositoryName: audits.name, ticket: ticket.value.trim(), title: title.value.trim().slice(0, 256), body: body.value });
  store.go({ name: "new" });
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
      <AppNotice v-if="audits.run && !audits.run.current" tone="warn">The findings are about an older commit. Audit again first, or check that they still hold.</AppNotice>
      <div class="grid">
        <div>
          <label for="remediation-ticket">Ticket</label>
          <UInput id="remediation-ticket" v-model="ticket" class="w-full" maxlength="40" @update:model-value="edited = true" />
          <small class="muted">The same selection always gets this ticket, so publishing it twice finds the first issue.</small>
        </div>
        <div>
          <label for="remediation-name">Title</label>
          <UInput id="remediation-name" v-model="title" class="w-full" maxlength="256" @update:model-value="edited = true" />
          <small class="muted">Risk: {{ risk }}</small>
        </div>
      </div>
      <div class="editor">
        <textarea v-model="body" class="editor-text" aria-label="Specification" spellcheck="true" maxlength="60000" @input="edited = true" />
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
