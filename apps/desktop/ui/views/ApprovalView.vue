<script setup lang="ts">
/**
 * The contextual review of one authorization: what it allows (repository, issue, agent, commands,
 * secrets), its limits (launches, expiry, delivery) and the exact binding (the specification
 * digest, or the reviewed head of a revision), all on the screen at the moment of decision. The
 * native confirmation that follows is the authority; this screen never says "approved" before the
 * dispatcher's record does. If the job changes while the review is open, the review is stale and
 * cannot be confirmed until it is read again.
 */
import { computed, onMounted, ref, watch } from "vue";
import { jobActor } from "../actors.ts";
import { handoffOf } from "../actorSources.ts";
import ActorHandoff from "../components/ActorHandoff.vue";
import AppNotice from "../components/AppNotice.vue";
import StateBanner from "../components/StateBanner.vue";
import LaunchProfile from "../components/LaunchProfile.vue";
import StatusTag from "../components/StatusTag.vue";
import { supportsAudits } from "../audits.ts";
import { type Choice, NO_CHOICE, profileParams } from "../profiles.ts";
import { byIdentity } from "../identity.ts";
import { jobLabel } from "../model.ts";
import { atLeast, NEEDS } from "../permissions.ts";
import { reviewState } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
const jobId = computed(() => store.route.jobId ?? "");
const job = computed(() => store.job(jobId.value));
const actor = computed(() => (job.value ? jobActor(job.value, [], { stale: store.stale }) : null));
// The request is with you (#227, R1): the dispatcher on one side, you on the other, the request between.
const flow = computed(() => (job.value && actor.value ? handoffOf(actor.value, job.value) : null));
/** The record this screen shows (read when it opened, or when the person reviews again). */
const record = ref<Record<string, any> | null>(null);
/** The newest record read (on every change of the job), to compare with what is shown. */
const latest = ref<Record<string, any> | null>(null);
const launches = ref(1);
const hours = ref(1);
const delivery = ref<"draft" | "none" | "ready">("draft");
const policy = ref<Record<string, any> | null>(null);
const LAUNCHES = [1, 2, 3].map((n) => ({ label: n === 1 ? "1 launch" : `${n} launches`, value: n }));
const HOURS = [1, 8, 24].map((n) => ({ label: n === 1 ? "1 hour" : `${n} hours`, value: n }));
const DELIVERY = [
  { label: "Draft pull request only", value: "draft" },
  { label: "None: stop with verified work", value: "none" },
  { label: "Pull request ready for review", value: "ready" },
];

// dispatch 0.7.0 + CLI 0.27.0 (issue #198, second revision): a follow-up budget, offered only for
// an initial job, only where the repository allows a part, and only with an engine that honours it.
const followUpSetting = computed(() => (resolution.value.ok ? (resolution.value.entry.followUp ?? null) : null));
/**
 * Issue #206: the job's repository, matched to its route by GitHub id and name together, never by
 * name alone and never by guessing. A job whose repository is not routed exactly once, or is
 * routed under another name, cannot be approved here.
 */
const resolution = computed(() => byIdentity(store.config?.config, record.value?.candidate ?? {}));
/** The agent this job runs: the route's own, else the configuration's default. */
const agentId = computed<string | null>(() => {
  if (!resolution.value.ok) return null;
  const config = store.config?.config;
  return resolution.value.entry.agent ?? config?.agents?.default ?? config?.agents?.allowed?.[0] ?? null;
});
/** The policy read failed: what would be approved cannot be shown, so nothing is approved. */
const policyProblem = ref<string | null>(null);
/** cli 0.28.0+: the declared checks' readiness for this repository and agent, before approval. */
const readiness = ref<{ blocked: number; unknown: number; names: string[]; ownerPending: string[] } | "unsupported" | null>(null);
/** Why readiness was not read: said, never left to look like "nothing is wrong". */
const readinessProblem = ref<string | null>(null);
/** Issue #206 R1: owner-pending checks the owner takes on themselves with this approval. */
const deferrals = ref<string[]>([]);
const engineReady = computed(() => {
  const v = store.boot?.engine?.versions;
  return atLeast(v?.dispatch, NEEDS.dispatch) && atLeast(v?.cli, NEEDS.cli);
});
/** Issue #216 (R2): the model, effort and limit chosen for this approval's one agent. */
const choice = ref<Choice>({ ...NO_CHOICE });
const canChoose = computed(() => supportsAudits(store.boot?.engine?.versions));
const chosen = computed(() => (canChoose.value ? profileParams(choice.value) : {}));
const canCorrect = computed(() => followUpSetting.value?.ci === "correct");
const canReview = computed(() => followUpSetting.value?.reviews === "authorized");
const offerFollowUp = computed(() => engineReady.value && record.value?.candidate?.kind === "initial" && (canCorrect.value || canReview.value));
const followCi = ref(false);
const followReviews = ref(false);
const followRounds = ref(2);
const followHours = ref(72);
watch(followUpSetting, (s) => {
  followRounds.value = s?.rounds ?? 2;
  followHours.value = s?.hours ?? 72;
}, { immediate: true });
const ROUNDS = [1, 2, 3, 4, 5].map((n) => ({ label: n === 1 ? "1 round" : `${n} rounds`, value: n }));
const FOLLOW_HOURS = [24, 72, 168].map((n) => ({ label: n === 168 ? "7 days" : `${n} hours`, value: n }));
const followUp = computed(() =>
  offerFollowUp.value && (followCi.value || followReviews.value)
    ? { ci: followCi.value, reviews: followReviews.value, rounds: followRounds.value, hours: followHours.value }
    : null,
);

const bindingOf = (r: Record<string, any> | null): string | null => {
  const c = r?.candidate;
  if (!c) return null;
  return c.kind === "revision" ? (c.revision?.reviewedHead ?? null) : (c.specDigest ?? null);
};
let generation = 0;
async function read(show: boolean) {
  const mine = ++generation;
  try {
    const r = (await bridge.read<{ job: Record<string, any> }>("inspect", { jobId: jobId.value })).job;
    if (mine !== generation) return;
    latest.value = r;
    if (show || !record.value) {
      record.value = r;
      await readScope();
    }
  } catch (error) {
    if (mine === generation) store.fail(error);
  }
}
/** The effective policy and readiness of exactly this job's route, by its configuration key. */
async function readScope() {
  const routed = resolution.value;
  policy.value = null;
  readiness.value = null;
  readinessProblem.value = null;
  if (!routed.ok) return;
  try {
    policy.value = await bridge.read("policy", { repositoryKey: routed.key, ...(agentId.value ? { client: agentId.value } : {}) });
    policyProblem.value = null;
  } catch (error) {
    policyProblem.value = (error as { message?: string }).message ?? "The engine did not answer.";
  }
  try {
    const r = await bridge.read<{ readiness?: { agent: string; checks?: { name: string; required: boolean; status: string }[] }[] }>("readiness", {
      repositoryKey: routed.key,
      ...(agentId.value ? { client: agentId.value } : {}),
    });
    const mine = (r.readiness ?? []).find((a) => a.agent === agentId.value);
    const checks = mine?.checks ?? [];
    const blocking = checks.filter((c) => c.required && (c.status === "missing" || c.status === "forbidden"));
    readiness.value = {
      blocked: blocking.length,
      unknown: checks.filter((c) => c.status === "unknown").length,
      names: blocking.map((c) => c.name),
      ownerPending: checks.filter((c) => c.status === "owner-pending").map((c) => c.name),
    };
  } catch (error) {
    if ((error as { code?: string }).code === "usage") readiness.value = "unsupported";
    else readinessProblem.value = (error as { message?: string }).message ?? "The engine did not answer.";
  }
}
onMounted(() => read(true));
// The configuration may arrive after the job: read the scope once its route resolves.
watch(
  () => resolution.value.ok,
  (ok, was) => {
    if (ok && !was && record.value) void readScope();
  },
);
// An event during the review: read the record again, and compare; never replace what is shown.
watch(() => job.value?.updatedAt, () => read(false));

const candidate = computed(() => record.value?.candidate ?? null);
// The policy of the agent this job runs, never another agent's (0.1.5 took the first listed).
const effective = computed(() => (policy.value?.policies ?? []).find((p: { agent?: string }) => p.agent === agentId.value) ?? null);
const blocked = computed(() => !resolution.value.ok || policy.value === null || policyProblem.value !== null || (readiness.value !== null && readiness.value !== "unsupported" && readiness.value.blocked > 0));
// The engine's effective policy (`dispatch policy`): `commands` is `{ allowed, enforcement }`.
const commands = computed<string[]>(() => {
  const c = effective.value?.commands;
  const list: unknown = Array.isArray(c) ? c : c?.allowed;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
});
const commandsEnforcement = computed<string | null>(() => (typeof effective.value?.commands?.enforcement === "string" ? effective.value.commands.enforcement : null));
// dispatch 0.7.0+ (issue #198): research tools and the test-first mode new jobs ask for.
const research = computed<string | null>(() => {
  const r = effective.value?.research;
  if (!r || typeof r !== "object") return null;
  const tools = [r.webSearch === true && "web search", r.webFetch === true && "URL reading"].filter(Boolean);
  return `${tools.length ? tools.join(", ") : "none"}${r.enforcement === "enforced" ? "" : ` (${String(r.enforcement)})`}`;
});
const tdd = computed<string | null>(() => (typeof effective.value?.tdd === "string" ? effective.value.tdd : null));
const secretNames = computed<string[]>(() => (effective.value?.secrets?.names ?? effective.value?.secrets?.pass?.map((p: any) => p.name) ?? []) as string[]);
const state = computed(() =>
  reviewState({ job: job.value, shown: bindingOf(record.value), current: bindingOf(latest.value), pending: store.busy === "authorizeLocal" }),
);

async function approve() {
  const c = candidate.value;
  if (!c || state.value !== "review" || blocked.value) return;
  // The exact revision shown on this screen: the native side and the engine both check it again.
  const binding = c.kind === "revision" ? { expectHead: c.revision?.reviewedHead } : { expectDigest: c.specDigest };
  const done = await store.control("authorizeLocal", {
    jobId: jobId.value,
    ...binding,
    launches: launches.value,
    hours: hours.value,
    delivery: deferrals.value.length && delivery.value === "ready" ? "draft" : delivery.value,
    ...(deferrals.value.length ? { deferrals: deferrals.value } : {}),
    ...(followUp.value ? { followUp: followUp.value } : {}),
    // A choice is for exactly one agent, so the approval names it.
    ...(Object.keys(chosen.value).length && agentId.value ? { ...chosen.value, clients: [agentId.value] } : {}),
  });
  if (done) {
    store.go({ name: "job", jobId: jobId.value });
    store.notice = "The dispatcher recorded the authorization. Work starts when the runtime picks the job up.";
  }
}
</script>

<template>
  <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-arrow-left" class="back" @click="store.go({ name: store.back })">{{ store.back === "inbox" ? "Overview" : "Executions" }}</UButton>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Review authorization</h1>
      <p v-if="job" class="lead">{{ job.repository }} · Issue #{{ job.issue }} · {{ job.ticket }}</p>
      <!-- The decision is yours (#227): who decides, on what, and that nothing was launched. -->
    </div>
    <!-- The request is with you (#227, R1): drawn beside the title, so the decision below keeps its place. -->
    <div class="approval-side"><StatusTag v-if="job" :label="jobLabel(job)" /><ActorHandoff v-if="flow" :key="jobId" :handoff="flow" compact /></div>
  </div>

  <StateBanner v-if="state === 'stale'" tone="warn" live headline="This job changed while you were reviewing it." why="What is shown is no longer what would be authorized, so it cannot be approved. Read it again and review what it is now.">
    <template #actions><UButton color="neutral" variant="outline" @click="read(true)">Review again</UButton></template>
  </StateBanner>
  <StateBanner v-else-if="state === 'pending'" tone="info" live headline="Confirm the authorization in the system dialog." why="Nothing is recorded until you confirm there and the dispatcher answers." />
  <StateBanner v-else-if="state === 'applied'" tone="ok" live headline="The dispatcher has applied an authorization for this job." why="Its record says so; there is nothing to approve here." />
  <StateBanner v-else-if="state === 'closed'" tone="neutral" live headline="This job cannot be authorized now." why="It is no longer waiting for an approval, or it is not in the queue any more." />

  <StateBanner v-if="candidate && store.config && !resolution.ok" tone="error" :headline="resolution.message" :why="resolution.recovery" />
  <StateBanner v-else-if="policyProblem" tone="error" headline="The effective policy could not be read." :why="`${policyProblem} What would be approved cannot be shown, so it cannot be approved. Read it again.`">
    <template #actions><UButton color="neutral" variant="outline" @click="readScope">Read again</UButton></template>
  </StateBanner>
  <StateBanner
    v-else-if="readiness && readiness !== 'unsupported' && readiness.blocked > 0"
    tone="warn"
    :headline="`${readiness.blocked} required check${readiness.blocked === 1 ? ' cannot' : 's cannot'} run here: ${readiness.names.join(', ')}`"
    why="A launch would be refused before it starts. Fix what Readiness names, then review again."
  >
    <template #actions><UButton v-if="resolution.ok" color="neutral" variant="outline" @click="store.go({ name: 'repository', repositoryKey: resolution.key, query: 'readiness' })">Open readiness</UButton></template>
  </StateBanner>
  <StateBanner v-else-if="readinessProblem" tone="warn" headline="Whether the required checks can run here was not read." :why="`${readinessProblem} You can approve; a check that cannot run would stop the launch before it starts.`">
    <template #actions><UButton color="neutral" variant="outline" @click="readScope">Read again</UButton></template>
  </StateBanner>

  <p v-if="!candidate" class="muted">Reading the job…</p>
  <section v-else class="panel" aria-labelledby="scope">
    <h2 id="scope">Allow this job to run?</h2>
    <dl class="facts">
      <dt>Repository</dt>
      <dd>{{ candidate.repository }} (id {{ candidate.repositoryId }})</dd>
      <dt>Agent</dt>
      <dd>{{ agentId ?? "not routed" }}</dd>
      <dt>Readiness</dt>
      <dd>{{ readiness === "unsupported" ? "Not checked by this engine (needs CLI 0.28.0)" : readiness === null ? "Not read" : readiness.blocked ? `${readiness.blocked} blocking` : readiness.unknown ? `Nothing blocking · ${readiness.unknown} unknown` : "Every check can be attempted" }}</dd>
      <dt>Permitted commands</dt>
      <dd>
        {{ commands.length ? commands.join(" · ") : "The agent client's own defaults (no command list is enforced)" }}
        <small v-if="commands.length && commandsEnforcement && commandsEnforcement !== 'enforced'"> · not enforced by this client ({{ commandsEnforcement }})</small>
      </dd>
      <template v-if="research">
        <dt>Research tools</dt>
        <dd>{{ research }}</dd>
      </template>
      <template v-if="tdd">
        <dt>Test-first</dt>
        <dd>{{ tdd }}</dd>
      </template>
      <dt>Secrets</dt>
      <dd>{{ secretNames.length ? secretNames.join(", ") : "None" }}</dd>
      <dt>{{ candidate.revision ? "Reviewed head" : "Specification digest" }}</dt>
      <dd><span class="packet" data-bound>{{ candidate.revision ? "head" : "digest" }} <b>{{ candidate.revision ? candidate.revision.reviewedHead : candidate.specDigest }}</b></span></dd>
      <dt>Policy digest</dt>
      <dd><code>{{ effective?.digest ?? "not reported" }}</code></dd>
    </dl>

    <div class="panel">
      <h3>Limits</h3>
      <div class="grid">
        <div>
          <label for="launches">Launch budget</label>
          <USelect id="launches" v-model="launches" :items="LAUNCHES" class="w-full" />
        </div>
        <div>
          <label for="hours">Expires after</label>
          <USelect id="hours" v-model="hours" :items="HOURS" class="w-full" />
        </div>
      </div>
      <label for="delivery">Delivery</label>
      <USelect id="delivery" v-model="delivery" :items="DELIVERY" class="w-full" />
    </div>

    <LaunchProfile v-if="canChoose && agentId" v-model="choice" :job-id="jobId" :client="agentId" />

    <div v-if="readiness && readiness !== 'unsupported' && readiness.ownerPending.length" class="panel" role="group" aria-labelledby="owner-pending">
      <h3 id="owner-pending">Checks you run yourself (optional)</h3>
      <p class="muted">These checks cannot run in a job here, and the repository lets an approval defer them to you. Deferred, they are not run, the result is never called passing, the agent reports a partial result naming them, and delivery is a draft at most.</p>
      <UCheckbox
        v-for="name in readiness.ownerPending"
        :key="name"
        :model-value="deferrals.includes(name)"
        :label="`I'll run ${name} myself`"
        @update:model-value="(v: boolean | 'indeterminate') => (deferrals = v === true ? [...deferrals, name] : deferrals.filter((n) => n !== name))"
      />
    </div>

    <div v-if="offerFollowUp" class="panel" role="group" aria-labelledby="after-delivery">
      <h3 id="after-delivery">After delivery (optional)</h3>
      <p class="muted">Let later corrective rounds on the same pull request run without asking again, within these limits. Each round is bound to the exact head it corrects, uses this job's agents, permissions and secrets, and stops if you stop it, revoke this approval or change the repository's permissions. Nothing is merged.</p>
      <UCheckbox v-if="canCorrect" v-model="followCi" label="Correct failed CI checks (code and test failures only)" />
      <UCheckbox v-if="canReview" v-model="followReviews" label="Run revisions that trusted reviews ask for" />
      <div v-if="followCi || followReviews" class="grid">
        <div>
          <label for="follow-rounds">Rounds</label>
          <USelect id="follow-rounds" v-model="followRounds" :items="ROUNDS" class="w-full" />
        </div>
        <div>
          <label for="follow-hours">For</label>
          <USelect id="follow-hours" v-model="followHours" :items="FOLLOW_HOURS" class="w-full" />
        </div>
      </div>
    </div>

    <AppNotice>
      Approval authorizes only this issue revision, for {{ launches }} launch{{ launches > 1 ? "es" : "" }} within {{ hours }} hour{{ hours > 1 ? "s" : "" }}<template v-if="followUp">, and up to {{ followUp.rounds }} follow-up round{{ followUp.rounds > 1 ? "s" : "" }} on its pull request for {{ followUp.hours }} hours</template>. The dispatcher must receive and apply it before work starts. Nothing is merged: merging stays yours.
    </AppNotice>
    <div class="bar">
      <UButton icon="i-lucide-shield-check" :disabled="state !== 'review' || blocked" :loading="state === 'pending'" @click="approve">Approve {{ launches }} launch{{ launches > 1 ? "es" : "" }}</UButton>
      <UButton color="neutral" variant="ghost" @click="store.go({ name: 'job', jobId })">Open job</UButton>
    </div>
    <small>You confirm the exact scope in a system dialog before anything is recorded. To decline, leave the job unauthorized, or cancel it from the job page.</small>
  </section>
</template>
