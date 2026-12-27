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
import type { AgentPresence } from "../agents.ts";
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
/** The answer went out and no reply came back: it may have arrived, so it is not offered as unsent. */
const unknown = ref(false);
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
    now: Math.max(Date.parse(store.lastRefreshed ?? "") || 0, store.clock) || Date.now(),
  }),
);
const writable = computed(() => state.value === "open" || state.value === "submitting" || state.value === "superseded");

async function send() {
  if (state.value !== "open" || !answering.value || !answer.value.trim()) return;
  failed.value = null;
  unknown.value = false;
  const requestId = answering.value;
  const key = draftKey.value;
  const done = await store.control("answer", { jobId: props.job.jobId, requestId, text: answer.value.trim() });
  if (done) {
    delete store.drafts[key];
    sent.value = true;
    return;
  }
  const code = store.lastError?.code;
  unknown.value = code === "engine-timeout" || code === "engine-lost" || store.uncertain[props.job.jobId] !== undefined;
  if (!unknown.value) failed.value = store.lastError?.message ?? "The answer was not accepted.";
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
  unknown.value = false;
  if (text && !store.drafts[draftKey.value]) store.drafts[draftKey.value] = text;
}
const asks = computed(() => (intervention.value?.kind === "permission" ? "asks for permission" : "asks"));
</script>

<template>
  <section class="question" :data-state="state" aria-labelledby="question">
    <header class="question-head">
      <!-- A recorded runner's face; one only configured is not attributed (a neutral face). -->
      <!-- A face is a runner that was recorded (#227, R1): an agent nobody named is the same dashed tile as on the line above. -->
      <AgentAvatar v-if="agent.source === 'recorded'" :identity="agent.identity" :size="24" expression="attentive" />
      <span v-else class="actor-avatar" data-kind="agent" data-unnamed="true" data-size="24" aria-hidden="true"><span class="actor-tile"><UIcon name="i-lucide-bot" aria-hidden="true" /></span></span>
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
    <StateBanner v-else-if="state === 'answered'" tone="ok" live headline="Answered." why="It is recorded, and goes with the next launch of the agent." />

    <StateBanner v-if="unknown && writable" tone="warn" live headline="Whether your answer arrived is not known." why="It was sent once and no reply came back. If the agent goes on, it arrived. The dispatcher takes one answer for this request.">
      <template #actions><UButton color="neutral" variant="outline" icon="i-lucide-rotate-ccw" :disabled="store.busy !== null" @click="unknown = false">Edit and send again</UButton></template>
    </StateBanner>
    <!-- One surface: the field and what can be done with it share a frame and one focus ring. -->
    <div v-else-if="writable" class="composer" :data-invalid="failed ? true : undefined">
      <label for="answer" class="sr-only">Your answer</label>
      <UTextarea id="answer" v-model="answer" variant="none" class="w-full" autoresize :rows="2" :maxrows="10" maxlength="8000" placeholder="Answer this one question" :readonly="state === 'submitting'" aria-describedby="answer-about" :aria-keyshortcuts="mac ? 'Meta+Enter' : 'Control+Enter'" @keydown="onKey" />
      <p v-if="failed" class="field-error composer-error" role="alert"><UIcon name="i-lucide-circle-x" aria-hidden="true" /> {{ failed }} Your draft is kept.</p>
      <div class="composer-bar">
        <small id="answer-about" class="muted">For request <code>{{ answering?.slice(0, 12) }}</code> only · {{ mac ? "⌘" : "Ctrl+" }}Enter sends</small>
        <span class="spacer" />
        <UButton size="sm" :disabled="state !== 'open' || store.busy !== null || !answer.trim()" :loading="state === 'submitting'" icon="i-lucide-send" @click="send">{{ state === "submitting" ? "Sending" : failed ? "Try again" : "Send answer" }}</UButton>
      </div>
    </div>
  </section>
</template>
