<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, onMounted, ref } from "vue";
import { useBridge, useDispatcher } from "../store.ts";

const store = useDispatcher();
const bridge = useBridge();
const jobId = computed(() => store.route.jobId ?? "");
const job = computed(() => store.job(jobId.value));
const record = ref<Record<string, any> | null>(null);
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

onMounted(async () => {
  try {
    record.value = (await bridge.read<{ job: Record<string, any> }>("inspect", { jobId: jobId.value })).job;
    const repository = record.value?.candidate?.repository;
    if (repository) policy.value = await bridge.read("policy", { repository });
  } catch (error) {
    store.fail(error);
  }
});

const candidate = computed(() => record.value?.candidate ?? null);
const effective = computed(() => (policy.value?.policies ?? [])[0] ?? null);
const commands = computed<string[]>(() => effective.value?.commands?.map((c: any) => (typeof c === "string" ? c : (c.text ?? JSON.stringify(c)))) ?? []);
const secretNames = computed<string[]>(() => (effective.value?.secrets?.names ?? effective.value?.secrets?.pass?.map((p: any) => p.name) ?? []) as string[]);

async function approve() {
  const c = candidate.value;
  if (!c) return;
  // The exact revision shown on this screen: the native side and the engine both check it again.
  const binding = c.kind === "revision" ? { expectHead: c.revision?.reviewedHead } : { expectDigest: c.specDigest };
  const done = await store.control("authorizeLocal", { jobId: jobId.value, ...binding, launches: launches.value, hours: hours.value, delivery: delivery.value });
  if (done) {
    store.go({ name: "job", jobId: jobId.value });
    store.notice = "The dispatcher recorded the authorization. Work starts when the runtime picks the job up.";
  }
}
</script>

<template>
  <UButton variant="link" class="px-0" @click="store.go({ name: 'inbox' })">← Inbox</UButton>
  <section>
    <h1 tabindex="-1">Review authorization</h1>
    <p v-if="job">{{ job.repository }} · Issue #{{ job.issue }} · {{ job.ticket }}</p>
    <p v-if="!candidate" class="muted">Reading the job…</p>
    <div v-else class="panel">
      <h2>Allow this job to run?</h2>
      <dl class="facts">
        <dt>Agent</dt>
        <dd>{{ effective?.agent ?? "The configured default agent" }}</dd>
        <dt>Permitted commands</dt>
        <dd>{{ commands.length ? commands.join(" · ") : "The agent client's own defaults (no command list is enforced)" }}</dd>
        <dt>Secrets</dt>
        <dd>{{ secretNames.length ? secretNames.join(", ") : "None" }}</dd>
      </dl>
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
      <AppNotice>
        Approval authorizes only this issue revision. The dispatcher must receive and apply it before work starts. Nothing is merged: merging stays yours.
      </AppNotice>
      <div class="bar">
        <UButton :disabled="store.busy !== null || job?.state !== 'awaiting_authorization'" @click="approve">Approve {{ launches }} launch{{ launches > 1 ? "es" : "" }}…</UButton>
        <UButton color="neutral" variant="outline" @click="store.go({ name: 'job', jobId })">Open job</UButton>
        <UButton color="neutral" variant="outline" @click="store.go({ name: 'inbox' })">Back</UButton>
      </div>
      <small>You confirm the exact scope in a system dialog before anything is recorded. To decline, leave the job unauthorized, or cancel it from the job page.</small>
    </div>
    <details v-if="candidate">
      <summary>Grant scope and specification digest</summary>
      <dl class="facts">
        <dt>Repository</dt>
        <dd>{{ candidate.repository }} (id {{ candidate.repositoryId }})</dd>
        <dt>Specification digest</dt>
        <dd><code>{{ candidate.specDigest }}</code></dd>
        <template v-if="candidate.revision">
          <dt>Reviewed head</dt>
          <dd><code>{{ candidate.revision.reviewedHead }}</code></dd>
        </template>
        <dt>Policy digest</dt>
        <dd><code>{{ effective?.digest ?? "not reported" }}</code></dd>
      </dl>
    </details>
  </section>
</template>
