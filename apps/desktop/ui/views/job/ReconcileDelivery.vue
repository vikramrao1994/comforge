<script setup lang="ts">
/**
 * Delivered outside the dispatcher (issue #206 R2): a held job whose work a person delivered (from
 * its governed checkout, with `comforge deliver`) can be marked delivered, never on the word that a
 * pull request exists. The engine checks the lifecycle's own record of the publication at the head
 * this job verified, and GitHub when the pull request is still open; its plan is shown first, and
 * the system dialog confirms. Otherwise the safe action stays: cancel the job.
 */
import { ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import { useBridge, useDispatcher } from "../../store.ts";

const props = defineProps<{ jobId: string; verifiedHead: string | null }>();
const store = useDispatcher();
const bridge = useBridge();
const pr = ref<number | null>(null);
const plan = ref<{ ok: true; evidence: Record<string, unknown> } | { ok: false; message: string } | null>(null);

async function check() {
  if (!pr.value || !props.verifiedHead) return;
  try {
    const r = await bridge.read<{ evidence: Record<string, unknown> }>("reconcilePlan", { jobId: props.jobId, pullRequest: pr.value, expectHead: props.verifiedHead });
    plan.value = { ok: true, evidence: r.evidence };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    plan.value = {
      ok: false,
      message: e.code === "usage" && /dispatch </.test(e.message ?? "") ? "This build's engine cannot reconcile a delivery: that needs CLI 0.28.0." : (e.message ?? "The engine refused."),
    };
  }
}
async function apply() {
  if (!pr.value || !props.verifiedHead) return;
  await store.control("reconcile", { jobId: props.jobId, pullRequest: pr.value, expectHead: props.verifiedHead });
}
</script>

<template>
  <details class="pref-disclosure reconcile">
    <summary>Delivered outside the dispatcher?</summary>
    <p v-if="!verifiedHead" class="pref-description">This job verified no head, so nothing it did can be called delivered. Cancel it if the work was done elsewhere.</p>
    <template v-else>
      <p class="pref-description">If you delivered this job's verified work yourself (from its governed checkout, with <code>comforge deliver</code>), name the pull request. The engine checks the lifecycle's record and GitHub; nothing is retried or launched.</p>
      <div class="bar">
        <label for="reconcile-pr" class="pref-label">Pull request</label>
        <UInput id="reconcile-pr" v-model.number="pr" type="number" size="sm" :min="1" placeholder="123" @update:model-value="plan = null" />
        <UButton size="sm" color="neutral" variant="outline" :disabled="!pr || store.busy !== null" @click="check">Check</UButton>
      </div>
      <AppNotice v-if="plan && !plan.ok" tone="warn">{{ plan.message }}</AppNotice>
      <template v-else-if="plan?.ok">
        <AppNotice>The lifecycle records this initiative {{ plan.evidence.lifecycleStage }} as #{{ pr }} at the verified head {{ String(verifiedHead).slice(0, 12) }}.</AppNotice>
        <UButton size="sm" :disabled="store.busy !== null" icon="i-lucide-check" @click="apply">Mark delivered…</UButton>
      </template>
    </template>
  </details>
</template>
