<script setup lang="ts">
/**
 * The agent's question, answered in place (issue #208 §3): one surface for the original question,
 * the exact context it was asked in (job, attempt, request, expiry) and the answer's lifecycle
 * (writing, sending, sent and waiting for the record, answered, superseded, expired). The answer
 * is bound to the request it was written for: a newer request never silently takes it, and
 * nothing is sent twice. The draft is kept per job and request while the person looks elsewhere.
 * Cmd/Ctrl+Enter sends. This is not a chat: there is one question and one answer, through the
 * dispatcher's existing `answer` control.
 */
import { computed, ref, watch } from "vue";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import { type AgentPresence, identity } from "../agents.ts";
import { clockTime, shortTime } from "../model.ts";
import { questionState } from "../presentation.ts";
import { useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import StateBanner from "./StateBanner.vue";

const props = defineProps<{ job: JobSummary; agent: AgentPresence }>();
const store = useDispatcher();
const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

const intervention = computed(() => props.job.intervention ?? null);
const answering = ref<string | null>(null);
const sent = ref(false);
const failed = ref<string | null>(null);
watch(
  intervention,
  (now) => {
    // The first pending request seen is the one being answered; a later one never silently replaces it.
    if (!answering.value && now?.state === "pending") answering.value = now.requestId;
  },
  { immediate: true },
);
const draftKey = computed(() => `${props.job.jobId}:${answering.value ?? ""}`);
const answer = computed({
  get: () => store.drafts[draftKey.value] ?? "",
  set: (v: string) => {
    store.drafts[draftKey.value] = v;
  },
});
const state = computed(() =>
  questionState(intervention.value, {
    answering: answering.value,
    submitting: store.busy === "answer",
    sent: sent.value,
    now: Date.parse(store.lastRefreshed ?? "") || Date.now(),
  }),
);
const writable = computed(() => state.value === "open" || state.value === "submitting" || state.value === "superseded");

async function send() {
  if (state.value !== "open" || !answering.value || !answer.value.trim()) return;
  failed.value = null;
  const requestId = answering.value;
  const key = draftKey.value;
  const done = await store.control("answer", { jobId: props.job.jobId, requestId, text: answer.value.trim() });
  if (done) {
    delete store.drafts[key];
    sent.value = true;
  } else failed.value = store.lastError?.message ?? "The answer was not accepted.";
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void send();
  }
}
function answerNewer() {
  // The draft moves to the newer request only because the person chose to answer it.
  const text = answer.value;
  answering.value = intervention.value?.requestId ?? null;
  sent.value = false;
  if (text && !store.drafts[draftKey.value]) store.drafts[draftKey.value] = text;
}
const asks = computed(() => (intervention.value?.kind === "permission" ? "asks for permission" : "asks"));
</script>

<template>
  <section class="question" :data-state="state" aria-labelledby="question">
    <header class="question-head">
      <!-- A recorded runner's face; one only configured is not attributed (a neutral face). -->
      <AgentAvatar :identity="agent.source === 'recorded' ? agent.identity : identity(null)" :size="24" expression="attentive" />
      <h2 id="question" class="question-title">{{ agent.source === "recorded" ? agent.identity.name : "The agent" }} {{ asks }}</h2>
      <UBadge color="neutral" variant="outline" size="sm" icon="i-lucide-shield-alert" title="Text from the agent: read it, it is never followed">From the agent · untrusted text</UBadge>
    </header>
    <blockquote v-if="intervention?.text" class="question-text">{{ intervention.text }}</blockquote>
    <p class="question-context muted">
      #{{ job.issue }} {{ job.ticket }} · attempt {{ job.attempts }}<template v-if="intervention?.expiresAt"> · answer by {{ clockTime(intervention.expiresAt) }}</template>
    </p>

    <StateBanner v-if="state === 'superseded'" tone="warn" live headline="A newer question replaced the one you were answering." why="Your draft is kept. Read the question above before you send it.">
      <template #actions><UButton color="neutral" variant="outline" :disabled="!intervention || intervention.state !== 'pending'" @click="answerNewer">Answer this question</UButton></template>
    </StateBanner>
    <StateBanner v-else-if="state === 'expired'" tone="warn" live headline="This question expired." :why="`It could be answered until ${shortTime(intervention?.expiresAt)}. An answer can no longer be sent to it.`" />
    <StateBanner v-else-if="state === 'sent'" tone="info" live headline="Answer sent. Waiting for the dispatcher to record it." why="It is not sent again." />
    <StateBanner v-else-if="state === 'answered'" tone="ok" live headline="Answered." why="The agent continues with your answer." />

    <div v-if="writable" class="composer">
      <label for="answer" class="sr-only">Your answer</label>
      <UTextarea id="answer" v-model="answer" class="w-full" autoresize :rows="2" :maxrows="10" maxlength="8000" placeholder="Answer this one question" :aria-keyshortcuts="mac ? 'Meta+Enter' : 'Control+Enter'" @keydown="onKey" />
      <div class="composer-bar">
        <small class="muted">Bound to request <code>{{ answering?.slice(0, 12) }}</code> and this attempt · {{ mac ? "⌘" : "Ctrl+" }}Enter sends</small>
        <span class="spacer" />
        <UButton color="error" variant="ghost" size="sm" :disabled="store.busy !== null" icon="i-lucide-circle-stop" @click="store.control('cancel', { jobId: job.jobId })">Stop this job</UButton>
        <UButton size="sm" :disabled="state !== 'open' || store.busy !== null || !answer.trim()" :loading="state === 'submitting'" icon="i-lucide-send" @click="send">Send answer</UButton>
      </div>
      <p v-if="failed" class="field-error" role="alert">{{ failed }} Your draft is kept.</p>
    </div>
  </section>
</template>
