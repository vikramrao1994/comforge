<script setup lang="ts">
/**
 * One job: who it is, a state banner (what is happening, why, the next step and the one primary
 * action), the agent's question when there is one, what the record says about delivery, the
 * lifecycle rail beside the recorded activity, and the technical details on request. Every word
 * comes from presentation.ts; this file decides placement only.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import ActivityFeed from "../components/ActivityFeed.vue";
import ArtifactsPanel from "../components/ArtifactsPanel.vue";
import QuestionSurface from "../components/QuestionSurface.vue";
import { evidenceOf, KIND_LABELS } from "../evidence.ts";
import { jobActor, shownStatus } from "../actors.ts";
import { type HandoffRecord, handoffOf, validationActor } from "../actorSources.ts";
import { presence } from "../agents.ts";
import ActorScene from "../components/ActorScene.vue";
import ExecutionMap from "../components/ExecutionMap.vue";
import ReconcileDelivery from "./job/ReconcileDelivery.vue";
import StateBanner from "../components/StateBanner.vue";
import StatusTag from "../components/StatusTag.vue";
import { authorizationState, clockTime, controlsFor, shortTime } from "../model.ts";
import { type AttemptRecord, type ExecutionRecord, execution } from "../execution.ts";
import { type DeliveryRecord, deliveryEvidence, jobStatus, launchBudget } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import JobEvidence from "./job/JobEvidence.vue";
import ToolsUsed from "./job/ToolsUsed.vue";
import JobFollowUp from "./job/JobFollowUp.vue";
import JobHandoff from "./job/JobHandoff.vue";
import { supportsAudits } from "../audits.ts";
import { usageWords } from "../profiles.ts";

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
// Opened for its files (a workflow row, a specification): that tab, over the one last used.
onMounted(() => {
  if (store.route.query === "files") store.jobTabs[jobId.value] = "files";
});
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
// From a read that failed, a job that was going on is not said to be going on (#227, R1): the tag,
// the sentence, the lane and the scene say "out of date" together, with when it was last read.
const status = computed(() => (merged.value ? shownStatus(merged.value, jobStatus(merged.value, (record.value as ExecutionRecord | null)?.attempts ?? []), { stale: store.stale, at: clockTime(store.lastRefreshed) }) : null));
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
// Who acts now, what it holds and the handoff that led here (#227), from the same records.
const actor = computed(() =>
  jobActor(merged.value as NonNullable<typeof merged.value>, (record.value as ExecutionRecord | null)?.attempts ?? [], {
    configured: (repositoryKey.value && store.config?.config?.repositories[repositoryKey.value]?.agent) ?? (store.config?.config?.agents?.default as string | undefined) ?? null,
    stale: store.stale,
    repositoryKey: repositoryKey.value,
  }),
);
const validation = computed(() => validationActor({ jobId: jobId.value, state: merged.value?.state ?? "", verifiedHead: record.value?.verifiedHead ?? null, attempt: merged.value?.attempts }, { stale: store.stale }));
const handoff = computed(() => (merged.value ? handoffOf(actor.value, merged.value, record.value as HandoffRecord | null) : null));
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
// Issue #216 (R2): a held job can be continued in the person's own terminal (dispatch 0.9.0+).
const canHandOff = computed(
  () => supportsAudits(store.boot?.engine?.versions) && ["blocked", "failed", "uncertain"].includes(merged.value?.state ?? ""),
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

// The agent's question (QuestionSurface): shown from the first pending request this view saw,
// so its answered or expired state stays in place after the request goes.
const asked = ref(false);
watch(
  () => job.value?.intervention?.state,
  (now) => {
    if (now === "pending") asked.value = true;
  },
  { immediate: true },
);

// ── The inspector (issue #208): one tab at a time, kept per job across visits ─────────────
type Tab = "activity" | "checks" | "evidence" | "files" | "details";
const evidence = computed(() => (merged.value ? evidenceOf(merged.value, record.value as ExecutionRecord | null) : null));
const evidenceSummary = computed(() => {
  const c = evidence.value?.counts;
  if (!c) return "";
  return (Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[]).filter((k) => c[k]).map((k) => `${c[k]} ${KIND_LABELS[k].toLowerCase()}`).join(" · ");
});
const TABS = computed<{ value: Tab; label: string; icon: string; count?: number }[]>(() => [
  { value: "activity", label: "Activity", icon: "i-lucide-activity", count: events.value.length || undefined },
  { value: "checks", label: "Checks", icon: "i-lucide-list-checks" },
  { value: "evidence", label: "Evidence", icon: "i-lucide-shield-check", count: evidence.value?.items.length || undefined },
  { value: "files", label: "Files", icon: "i-lucide-paperclip" },
  { value: "details", label: "Details", icon: "i-lucide-info" },
]);
const tab = computed<Tab>({
  // Opened on what the job is about: its files when asked for, its checks once a pull request's
  // checks or a delivery problem are the point, otherwise its activity.
  get: () =>
    (store.jobTabs[jobId.value] as Tab | undefined) ?? (merged.value?.ci || merged.value?.followUp || merged.value?.followUpOf ? "checks" : "activity"),
  set: (v) => {
    store.jobTabs[jobId.value] = v;
  },
});
async function onTabKey(event: KeyboardEvent) {
  const tabs = TABS.value;
  const at = tabs.findIndex((t) => t.value === tab.value);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  tab.value = tabs[(to + tabs.length) % tabs.length]?.value ?? tab.value;
  await nextTick();
  document.getElementById(`job-tab-${tab.value}`)?.focus();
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
      </div>
      <div class="bar">
        <UButton color="neutral" variant="ghost" icon="i-lucide-github" :aria-label="`Open issue #${merged.issue} on GitHub`" @click="open('issue', merged.issue)">GitHub</UButton>
        <UButton v-if="merged.pullRequest" color="neutral" variant="outline" icon="i-lucide-git-pull-request" @click="open('pull', merged.pullRequest)">Pull request #{{ merged.pullRequest }}</UButton>
        <UButton v-if="controls.includes('cancel')" color="error" variant="outline" :disabled="store.busy !== null" @click="store.control('cancel', { jobId })" icon="i-lucide-circle-stop">Cancel job</UButton>
      </div>
    </div>

    <!-- Who acts now, on what, and what was handed over (#227); the repository and the attempt beside it. -->
    <div class="job-meta">
      <ActorScene :key="jobId" :actor="actor" :handoff="handoff" plain><template #beside><span>{{ merged.repository }}<template v-if="actor.kind !== 'agent' && merged.attempts"> · attempt {{ merged.attempts }}</template></span></template></ActorScene>
    </div>

    <StateBanner
      v-if="uncertain"
      tone="warn"
      live
      headline="The last request for this job was sent, but its answer did not arrive."
      why="Whether it took effect is unknown until the job's record changes. It was not sent again."
      next="Wait for the next refresh; if the record does not change, reconcile the job."
    />
    <section v-if="run" aria-labelledby="execution">
      <div class="section-head">
        <h2 id="execution">Execution</h2>
        <small v-if="store.lastRefreshed" title="When this window last read the dispatcher's record">Read {{ clockTime(store.lastRefreshed) }}</small>
      </div>
      <ExecutionMap :execution="run" :pull-request="merged.pullRequest" @open-pull-request="open('pull', merged.pullRequest)">
        <template #now>
          <div class="exec-now">
          <!-- While the agent's question is open, the question itself is the call to action (#208). -->
          <StateBanner
            v-if="!(asked && merged.intervention?.state === 'pending')"
            :tone="tone"
            :headline="stoppedReason ?? status.headline"
            :why="null"
            :next="merged.preflight?.remediation ? null : status.next"
            :code="merged.reason ? `${merged.reason}${detail ? ` · ${detail}` : ''}` : null"
          >
            <p v-if="merged.preflight?.remediation">{{ merged.preflight.check }}: {{ merged.preflight.reason }} — {{ merged.preflight.remediation }}</p>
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

          <JobHandoff v-if="canHandOff" :job="merged" />

          <QuestionSurface v-if="asked && merged" :job="merged" :agent="agent" />
          </div>
        </template>
      </ExecutionMap>
    </section>
    <!-- Delivery, one line where it matters (#192): a pull request is not a merge. -->
    <p v-if="showDelivery && delivery" class="delivery-line">
      <UIcon name="i-lucide-git-pull-request" aria-hidden="true" />
      <span>{{ delivery.text }}</span>
      <span v-if="delivery.head" class="packet">{{ record?.verifiedHead ? "verified head" : "head" }} <b>{{ delivery.head }}</b></span>
    </p>

    <!-- The inspector (issue #208): what happened, the checks, the evidence, the files, the
         details; one at a time, the tab kept per job. -->
    <section class="inspector" aria-label="Inspector">
      <div class="tabs" role="tablist" aria-label="Inspector" @keydown="onTabKey">
        <UButton
          v-for="t in TABS"
          :id="`job-tab-${t.value}`"
          :key="t.value"
          color="neutral"
          variant="ghost"
          role="tab"
          :icon="t.icon"
          :aria-selected="tab === t.value"
          :aria-controls="`job-panel-${t.value}`"
          :tabindex="tab === t.value ? 0 : -1"
          @click="tab = t.value"
        >
          {{ t.label }}<span v-if="t.count" class="tab-count" aria-hidden="true">{{ t.count }}</span><span v-if="t.count" class="sr-only">, {{ t.count }}</span>
        </UButton>
      </div>
      <Transition name="panel" @leave="leaveAtOnce">
        <div v-if="tab === 'activity'" id="job-panel-activity" key="activity" role="tabpanel" aria-labelledby="job-tab-activity">
          <ActivityFeed :events="events" :agent="attempt?.agent ?? merged.agent" :stale="store.stale" />
        </div>
        <div v-else-if="tab === 'checks'" id="job-panel-checks" key="checks" role="tabpanel" aria-labelledby="job-tab-checks" class="inspector-panel">
          <!-- Each fact on its own: a pull request is not a merge, CI is not validation, a merge is not a cleanup. -->
          <!-- The verifier (#227): validated only where a verified head was recorded. CI is GitHub's, below. -->
          <ActorScene tag compact :held="false" :actor="validation" class="mb-3" />
          <dl class="facts">
            <dt>Validation</dt>
            <dd>{{ record?.verifiedHead ? `verified at ${record.verifiedHead.slice(0, 12)}` : "no verified head recorded" }}</dd>
            <dt>Pull request</dt>
            <dd>{{ delivery?.text ?? "none recorded" }}</dd>
            <dt>Head</dt>
            <dd><code>{{ delivery?.head ?? "none" }}</code><template v-if="record?.delivery?.mode"> · {{ record.delivery.mode }}</template></dd>
            <dt>Cleanup</dt>
            <dd>{{ (typeof merged.cleanup === "string" ? merged.cleanup : merged.cleanup?.state) ?? "nothing observed" }}</dd>
          </dl>
          <JobFollowUp :job="merged" />
          <small class="muted">Merging stays yours, on GitHub; this window never infers a merge from a delivery.</small>
        </div>
        <div v-else-if="tab === 'evidence'" id="job-panel-evidence" key="evidence" role="tabpanel" aria-labelledby="job-tab-evidence" class="inspector-panel">
          <p v-if="evidenceSummary" class="evidence-summary">{{ evidenceSummary }}</p>
          <ul v-if="evidence" class="evidence-list">
            <li v-for="item in evidence.items" :key="item.id" class="evidence-row" :data-kind="item.kind">
              <span class="evidence-title">{{ item.title }}</span>
              <StatusTag :label="item.label" />
              <small class="muted evidence-detail">{{ item.detail }} <span class="evidence-source">{{ item.source }}</span></small>
            </li>
          </ul>
          <details v-if="toolAttempts.length">
            <summary>Tools, call by call</summary>
            <ToolsUsed :attempts="toolAttempts" />
          </details>
          <JobEvidence :job="merged" />
        </div>
        <div v-else-if="tab === 'files'" id="job-panel-files" key="files" role="tabpanel" aria-labelledby="job-tab-files">
          <ArtifactsPanel :job="merged" />
        </div>
        <div v-else id="job-panel-details" key="details" role="tabpanel" aria-labelledby="job-tab-details" class="inspector-panel">
          <dl class="facts">
            <dt>Job</dt>
            <dd><code>{{ jobId }}</code></dd>
            <dt>Authorization</dt>
            <dd>{{ authorizationState(merged).text }}</dd>
            <dt>Launches</dt>
            <dd>{{ budget?.text ?? "none authorized" }}</dd>
            <dt>Agent</dt>
            <dd>{{ attempt?.agent ?? merged.agent ?? "not started" }} {{ attempt?.agentVersion ?? "" }}</dd>
            <template v-if="merged.usage || merged.profile">
              <dt>Model</dt>
              <dd>{{ merged.usage?.requestedModel ?? merged.profile?.modelId ?? "client default" }}<template v-if="merged.usage?.models.length"> · the client used {{ merged.usage.models.join(", ") }}</template></dd>
              <dt>Tokens used</dt>
              <dd>{{ usageWords(merged.usage) }}</dd>
            </template>
            <dt>Last attempt</dt>
            <dd>{{ attempt ? `${attempt.phase}, started ${shortTime(attempt.startedAt)}` : "none" }}</dd>
          </dl>
          <template v-if="attempt?.outputTail">
            <p class="label">End of the agent's output (redacted by the engine; untrusted text)</p>
            <pre class="code-surface">{{ attempt.outputTail }}</pre>
          </template>
        </div>
      </Transition>
    </section>
  </template>
</template>
