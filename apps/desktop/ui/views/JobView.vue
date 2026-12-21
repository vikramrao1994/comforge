<script setup lang="ts">
/**
 * One job: who it is, a state banner (what is happening, why, the next step and the one primary
 * action), the agent's question when there is one, what the record says about delivery, the
 * lifecycle rail beside the recorded activity, and the technical details on request. Every word
 * comes from presentation.ts; this file decides placement only.
 */
import IconAction from "../components/IconAction.vue";
import { computed, onMounted, ref, watch } from "vue";
import EventTimeline from "../components/EventTimeline.vue";
import { presence } from "../agents.ts";
import AgentIdentity from "../components/AgentIdentity.vue";
import ExecutionMap from "../components/ExecutionMap.vue";
import ReconcileDelivery from "./job/ReconcileDelivery.vue";
import StateBanner from "../components/StateBanner.vue";
import StatusTag from "../components/StatusTag.vue";
import { authorizationState, clockTime, controlsFor, shortTime } from "../model.ts";
import { type AttemptRecord, type ExecutionRecord, execution } from "../execution.ts";
import { type DeliveryRecord, deliveryEvidence, jobStatus, launchBudget, questionState } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import JobEvidence from "./job/JobEvidence.vue";
import ToolsUsed from "./job/ToolsUsed.vue";
import JobFollowUp from "./job/JobFollowUp.vue";

const store = useDispatcher();
const bridge = useBridge();
const jobId = computed(() => store.route.jobId ?? "");
const job = computed(() => store.job(jobId.value));
const record = ref<(Record<string, any> & DeliveryRecord) | null>(null);

// A read whose answer arrives after a newer one was asked for is dropped: the newest read wins.
let generation = 0;
async function load() {
  const mine = ++generation;
  try {
    const read = (await bridge.read<{ job: Record<string, any> }>("inspect", { jobId: jobId.value })).job;
    if (mine === generation) record.value = read;
  } catch (error) {
    if (mine === generation) store.fail(error);
  }
}
onMounted(load);
// The record is read again whenever the queue shows this job changed.
watch(() => job.value?.updatedAt, load);
// The issue's title, from GitHub through the person's own CLI: display only, untrusted text.
const title = ref<string | null>(null);
watch(
  () => (job.value ? `${job.value.repository}#${job.value.issue}` : ""),
  async (id) => {
    title.value = null;
    if (!id || !job.value?.issue) return;
    const asked = id;
    const read = (await bridge.issueTitle(job.value.repository, job.value.issue).catch(() => ({ title: null }))).title;
    if (asked === (job.value ? `${job.value.repository}#${job.value.issue}` : "")) title.value = read;
  },
  { immediate: true },
);

const merged = computed(() => (job.value ? { ...job.value, cancelRequested: record.value?.cancelRequested === true } : null));
const status = computed(() => (merged.value ? jobStatus(merged.value) : null));
const controls = computed(() => (merged.value ? controlsFor(merged.value) : []));
const events = computed(() => store.events.filter((e) => e.jobId === jobId.value));
// The execution map: what the record shows, stage by stage (execution.ts).
// The repository's configuration key, and its configured runner (shown only until one is recorded).
const repositoryKey = computed(
  () => Object.entries(store.config?.config?.repositories ?? {}).find(([, r]) => r.repository === merged.value?.repository)?.[0] ?? null,
);
const agent = computed(() =>
  presence(merged.value as NonNullable<typeof merged.value>, (record.value as ExecutionRecord | null)?.attempts ?? [], {
    configured: (repositoryKey.value && store.config?.config?.repositories[repositoryKey.value]?.agent) ?? (store.config?.config?.agents?.default as string | undefined) ?? null,
    stale: store.stale,
  }),
);
// A refusal before launch about what the repository permits: its permissions are one click away.
// A stopped job leads with the recorded reason itself, not a general "stopped" sentence.
const stoppedReason = computed(() => (["blocked", "failed", "uncertain"].includes(merged.value?.state ?? "") ? (status.value?.reason?.summary ?? null) : null));
const permissionsKey = computed(() => (merged.value?.state === "blocked" && /^preflight/.test(merged.value.reason ?? "") ? repositoryKey.value : null));
// One glyph per kind of primary action (#201, R12): the icon and the verb say what it does.
const ACTION_ICONS: Record<string, string> = {
  "review-approval": "i-lucide-shield-check",
  retry: "i-lucide-rotate-ccw",
  reconcile: "i-lucide-list-restart",
  "open-pull-request": "i-lucide-git-pull-request",
  answer: "i-lucide-message-circle-question",
};
const run = computed(() =>
  merged.value
    ? execution(merged.value, events.value, record.value as ExecutionRecord | null, {
        listening: ["listening", "external", "draining"].includes(String(store.runtime?.state)),
        stale: store.stale,
      })
    : null,
);
const attempt = computed(() => record.value?.attempts?.at(-1) ?? null);
// Issue #206 R4: attempts that carry the proxy's observed tool use (dispatch 0.8.0+).
const toolAttempts = computed(() => ((record.value as ExecutionRecord | null)?.attempts ?? []).filter((a: AttemptRecord & { tools?: unknown }) => a.tools));
const uncertain = computed(() => store.uncertain[jobId.value]);
const budget = computed(() => (merged.value ? launchBudget(merged.value) : null));
const delivery = computed(() => (merged.value ? deliveryEvidence(merged.value, record.value) : null));
const showDelivery = computed(
  () => merged.value && (delivery.value?.state !== "not-yet" || ["verifying", "delivering", "completed"].includes(merged.value.state)),
);
const detail = computed(() => {
  const d = record.value?.reasonDetail;
  return d === undefined || d === null ? null : typeof d === "string" ? d : JSON.stringify(d);
});
const tone = computed(() => {
  const t = status.value?.label.tone ?? "neutral";
  return uncertain.value ? "warn" : t;
});

// ── The agent's question: the answer is bound to the request it was written for ───────────
const answer = ref("");
const answering = ref<string | null>(null);
const sent = ref(false);
const intervention = computed(() => job.value?.intervention ?? null);
watch(
  intervention,
  (now) => {
    // The first pending request seen is the one being answered; a later one never silently replaces it.
    if (!answering.value && now?.state === "pending") answering.value = now.requestId;
  },
  { immediate: true },
);
const question = computed(() =>
  questionState(intervention.value, {
    answering: answering.value,
    submitting: store.busy === "answer",
    sent: sent.value,
    // "Now" is the last refresh, not a timer of this view: nothing ticks to find an expiry.
    now: Date.parse(store.lastRefreshed ?? "") || Date.now(),
  }),
);
async function send() {
  if (question.value !== "open" || !answering.value || !answer.value.trim()) return;
  const done = await store.control("answer", { jobId: jobId.value, requestId: answering.value, text: answer.value.trim() });
  if (done) {
    answer.value = "";
    sent.value = true;
  }
}
function answerNewer() {
  answering.value = intervention.value?.requestId ?? null;
  sent.value = false;
}

const open = (kind: "issue" | "pull", n: number | null | undefined) => {
  if (job.value && n) void bridge.openLink(kind, job.value.repository, n).catch(store.fail);
};
function primary() {
  const a = status.value?.action;
  if (!a) return;
  if (a.kind === "review-approval") store.go({ name: "approval", jobId: jobId.value });
  else if (a.kind === "retry") void store.control("retry", { jobId: jobId.value });
  else if (a.kind === "reconcile") void store.control("recover", { jobId: jobId.value });
  else if (a.kind === "open-pull-request") open("pull", a.number);
}
</script>

<template>
  <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-arrow-left" class="back" @click="store.go({ name: store.back })">{{ store.back === "inbox" ? "Overview" : "Executions" }}</UButton>
  <template v-if="!merged || !status">
    <h1 tabindex="-1">Job</h1>
    <p class="muted">This job is not in the queue any more, or the queue has not been read yet.</p>
  </template>
  <template v-else>
    <div class="page-head">
      <div>
        <StatusTag :label="status.label" />
        <h1 tabindex="-1" class="mt-1">#{{ merged.issue }} {{ merged.ticket }}</h1>
        <p v-if="title" class="lead">{{ title }} <UBadge color="neutral" variant="outline" size="sm" title="Text from GitHub: shown, never followed">From GitHub · untrusted</UBadge></p>
        <!-- One line (#201, R11): the agent as recorded now, the repository, the attempt. -->
        <div class="job-meta">
          <AgentIdentity :presence="agent" :size="32" :show-state="false" />
          <span class="muted">{{ merged.repository }} · attempt {{ merged.attempts }}</span>
        </div>
      </div>
      <div class="bar">
        <UButton color="neutral" variant="ghost" icon="i-lucide-github" :aria-label="`Open issue #${merged.issue} on GitHub`" @click="open('issue', merged.issue)">GitHub</UButton>
        <UButton v-if="merged.pullRequest" color="neutral" variant="outline" icon="i-lucide-git-pull-request" @click="open('pull', merged.pullRequest)">Pull request #{{ merged.pullRequest }}</UButton>
        <UButton v-if="controls.includes('cancel')" color="error" variant="outline" :disabled="store.busy !== null" @click="store.control('cancel', { jobId })" icon="i-lucide-circle-stop">Cancel job</UButton>
      </div>
    </div>

    <StateBanner
      v-if="uncertain"
      tone="warn"
      live
      headline="The last request for this job was sent, but its answer did not arrive."
      why="Whether it took effect is unknown until the job's record changes. It was not sent again."
      next="Wait for the next refresh; if the record does not change, reconcile the job."
    />
    <StateBanner
      :tone="tone"
      :headline="stoppedReason ?? status.headline"
      :why="null"
      :next="merged.preflight?.length ? null : status.next"
      :code="merged.reason ? `${merged.reason}${detail ? ` · ${detail}` : ''}` : null"
    >
      <ul v-if="merged.preflight?.length">
        <li v-for="(finding, i) in merged.preflight" :key="i">{{ finding.check }}: {{ finding.reason }}<template v-if="finding.remediation"> — {{ finding.remediation }}</template></li>
      </ul>
      <!-- The action's consequences stay at the action (#201, R11), in one line each. -->
      <p v-if="budget && (status.action?.kind === 'retry' || status.action?.kind === 'review-approval')" class="muted">
        Launches: {{ budget.text }}.<template v-if="record?.resumeAt === 'verify'"> Resumes at verification: no launch.</template><template v-else-if="budget.exhausted && status.action?.kind === 'retry'"> A retry needing a launch is refused.</template>
      </p>
      <p v-if="status.action?.kind === 'retry'" class="muted">Retry confirms in a system dialog: where it resumes, whether it uses a launch.</p>
      <p v-if="status.action?.kind === 'reconcile'" class="muted">Reads back what happened first; nothing is rerun.</p>
      <template v-if="(status.action && status.action.kind !== 'answer') || permissionsKey" #actions>
        <UButton v-if="permissionsKey" color="neutral" variant="outline" @click="store.go({ name: 'repository', repositoryKey: permissionsKey, query: 'permissions' })" icon="i-lucide-shield-check">Review permissions</UButton>
        <UButton v-if="status.action && status.action.kind !== 'answer'" :disabled="store.busy !== null" :icon="ACTION_ICONS[status.action.kind]" @click="primary">{{ status.action.label }}</UButton>
      </template>
    </StateBanner>

    <ReconcileDelivery v-if="['blocked', 'failed', 'uncertain'].includes(merged.state)" :job-id="jobId" :verified-head="record?.verifiedHead ?? null" />

    <section v-if="question !== 'none'" class="panel" aria-labelledby="question">
      <h2 id="question">{{ intervention?.kind === "permission" ? "The agent asks for permission" : "The agent's question" }}</h2>
      <p v-if="intervention?.text"><UBadge color="neutral" variant="outline" icon="i-lucide-shield-alert">From the agent · untrusted text</UBadge><br />{{ intervention.text }}</p>
      <StateBanner v-if="question === 'superseded'" tone="warn" live headline="A newer question replaced the one you were answering." why="Your draft is kept. Read the question above before you send it." >
        <template #actions><UButton color="neutral" variant="outline" :disabled="!intervention || intervention.state !== 'pending'" @click="answerNewer">Answer this question</UButton></template>
      </StateBanner>
      <StateBanner v-else-if="question === 'expired'" tone="warn" live headline="This question expired." :why="`It could be answered until ${shortTime(intervention?.expiresAt)}. An answer can no longer be sent to it.`" />
      <StateBanner v-else-if="question === 'sent'" tone="info" live headline="Answer sent. Waiting for the dispatcher to record it." why="It is not sent again." />
      <StateBanner v-else-if="question === 'answered'" tone="ok" live headline="Answered." why="The agent continues with your answer." />
      <template v-if="question === 'open' || question === 'submitting' || question === 'superseded'">
        <label for="answer">Your answer</label>
        <UTextarea id="answer" v-model="answer" class="w-full" :rows="3" maxlength="8000" placeholder="Answer this one question…" />
        <div class="bar">
          <UButton :disabled="question !== 'open' || store.busy !== null || !answer.trim()" :loading="question === 'submitting'" @click="send" icon="i-lucide-send">Send answer</UButton>
          <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="store.control('cancel', { jobId })" icon="i-lucide-circle-stop">Stop this job</UButton>
        </div>
        <small>The answer is bound to this request (<code>{{ answering }}</code>) and this attempt.<template v-if="intervention?.expiresAt"> The request expires {{ shortTime(intervention.expiresAt) }}.</template></small>
      </template>
    </section>

    <section v-if="run" aria-labelledby="execution">
      <div class="section-head">
        <h2 id="execution">Execution</h2>
        <small v-if="store.lastRefreshed" title="When this window last read the dispatcher's record">Read {{ clockTime(store.lastRefreshed) }}</small>
      </div>
      <ExecutionMap :execution="run" :pull-request="merged.pullRequest" @open-pull-request="open('pull', merged.pullRequest)" />
    </section>
    <JobFollowUp v-if="merged" :job="merged" />
    <section v-if="showDelivery && delivery" aria-labelledby="delivery">
      <h2 id="delivery">Delivery</h2>
      <p>{{ delivery.text }}</p>
      <div class="bar">
        <span v-if="delivery.pullRequest" class="packet">pull request <b>#{{ delivery.pullRequest }}</b></span>
        <span v-if="delivery.head" class="packet">{{ record?.verifiedHead ? "verified head" : "head" }} <b>{{ delivery.head }}</b></span>
        <span v-if="record?.delivery?.mode" class="packet">mode <b>{{ record.delivery.mode }}</b></span>
      </div>
      <small>A pull request is not a merge, and a merge is not a cleanup. Merging stays yours, on GitHub.</small>
    </section>

    <details v-if="merged && (merged.issue || merged.pullRequest)" class="job-disclosure">
      <summary>GitHub evidence and advisory reviews</summary>
      <JobEvidence v-if="merged && (merged.issue || merged.pullRequest)" :job="merged" />
    </details>
    <details v-if="toolAttempts.length">
      <summary>Tools used</summary>
      <ToolsUsed :attempts="toolAttempts" />
    </details>
    <details>
      <summary>Technical details and event timeline</summary>
      <dl class="facts">
        <dt>Job</dt>
        <dd><code>{{ jobId }}</code></dd>
        <dt>Authorization</dt>
        <dd>{{ authorizationState(merged).text }}</dd>
        <dt>Launches</dt>
        <dd>{{ budget?.text ?? "none authorized" }}</dd>
        <dt>Agent</dt>
        <dd>{{ attempt?.agent ?? merged.agent ?? "not started" }} {{ attempt?.agentVersion ?? "" }}</dd>
        <dt>Last attempt</dt>
        <dd>{{ attempt ? `${attempt.phase}, started ${shortTime(attempt.startedAt)}` : "none" }}</dd>
        <dt>Head</dt>
        <dd><code>{{ record?.head ?? "none" }}</code></dd>
        <dt>Cleanup</dt>
        <dd>{{ (typeof merged.cleanup === "string" ? merged.cleanup : merged.cleanup?.state) ?? "nothing observed" }}</dd>
      </dl>
      <template v-if="attempt?.outputTail">
        <p class="label">End of the agent's output (redacted by the engine; untrusted text)</p>
        <pre class="code-surface">{{ attempt.outputTail }}</pre>
      </template>
      <section aria-labelledby="activity">
        <h3 id="activity">Recorded events</h3>
        <p v-if="events.length === 0" class="muted">No events read for this job yet.</p>
        <EventTimeline v-else :events="events" />
      </section>

    </details>
  </template>
</template>
