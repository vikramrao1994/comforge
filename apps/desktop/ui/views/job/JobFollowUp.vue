<script setup lang="ts">
/**
 * After delivery (dispatch 0.7.0+, issue #198 second revision): the delivered head's checks as the
 * engine classified them, the follow-up budget this job's grant carries (rounds and launches used,
 * expiry, whether it is stopped) with its stop and resume, and, on a round's own job, which budget
 * authorized it and why. Check names are shown as data; nothing here merges.
 */
import { computed } from "vue";
import StateBanner from "../../components/StateBanner.vue";
import { checksNote, shortTime } from "../../model.ts";
import { useDispatcher } from "../../store.ts";
import type { JobSummary } from "../../types.ts";

const props = defineProps<{ job: JobSummary }>();
const store = useDispatcher();
const ci = computed(() => props.job.ci ?? null);
const budget = computed(() => props.job.followUp ?? null);
const of = computed(() => props.job.followUpOf ?? null);

const VERDICT: Record<string, string> = {
  none: "No check has reported yet",
  pending: "Checks are still running",
  passing: "Checks passed",
  failing: "Checks failed",
  infrastructure: "Checks did not run to the end",
  unknown: "Checks cannot be judged",
};
const verdictText = computed(() => {
  const c = ci.value;
  if (!c) return null;
  if (c.state === "stale") return "The pull request moved to another head";
  return VERDICT[c.verdict ?? c.state] ?? c.state;
});
const tone = computed<"ok" | "error" | "info" | "warn">(() => {
  const v = ci.value?.verdict ?? ci.value?.state;
  return v === "passing" ? "ok" : v === "failing" ? "error" : v === "pending" || v === "none" ? "info" : "warn";
});
const covers = computed(() => {
  const b = budget.value;
  if (!b) return "";
  return [b.ci && "correcting failed CI checks", b.reviews && "revisions from trusted reviews"].filter(Boolean).join(" and ");
});
const roundsLeft = computed(() => (budget.value ? Math.max(0, budget.value.rounds.authorized - budget.value.rounds.used) : 0));
const stoppedText = computed(() => {
  const r = budget.value?.stopped?.reason;
  if (!r) return null;
  return r === "follow-up-stopped"
    ? "You stopped the rounds."
    : r === "follow-up-exhausted"
      ? "The budget is spent."
      : r === "follow-up-expired"
        ? "The budget's time ran out."
        : "The authorization behind it was revoked.";
});

async function control(action: "stop" | "resume") {
  await store.control("followUp", { jobId: props.job.jobId, action });
}
</script>

<template>
  <section v-if="ci || budget || of" class="panel" aria-labelledby="follow-up">
    <h2 id="follow-up">After delivery</h2>

    <template v-if="ci">
      <StateBanner :tone="tone" :headline="verdictText ?? ''" :why="checksNote(job) ?? (ci.complete ? 'Every required check reported on this head.' : 'Required checks are not known for this repository: this is not called ready.')" />
      <dl class="facts">
        <dt>Head</dt>
        <dd><span class="packet">head <b>{{ ci.head }}</b></span></dd>
        <template v-if="ci.actionable.length">
          <dt>Failed</dt>
          <dd><code v-for="name in ci.actionable" :key="name" class="check-name">{{ name }}</code></dd>
        </template>
        <template v-if="ci.infrastructure.length">
          <dt>Did not finish</dt>
          <dd><code v-for="name in ci.infrastructure" :key="name" class="check-name">{{ name }}</code></dd>
        </template>
        <dt>Read</dt>
        <dd>{{ shortTime(ci.checkedAt) }}</dd>
      </dl>
      <small>Check names come from the repository's CI and are shown as data. A failure or a comment never grants new work by itself.</small>
    </template>

    <template v-if="of">
      <p>
        Round {{ of.round }} of a follow-up budget, started by
        {{ of.trigger === "ci" ? "failed checks" : "a trusted review" }}<template v-if="of.evidence.length"> ({{ of.evidence.join(", ") }})</template>.
        <UButton variant="link" color="neutral" class="px-0" @click="store.go({ name: 'job', jobId: of.root })">Open the job that holds the budget</UButton>
      </p>
    </template>

    <template v-if="budget">
      <h3>Follow-up budget</h3>
      <p>You approved up to {{ budget.rounds.authorized }} round{{ budget.rounds.authorized === 1 ? "" : "s" }} for {{ covers }}<template v-if="budget.reviewers?.length">, reviews by {{ budget.reviewers.join(", ") }} only</template>.</p>
      <dl class="facts">
        <dt>Rounds</dt>
        <dd>{{ budget.rounds.used }} used · {{ roundsLeft }} left</dd>
        <dt>Launches</dt>
        <dd>{{ budget.launches.reserved }} of {{ budget.launches.authorized }} reserved</dd>
        <dt>Until</dt>
        <dd>{{ shortTime(budget.expiresAt) }}</dd>
      </dl>
      <StateBanner v-if="stoppedText" tone="neutral" :headline="stoppedText" why="No new round starts, and a queued round does not launch. A further correction needs your approval." />
      <ol v-if="budget.jobs.length" class="list rounds">
        <li v-for="r in budget.jobs" :key="r.jobId">
          <UButton variant="link" color="neutral" class="px-0" @click="store.go({ name: 'job', jobId: r.jobId })">Round {{ r.round }}</UButton>
          · {{ r.trigger === "ci" ? "CI correction" : "review revision" }} at <code>{{ r.head.slice(0, 12) }}</code> · {{ shortTime(r.at) }}
        </li>
      </ol>
      <div class="bar">
        <UButton v-if="!budget.stopped" color="neutral" variant="outline" :disabled="store.busy !== null" icon="i-lucide-circle-stop" @click="control('stop')">Stop follow-up rounds</UButton>
        <UButton v-else-if="budget.stopped.reason === 'follow-up-stopped'" color="neutral" variant="outline" :disabled="store.busy !== null" @click="control('resume')" icon="i-lucide-play">Resume rounds</UButton>
      </div>
    </template>
  </section>
</template>
