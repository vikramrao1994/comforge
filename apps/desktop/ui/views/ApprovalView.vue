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
import AppNotice from "../components/AppNotice.vue";
import StateBanner from "../components/StateBanner.vue";
import StatusTag from "../components/StatusTag.vue";
import { jobLabel } from "../model.ts";
import { atLeast, NEEDS } from "../permissions.ts";
import { reviewState } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
const jobId = computed(() => store.route.jobId ?? "");
const job = computed(() => store.job(jobId.value));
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
const followUpSetting = computed(() => {
  const repository = record.value?.candidate?.repository;
  const entry = Object.values(store.config?.config?.repositories ?? {}).find((r) => r.repository === repository);
  return entry?.followUp ?? null;
});
const engineReady = computed(() => {
  const v = store.boot?.engine?.versions;
  return atLeast(v?.dispatch, NEEDS.dispatch) && atLeast(v?.cli, NEEDS.cli);
});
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
      const repository = r?.candidate?.repository;
      if (repository) policy.value = await bridge.read("policy", { repository });
    }
  } catch (error) {
    if (mine === generation) store.fail(error);
  }
}
onMounted(() => read(true));
// An event during the review: read the record again, and compare; never replace what is shown.
watch(() => job.value?.updatedAt, () => read(false));

const candidate = computed(() => record.value?.candidate ?? null);
const effective = computed(() => (policy.value?.policies ?? [])[0] ?? null);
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
  if (!c || state.value !== "review") return;
  // The exact revision shown on this screen: the native side and the engine both check it again.
  const binding = c.kind === "revision" ? { expectHead: c.revision?.reviewedHead } : { expectDigest: c.specDigest };
  const done = await store.control("authorizeLocal", {
    jobId: jobId.value,
    ...binding,
    launches: launches.value,
    hours: hours.value,
    delivery: delivery.value,
    ...(followUp.value ? { followUp: followUp.value } : {}),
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
    </div>
    <StatusTag v-if="job" :label="jobLabel(job)" />
  </div>

  <StateBanner v-if="state === 'stale'" tone="warn" live headline="This job changed while you were reviewing it." why="What is shown is no longer what would be authorized, so it cannot be approved. Read it again and review what it is now.">
    <template #actions><UButton color="neutral" variant="outline" @click="read(true)">Review again</UButton></template>
  </StateBanner>
  <StateBanner v-else-if="state === 'pending'" tone="info" live headline="Confirm the authorization in the system dialog." why="Nothing is recorded until you confirm there and the dispatcher answers." />
  <StateBanner v-else-if="state === 'applied'" tone="ok" live headline="The dispatcher has applied an authorization for this job." why="Its record says so; there is nothing to approve here." />
  <StateBanner v-else-if="state === 'closed'" tone="neutral" live headline="This job cannot be authorized now." why="It is no longer waiting for an approval, or it is not in the queue any more." />

  <p v-if="!candidate" class="muted">Reading the job…</p>
  <section v-else class="panel" aria-labelledby="scope">
    <h2 id="scope">Allow this job to run?</h2>
    <dl class="facts">
      <dt>Repository</dt>
      <dd>{{ candidate.repository }} (id {{ candidate.repositoryId }})</dd>
      <dt>Agent</dt>
      <dd>{{ effective?.agent ?? "The configured default agent" }}</dd>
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
      <UButton icon="i-lucide-shield-check" :disabled="state !== 'review'" :loading="state === 'pending'" @click="approve">Approve {{ launches }} launch{{ launches > 1 ? "es" : "" }}</UButton>
      <UButton color="neutral" variant="ghost" @click="store.go({ name: 'job', jobId })">Open job</UButton>
    </div>
    <small>You confirm the exact scope in a system dialog before anything is recorded. To decline, leave the job unauthorized, or cancel it from the job page.</small>
  </section>
</template>
