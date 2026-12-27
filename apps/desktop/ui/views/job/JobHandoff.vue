<script setup lang="ts">
/**
 * Continue a held job in a person's own terminal (issue #216, R2). Looking changes nothing. Taking
 * the job over is a native confirmation, given only once the engine sees its process ended and its
 * lease released; until it is returned the dispatcher starts nothing for it. The prompt gives no
 * authority, and what the terminal agent claims is verified like any other work.
 */
import { computed, ref, watch } from "vue";
import { flowEnd, localFlow } from "../../actorSources.ts";
import ActorHandoff from "../../components/ActorHandoff.vue";
import AppNotice from "../../components/AppNotice.vue";
import ChoiceControl from "../../components/ChoiceControl.vue";
import StatusTag from "../../components/StatusTag.vue";
import { useFeedback } from "../../feedback.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { JobSummary } from "../../types.ts";

const props = defineProps<{ job: JobSummary }>();
const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();

interface Handoff {
  ready: boolean;
  taken: boolean;
  prompt: string | null;
  handoff: {
    checkout: string;
    candidateSha: string;
    baseSha: string;
    checkpoint: string;
    dirtySummary: { tracked: number; untracked: number; paths: string[] };
    validation: { status: string; head?: string };
    specificationDigest?: string;
    state: string;
  } | null;
  takeover: { possible: boolean; problems: { code: string; message: string }[] };
}
interface ReturnPlan {
  head: string;
  changed: boolean;
  outcome: string;
  next: { step: string; spendsLaunch: boolean };
}
type Client = "claude-code" | "codex" | "generic";
const CLIENTS: { value: Client; label: string }[] = [
  { value: "claude-code", label: "Claude Code" },
  { value: "codex", label: "Codex" },
  { value: "generic", label: "Other" },
];
const taken = computed(() => props.job.manual?.state === "active");
// Two steps, kept apart: the prompt is prepared here, and it is on the person's clipboard once they
// copied it. Whether an agent then took it, Studio does not know, and says so.
const copied = ref<string | null>(null);
const pack = computed(() => {
  const [studio, you, prompt] = [flowEnd("neutral", "guide", "Studio"), flowEnd("neutral", "human", "You"), { kind: "context" as const, label: "Continuation prompt" }];
  const id = `pack:${props.job.jobId}:${client.value}`;
  return copied.value === `${client.value}:${read.value?.prompt}`
    ? localFlow(`${id}:copied`, studio, you, prompt, "Copied: it is on your clipboard. Whether your terminal agent took it is not known here", { verb: "take", proof: "Your own press, in this window" })
    : localFlow(id, studio, you, prompt, read.value?.ready ? "Prepared, not copied. Studio starts no agent: yours is started by you, in your terminal" : "To look at only: no work starts from it before you take the job over", { status: "planned", verb: "hold", proof: "The prompt the engine prepared" });
});
const open = ref(false);
const client = ref<Client>("claude-code");
const read = ref<Handoff | null>(null);
const problem = ref<string | null>(null);
const back = ref<ReturnPlan | null>(null);
const returnProblem = ref<string | null>(null);

let generation = 0;
async function load() {
  const mine = ++generation;
  problem.value = null;
  try {
    const r = await bridge.read<Handoff>("handoff", { jobId: props.job.jobId, client: client.value });
    if (mine === generation) read.value = r;
  } catch (error) {
    if (mine !== generation) return;
    read.value = null;
    problem.value = (error as { message?: string }).message ?? "The engine did not answer.";
  }
}
watch(
  [open, client, () => props.job.updatedAt, () => props.job.jobId],
  () => {
    back.value = null;
    returnProblem.value = null;
    if (open.value || taken.value) void load();
  },
  { immediate: true },
);
const dirty = computed(() => {
  const d = read.value?.handoff?.dirtySummary;
  const n = d ? d.tracked + d.untracked : 0;
  return n === 0 ? "None" : `${n} file${n === 1 ? "" : "s"}, kept as they are`;
});
async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    if (text === read.value?.prompt) copied.value = `${client.value}:${text}`;
    feedback.notify({ tone: "ok", title: `${what} copied` });
  } catch {
    feedback.notify({ tone: "error", title: "It could not be copied", detail: "Select the text and copy it yourself." });
  }
}
async function take() {
  const head = read.value?.handoff?.candidateSha;
  if (!head) return;
  await store.control("takeover", { jobId: props.job.jobId, expectHead: head });
  await load();
}
/** What returning it would do, from the engine: a dirty or rewritten checkout is refused here. */
async function look() {
  returnProblem.value = null;
  try {
    back.value = await bridge.read<ReturnPlan>("returnPlan", { jobId: props.job.jobId });
  } catch (error) {
    back.value = null;
    returnProblem.value = (error as { message?: string }).message ?? "The engine did not answer.";
  }
}
async function giveBack() {
  if (!back.value) return;
  await store.control("returnJob", { jobId: props.job.jobId, expectHead: back.value.head });
}
async function save() {
  try {
    await bridge.handoffSave(props.job.jobId, client.value);
    feedback.notify({ tone: "ok", title: "Context pack saved", detail: "Without this computer's paths." });
  } catch (error) {
    store.fail(error);
  }
}
</script>

<template>
  <section class="handoff" aria-labelledby="handoff-title">
    <div class="section-head">
      <h3 id="handoff-title">{{ taken ? "Continued by you" : "Continue manually" }}</h3>
      <StatusTag v-if="taken" :label="{ text: 'Dispatcher waits', tone: 'info' }" />
      <UButton v-else size="sm" color="neutral" variant="outline" icon="i-lucide-hand" :aria-expanded="open" aria-controls="handoff-body" @click="open = !open">{{ open ? "Hide" : "Continue manually…" }}</UButton>
    </div>
    <div v-if="open || taken" id="handoff-body">
      <AppNotice v-if="problem" tone="error">{{ problem }}</AppNotice>
      <p v-else-if="!read" class="muted">Reading the checkout…</p>
      <template v-else>
        <AppNotice v-if="!taken && !read.takeover.possible" tone="warn">
          It cannot be taken over now:
          <ul>
            <li v-for="p in read.takeover.problems" :key="p.code">{{ p.message }}</li>
          </ul>
        </AppNotice>
        <dl v-if="read.handoff" class="facts">
          <dt>Checkout</dt>
          <dd>
            <code>{{ read.handoff.checkout }}</code>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-copy" @click="copy(read.handoff.checkout, 'Checkout path')">Copy checkout path</UButton>
          </dd>
          <dt>Head</dt>
          <dd><span class="packet">head <b>{{ read.handoff.candidateSha.slice(0, 12) }}</b></span> · from {{ read.handoff.baseSha.slice(0, 12) }}</dd>
          <dt>Uncommitted changes</dt>
          <dd>{{ dirty }}</dd>
          <dt>Last validation</dt>
          <dd>{{ read.handoff.validation.status.replace("-", " ") }}</dd>
        </dl>
        <template v-if="read.handoff">
          <!-- Prepared, then copied (#227, R2): the prompt is set down with you by your own press, and no
               further. An agent that took it is never drawn: Studio launches nothing and sees none. -->
          <ActorHandoff :handoff="pack" />
          <p id="handoff-client" class="label">Your terminal agent</p>
          <ChoiceControl v-model="client" :items="CLIENTS" labelledby="handoff-client" />
          <details>
            <summary>Preview prompt</summary>
            <pre class="code-surface handoff-prompt" tabindex="0" aria-label="Continuation prompt">{{ read.prompt }}</pre>
          </details>
          <p class="pref-note">Your terminal agent uses its own permissions. The prompt gives it no authority, and no credential, approval or answer is in it.</p>
          <div class="bar">
            <UButton v-if="!taken" icon="i-lucide-hand" :disabled="!read.takeover.possible || store.busy !== null" @click="take">Take over…</UButton>
            <UButton v-if="read.ready && read.prompt" icon="i-lucide-copy" @click="copy(read.prompt, 'Continuation prompt')">Copy continuation prompt</UButton>
            <UButton color="neutral" variant="outline" icon="i-lucide-file-down" @click="save">Save context pack</UButton>
            <UButton v-if="taken" color="neutral" variant="outline" icon="i-lucide-rotate-ccw" :disabled="store.busy !== null" @click="look">Return to the dispatcher…</UButton>
          </div>
          <small v-if="!taken" class="muted">The prompt is ready to copy once the job is taken over: before that, the dispatcher may still use this checkout.</small>
        </template>
        <AppNotice v-if="returnProblem" tone="warn">{{ returnProblem }}</AppNotice>
        <div v-if="back" class="panel">
          <p>{{ back.next.step === "verify" ? `Commits up to ${back.head.slice(0, 12)} are verified by the repository's checks on the next retry, without another launch.` : "Nothing was committed: the job waits for its earlier reason again." }}</p>
          <p v-if="back.changed && back.outcome !== 'with-completion'" class="muted">Your agent left no outcome, so nothing can be delivered after verification. Ask it for the last step of the prompt, then choose Return to the dispatcher again.</p>
          <div class="bar"><UButton icon="i-lucide-check" :disabled="store.busy !== null" @click="giveBack">Return at {{ back.head.slice(0, 12) }}…</UButton></div>
        </div>
      </template>
    </div>
  </section>
</template>
