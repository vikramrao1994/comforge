<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, ref, watch } from "vue";
import StatusTag from "../components/StatusTag.vue";
import { authorizationState, controlsFor, eventText, jobLabel, lifecycle, shortTime } from "../model.ts";
import { explain } from "../reasons.ts";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
const jobId = computed(() => store.route.jobId ?? "");
const job = computed(() => store.job(jobId.value));
const record = ref<Record<string, any> | null>(null);
const answer = ref("");

async function load() {
  try {
    record.value = (await bridge.read<{ job: Record<string, any> }>("inspect", { jobId: jobId.value })).job;
  } catch (error) {
    store.fail(error);
  }
}
onMounted(load);
// The issue's title, from GitHub through the person's own CLI: display only, untrusted text.
const title = ref<string | null>(null);
watch(
  () => (job.value ? `${job.value.repository}#${job.value.issue}` : ""),
  async (id) => {
    title.value = null;
    if (!id || !job.value?.issue) return;
    title.value = (await bridge.issueTitle(job.value.repository, job.value.issue).catch(() => ({ title: null }))).title;
  },
  { immediate: true },
);
// The record is read again whenever the queue shows this job changed.
watch(() => job.value?.updatedAt, load);

const merged = computed(() => (job.value ? { ...job.value, cancelRequested: record.value?.cancelRequested === true } : null));
const controls = computed(() => (merged.value ? controlsFor(merged.value) : []));
const events = computed(() => store.events.filter((e) => e.jobId === jobId.value));
const attempt = computed(() => record.value?.attempts?.at(-1) ?? null);
const question = computed(() => (job.value?.intervention?.state === "pending" ? job.value.intervention : null));
const uncertain = computed(() => store.uncertain[jobId.value]);
const why = computed(() => explain(merged.value?.reason));
const detail = computed(() => {
  const d = record.value?.reasonDetail;
  return d === undefined || d === null ? null : typeof d === "string" ? d : JSON.stringify(d);
});

async function send() {
  if (!question.value || !answer.value.trim()) return;
  const done = await store.control("answer", { jobId: jobId.value, requestId: question.value.requestId, text: answer.value.trim() });
  if (done) answer.value = "";
}
const open = (kind: "issue" | "pull", n: number | null | undefined) => {
  if (job.value && n) void bridge.openLink(kind, job.value.repository, n).catch(store.fail);
};
</script>

<template>
  <UButton variant="link" class="px-0" @click="store.go({ name: 'jobs' })">← Jobs</UButton>
  <p v-if="!merged" class="muted">This job is not in the queue any more, or the queue has not been read yet.</p>
  <section v-else>
    <div class="row">
      <div>
        <StatusTag :label="jobLabel(merged)" />
        <h1 tabindex="-1">#{{ merged.issue }} {{ merged.ticket }}</h1>
        <p v-if="title" class="title-line">{{ title }} <UBadge color="neutral" variant="outline" size="sm">From GitHub · untrusted text</UBadge></p>
        <p>{{ merged.repository }} · Attempt {{ merged.attempts }} · {{ merged.authorized ? "Authorized" : "Not authorized" }}</p>
      </div>
      <div class="bar">
        <UButton color="neutral" variant="outline" @click="open('issue', merged.issue)">Open issue</UButton>
        <UButton color="neutral" variant="outline" v-if="merged.pullRequest" @click="open('pull', merged.pullRequest)">Open pull request #{{ merged.pullRequest }}</UButton>
        <UButton color="error" variant="outline" v-if="controls.includes('cancel')" :disabled="store.busy !== null" @click="store.control('cancel', { jobId })">Cancel job…</UButton>
      </div>
    </div>

    <AppNotice v-if="uncertain" tone="warn">
      The last request for this job was sent, but its answer did not arrive. Whether it took effect is unknown until the job's record changes. It was not sent again.
    </AppNotice>
    <AppNotice v-if="merged.cancelRequested" tone="warn">Cancellation was requested. The job is cancelled only when the dispatcher confirms it.</AppNotice>

    <div v-if="question" class="panel">
      <h2>{{ question.kind === "permission" ? "The agent asks for permission" : "The agent needs your input" }}</h2>
      <p v-if="question.text"><UBadge color="neutral" variant="outline" icon="i-lucide-shield-alert">From the agent · untrusted text</UBadge><br />{{ question.text }}</p>
      <label for="answer">Your answer</label>
      <UTextarea class="w-full" id="answer" v-model="answer" rows="3" maxlength="8000" placeholder="Answer this one question…" />
      <div class="bar">
        <UButton :disabled="store.busy !== null || !answer.trim()" @click="send">Send answer…</UButton>
        <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="store.control('cancel', { jobId })">Stop this job…</UButton>
      </div>
      <small>The answer is bound to this open request and this attempt. Request expires {{ shortTime(question.expiresAt) }}.</small>
    </div>

    <div v-if="['blocked', 'failed', 'uncertain'].includes(merged.state)" class="panel">
      <h2>{{ merged.state === "uncertain" ? "The outcome of the last step is unknown" : "Why it stopped" }}</h2>
      <p v-if="why">{{ why.summary }}</p>
      <p v-if="why?.next"><strong>Next:</strong> {{ why.next }}</p>
      <ul v-if="merged.preflight?.length">
        <li v-for="(finding, i) in merged.preflight" :key="i">{{ finding.check }}: {{ finding.reason }}<template v-if="finding.remediation"> — {{ finding.remediation }}</template></li>
      </ul>
      <div class="bar">
        <UButton v-if="controls.includes('retry')" :disabled="store.busy !== null" @click="store.control('retry', { jobId })">Retry…</UButton>
        <UButton v-if="controls.includes('recover')" :disabled="store.busy !== null" @click="store.control('recover', { jobId })">Reconcile…</UButton>
      </div>
      <details v-if="merged.reason">
        <summary>Details</summary>
        <p><code>{{ merged.reason }}</code><template v-if="detail"> · {{ detail }}</template></p>
      </details>
      <small v-if="merged.state === 'uncertain'">Nothing is rerun. The engine reads back what actually happened first.</small>
      <small v-else>Before a retry you are shown where the job resumes and whether it uses a launch; the engine checks the authorization and the attempt limit.</small>
    </div>

    <div v-if="controls.includes('authorize')" class="panel row">
      <div>
        <h2>Authorization</h2>
        <small>{{ authorizationState(merged).text }}</small>
      </div>
      <UButton @click="store.go({ name: 'approval', jobId })">Review approval</UButton>
    </div>

    <section aria-labelledby="lifecycle">
      <h2 id="lifecycle">Lifecycle</h2>
      <ul class="steps">
        <li v-for="step in lifecycle(merged)" :key="step.name">
          <span aria-hidden="true">{{ step.reached ? "✓" : "○" }}</span>
          {{ step.name }} <small>{{ step.reached ? "· recorded" : "· not recorded" }}<template v-if="step.note"> · {{ step.note }}</template></small>
        </li>
      </ul>
      <small>Each step is shown as recorded only when the dispatcher's own record shows it. A pull request is not a merge, and a merge is not a cleanup.</small>
    </section>

    <section aria-labelledby="activity">
      <h2 id="activity">Activity</h2>
      <p v-if="events.length === 0" class="muted">No events read for this job yet.</p>
      <ol class="timeline">
        <li v-for="event in events" :key="event.eventId"><strong>{{ shortTime(event.at) }}</strong> · {{ eventText(event) }}</li>
      </ol>
    </section>

    <details>
      <summary>Execution details and sanitized output</summary>
      <dl class="facts">
        <dt>Job</dt>
        <dd><code>{{ jobId }}</code></dd>
        <dt>Authorization</dt>
        <dd>{{ authorizationState(merged).text }}</dd>
        <dt>Launches</dt>
        <dd>{{ merged.launches ? `${merged.launches.used} used of ${merged.launches.authorized}` : "none authorized" }}</dd>
        <dt>Agent</dt>
        <dd>{{ attempt?.agent ?? merged.agent ?? "not started" }} {{ attempt?.agentVersion ?? "" }}</dd>
        <dt>Last attempt</dt>
        <dd>{{ attempt ? `${attempt.phase}, started ${shortTime(attempt.startedAt)}` : "none" }}</dd>
        <dt>Head</dt>
        <dd><code>{{ record?.head ?? "none" }}</code></dd>
      </dl>
      <template v-if="attempt?.outputTail">
        <p class="label">End of the agent's output (redacted by the engine; untrusted text)</p>
        <pre>{{ attempt.outputTail }}</pre>
      </template>
    </details>
    <details>
      <summary>Pull request and cleanup</summary>
      <p v-if="!merged.pullRequest">No pull request is recorded for this job.</p>
      <p v-else>Pull request #{{ merged.pullRequest }} · delivery {{ record?.delivery?.mode ?? "?" }} · result {{ record?.delivery?.result ?? "not recorded" }}</p>
      <p>Cleanup: {{ (typeof merged.cleanup === "string" ? merged.cleanup : merged.cleanup?.state) ?? "nothing observed" }}</p>
    </details>
  </section>
</template>
