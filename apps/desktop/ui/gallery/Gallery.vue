<script setup lang="ts">
/**
 * The component gallery: every shared component of the window in each of its variants, over
 * synthetic data, in both themes. A development page of the synthetic preview
 * (`preview.html?view=gallery`), never part of the packaged application. The contracts are in
 * docs/contributing/desktop-frontend.md; this page shows them.
 */
import { computed, onMounted, ref } from "vue";
import { type ActorPresentation, jobActor, restingActor, unknownActor } from "../actors.ts";
import { auditActor, auditFlow, findingActor, guideActor, handoffOf, knowledgeActor, MOTION_CATALOGUE, ruleActor, ruleFlow, searchFlow, validationActor } from "../actorSources.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import { readBegins, readEnded } from "../motion.ts";
import "../components/flowMini.css";
import ActorHandoff from "../components/ActorHandoff.vue";
import ActorScene from "../components/ActorScene.vue";
import ActivityPanel from "../components/ActivityPanel.vue";
import CommandPalette from "../components/CommandPalette.vue";
import MarkdownView from "../components/MarkdownView.vue";
import ToastStack from "../components/ToastStack.vue";
import { useFeedback } from "../feedback.ts";
import { appearance, setAppearance } from "../appearance.ts";
import EmptyState from "../components/EmptyState.vue";
import IconAction from "../components/IconAction.vue";
import FlowStepper from "../components/FlowStepper.vue";
import { identity, presence } from "../agents.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";
import AgentIdentity from "../components/AgentIdentity.vue";
import ExecutionMap from "../components/ExecutionMap.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StateBanner from "../components/StateBanner.vue";
import StageLane from "../components/StageLane.vue";
import StatusTag from "../components/StatusTag.vue";
import type { Label, Tone } from "../model.ts";
import { execution } from "../execution.ts";
import { jobStatus } from "../presentation.ts";
import { job } from "../test/fake.ts";

const TONES: Tone[] = ["neutral", "info", "ok", "warn", "error"];
const STATES = ["awaiting_authorization", "ready", "running", "verifying", "delivering", "completed", "blocked", "failed", "uncertain", "cancelled", "superseded"];
const labels: Label[] = STATES.map((state) => jobStatus(job({ state, pullRequest: state === "completed" ? 57 : null, cleanup: state === "completed" ? { state: "awaiting-merge" } : null })).label);
// #227: who acts, as what. Every kind and role once, then one synthetic job stepped through its
// recorded states by hand, so each change of record can be seen (and is what the browser tests drive).
const question = { requestId: "q", kind: "question", state: "pending", text: "Which?", expiresAt: null } as never;
const auditRun = (over: Record<string, unknown>) => ({ runId: "run-g", mode: "quick" as const, state: "running", commit: "784acc4eb098aa", current: true, checks: [{ id: "validation.tests", state: "pass" }, { id: "docs.links", state: "running" }], ...over });
const ACTORS: { name: string; actor: ActorPresentation }[] = [
  { name: "Approval is yours", actor: jobActor(job({ state: "awaiting_authorization" }), [], { configured: "claude-code" }) },
  { name: "Queued, not launched", actor: jobActor(job({ state: "ready", authorized: true }), [], { configured: "claude-code" }) },
  { name: "Preparing", actor: jobActor(job({ state: "preparing", authorized: true })) },
  { name: "A recorded agent at work", actor: jobActor(job({ state: "running", attempts: 1, agent: "claude-code" })) },
  { name: "A launch recorded, its start not", actor: jobActor(job({ state: "running", attempts: 1, agent: "claude-code", checkpoint: "launch-recorded" })) },
  { name: "A question for you", actor: jobActor(job({ state: "running", attempts: 1, agent: "codex", intervention: question })) },
  { name: "Validation", actor: jobActor(job({ state: "verifying", attempts: 1, agent: "codex" })) },
  { name: "Delivery", actor: jobActor(job({ state: "delivering", attempts: 1, agent: "codex", pullRequest: 57 })) },
  { name: "Delivered, waits for review", actor: jobActor(job({ state: "completed", attempts: 1, agent: "codex", pullRequest: 57, cleanup: { state: "awaiting-merge" } })) },
  { name: "Blocked before launch", actor: jobActor(job({ state: "blocked", reason: "preflight-failed", attempts: 0 })) },
  { name: "Failed after attempt 2", actor: jobActor(job({ state: "failed", attempts: 2, agent: "opencode" })) },
  { name: "Validation failed", actor: jobActor(job({ state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" })) },
  { name: "Merged and cleaned up", actor: jobActor(job({ state: "completed", attempts: 1, agent: "codex", pullRequest: 57, cleanup: "cleaned" })) },
  { name: "Outcome unknown", actor: jobActor(job({ state: "uncertain", attempts: 1 })) },
  { name: "Out of date", actor: jobActor(job({ state: "running", attempts: 1, agent: "codex" }), [], { stale: true }) },
  { name: "Quick audit: fixed checks", actor: auditActor(auditRun({})) },
  { name: "Deep audit, planned", actor: auditActor(auditRun({ mode: "deep", state: "planned", checks: [{ id: "deep.investigation", state: "pending" }] })) },
  { name: "Deep audit, investigating", actor: auditActor(auditRun({ mode: "deep", client: "claude-code", checks: [{ id: "deep.investigation", state: "running" }] })) },
  { name: "A finding of a fixed check", actor: findingActor({ fingerprint: "f1", assurance: "deterministic", check: "Focused tests" }, { commit: "784acc4eb098aa" }) },
  { name: "A finding an agent reported", actor: findingActor({ fingerprint: "f2", assurance: "unverified", check: "Agent investigation" }, { commit: "784acc4eb098aa" }) },
  { name: "A rule known to run", actor: ruleActor({ id: "r1", name: "comforge.security.json", runs: true, standing: "base", stands: "On main" }) },
  { name: "A rule not shown to run", actor: ruleActor({ id: "r2", name: "comforge.architecture.json", runs: false, standing: "other", stands: "In this folder" }) },
  { name: "Knowledge: results", actor: knowledgeActor({ query: "release signing", state: "results", hits: 2, commit: "784acc4eb098aa", method: "bm25" }) },
  { name: "Knowledge: nothing found", actor: knowledgeActor({ query: "teleport", state: "empty" }) },
  { name: "Not validated", actor: validationActor({ jobId: "j", state: "blocked" }) },
  { name: "Studio's guidance", actor: guideActor({ id: "g", activity: "Choose a folder" }) },
  { name: "At rest", actor: restingActor("rest") },
  { name: "Not recorded", actor: unknownActor("u") },
];
/** One of each shape, at every size. */
const SIZED = ["A recorded agent at work", "Validation", "Queued, not launched", "Approval is yours", "Studio's guidance", "Not recorded"].map((n) => ACTORS.find((x) => x.name === n));
const STEPS = [
  { state: "ready", authorized: true },
  { state: "preparing", authorized: true },
  { state: "running", attempts: 1, agent: "claude-code" },
  { state: "verifying", attempts: 1, agent: "claude-code" },
  { state: "delivering", attempts: 1, agent: "claude-code", pullRequest: 57 },
  { state: "completed", attempts: 1, agent: "claude-code", pullRequest: 57, cleanup: { state: "awaiting-merge" } },
  { state: "failed", reason: "verification-failed", attempts: 1, agent: "claude-code" },
  { state: "running", attempts: 2, agent: "claude-code", kind: "revision", followUpOf: { root: "job-gallery", round: 1, trigger: "ci", evidence: [] } },
] as const;
/** A press is a read of the synthetic record: it begins, brings what it brings, and ends (motion.ts). */
function record(change: () => void) {
  readBegins();
  change();
  readEnded();
}
const stepAt = ref(0);
const stale = ref(false);
const stepJob = computed(() => job({ jobId: "job-gallery", ...STEPS[stepAt.value] } as never));
const stepActor = computed(() => jobActor(stepJob.value, [], { configured: "claude-code", stale: stale.value }));
// R1: handoffs as drawn, one of each status and direction.
const RECORD = { attempts: [], verifiedHead: "784acc4eb098aa" };
const flowOf = (over: Record<string, unknown>) => {
  const j = job({ jobId: "job-flow", ...over } as never);
  return handoffOf(jobActor(j, [], { configured: "claude-code" }), j, RECORD);
};
const deepRun = auditRun({ mode: "deep", checks: [{ id: "deep.investigation", state: "running" }] });
const FLOWS = [
  { name: "Planned: not launched", flow: flowOf({ state: "ready", authorized: true }) },
  { name: "Passed on to a recorded agent", flow: flowOf({ state: "running", attempts: 1, agent: "claude-code" }) },
  { name: "A launch recorded, its start not", flow: flowOf({ state: "running", attempts: 1, agent: "claude-code", checkpoint: "launch-recorded" }) },
  { name: "Passed on, the runner not recorded", flow: flowOf({ state: "running", attempts: 1, agent: null }) },
  { name: "To validation", flow: flowOf({ state: "verifying", attempts: 1, agent: "codex" }) },
  { name: "A question, to you", flow: flowOf({ state: "running", attempts: 1, agent: "codex", intervention: question }) },
  { name: "Your answer, recorded", flow: flowOf({ state: "ready", authorized: true, attempts: 1, intervention: { ...(question as object), state: "answered", answered: true } }) },
  { name: "Continued by you", flow: flowOf({ state: "blocked", attempts: 1, manual: { state: "active", takenAt: "", head: "784acc4eb098aa", returnedAt: null } }) },
  { name: "Delivered, to you", flow: flowOf({ state: "completed", attempts: 1, agent: "codex", pullRequest: 57, cleanup: { state: "awaiting-merge" } }) },
  { name: "Stopped at a launch check", flow: flowOf({ state: "blocked", reason: "preflight-failed", attempts: 0, preflight: { check: "validation-commands" } }) },
  { name: "Stopped: validation failed", flow: flowOf({ state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" }) },
  { name: "Back: failed checks, a follow-up", flow: flowOf({ state: "running", attempts: 1, agent: "opencode", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } }) },
  { name: "A rule no command was seen to run", flow: ruleFlow({ id: "r2", name: "comforge.architecture.json", runs: false, standing: "other" }, "No validation command names comforge architecture.") },
  { name: "A search's sources, to you", flow: searchFlow({ query: "release signing", state: "results", hits: 2, commit: "784acc4eb098aa" }) },
  { name: "A deep audit: launch not confirmed", flow: auditFlow(deepRun, auditActor(deepRun)) },
];
// R2: every gesture beside the others, from the handoff before it to its own, played together by one press.
const flowNamed = (name: string) => FLOWS.find((f) => f.name === name)?.flow ?? null;
const PLANNED = flowNamed("Planned: not launched");
const GESTURES = (
  [
    ["start", "Passed on to a recorded agent"],
    ["check", "To validation"],
    ["result", null],
    ["ask", "A question, to you"],
    ["answer", "Your answer, recorded"],
    ["deliver", "Delivered, to you"],
    ["stop", "Stopped at a launch check"],
    ["return", "Back: failed checks, a follow-up"],
    ["find", "A search's sources, to you"],
    ["take", "Continued by you"],
    ["hold", "A launch recorded, its start not"],
  ] as const
).map(([verb, name]) => ({ verb, after: name ? flowNamed(name) : flowOf({ state: "delivering", attempts: 1, agent: "codex", pullRequest: 57 }) }));
const played = ref(false);
/** One job round the whole loop, by the record: a launch, its start, a question, an answer, a result, a failed check, a next round. */
const LOOP = [
  { state: "preparing", authorized: true },
  { state: "running", attempts: 1, agent: "claude-code", checkpoint: "launch-recorded" },
  { state: "running", attempts: 1, agent: "claude-code" },
  { state: "running", attempts: 1, agent: "claude-code", intervention: question },
  { state: "ready", authorized: true, attempts: 1, agent: "claude-code", intervention: { ...(question as object), state: "answered", answered: true } },
  { state: "running", attempts: 2, agent: "claude-code" },
  { state: "verifying", attempts: 2, agent: "claude-code" },
  { state: "delivering", attempts: 2, agent: "claude-code", pullRequest: 57 },
  { state: "completed", attempts: 2, agent: "claude-code", pullRequest: 57, cleanup: { state: "awaiting-merge" } },
  { state: "running", attempts: 1, agent: "claude-code", kind: "revision", followUpOf: { root: "job-loop", round: 1, trigger: "ci", evidence: [] } },
] as const;
const loopAt = ref(0);
const loopJob = computed(() => job({ jobId: "job-loop", ...LOOP[loopAt.value] } as never));
const loopActor = computed(() => jobActor(loopJob.value, [], { configured: "claude-code" }));
const loopFlow = computed(() => handoffOf(loopActor.value, loopJob.value, RECORD));
const LANE = [
  { id: "authorization", short: "Approval", icon: "i-lucide-shield-check", state: "done", status: "Recorded" },
  { id: "agent", short: "Agent", icon: "i-lucide-bot", state: "pending", status: "Stage" },
  { id: "verification", short: "Validate", icon: "i-lucide-check-check", state: "pending", status: "Stage" },
  { id: "delivery", short: "Delivery", icon: "i-lucide-git-pull-request", state: "pending", status: "Stage" },
  { id: "review", short: "Review", icon: "i-lucide-user-check", state: "pending", status: "Stage" },
];
const STAGE_OF: Record<string, string> = { ready: "authorization", preparing: "agent", running: "agent", verifying: "verification", delivering: "delivery", completed: "review", failed: "verification" };
const stepStage = computed(() => STAGE_OF[STEPS[stepAt.value]?.state ?? ""] ?? "agent");
const stepHandoff = computed(() => handoffOf(stepActor.value, stepJob.value, RECORD));
// #201, R8: the avatar family (identity) and the observed states (each in words).
const RUNNERS = ["claude-code", "codex", "opencode", "my-runner", null] as const;
const AGENT_STATES = [
  presence(job({ state: "awaiting_authorization" }), [], { configured: "claude-code" }),
  presence(job({ state: "ready", authorized: true, agent: "codex" })),
  presence(job({ state: "running", authorized: true, attempts: 1, agent: "codex" })),
  presence(job({ state: "running", authorized: true, attempts: 1, agent: "claude-code", intervention: { requestId: "q", kind: "question", state: "pending", text: "Which?", expiresAt: null } as never })),
  presence(job({ state: "blocked", reason: "preflight-failed", attempts: 0 }), [], { configured: "claude-code" }),
  presence(job({ state: "verifying", authorized: true, attempts: 1, agent: "opencode" })),
  presence(job({ state: "completed", authorized: true, attempts: 1, agent: "claude-code" })),
  presence(job({ state: "failed", authorized: true, attempts: 1, agent: "codex" })),
  presence(job({ state: "running", authorized: true, attempts: 1, agent: "codex" }), [], { stale: true }),
  presence(job({ state: "teleporting", agent: "my-runner" })),
];
const runs = [
  { name: "Awaiting approval", run: execution(job(), [], null) },
  { name: "Verification failed", run: execution(job({ state: "failed", reason: "verification-failed", authorized: true, attempts: 1 }), [{ eventId: "g:6", jobId: job().jobId, sequence: 6, at: "2026-12-18T10:20:00.000Z", type: "transition", repository: "example/widgets", ticket: "WIDGET-42", from: "verifying", to: "failed", reasonCode: "verification-failed" }], null) },
  {
    name: "Retried with another agent (map)",
    run: execution(job({ state: "running", authorized: true, attempts: 2, agent: "codex" }), [], {
      attempts: [
        { n: 1, agent: "claude-code", phase: "exited", startedAt: "2026-12-18T10:01:00.000Z", endedAt: "2026-12-18T10:30:00.000Z", exit: { code: null, timedOut: true } },
        { n: 2, agent: "codex", phase: "running", startedAt: "2026-12-18T10:31:00.000Z", endedAt: null },
      ],
    }),
  },
  { name: "Pull request open, checks pending", run: execution(job({ state: "completed", authorized: true, attempts: 1, pullRequest: 57, cleanup: { state: "awaiting-merge" }, ci: { state: "pending", verdict: "pending", complete: false, requiredKnown: true, head: "c0ffee".padEnd(40, "0"), checkedAt: "2026-12-18T11:00:00.000Z", actionable: [], infrastructure: [] } }), [], { pullRequest: 57, delivery: { result: "complete" } }) },
];
const feedback = useFeedback();
const palette = ref(false);
const SAMPLE = "## Objective\n\nRetry the importer **once** on a `429`, then stop.\n\n- [ ] A test reproduces the failure\n- [x] Logged with its *request id*\n\n> Quoted repository text stays text.\n\nA [link](https://example.invalid) is words and an address, never followed. <img src=x onerror=alert(1)> stays text.\n\n```sh\nbun test --isolate\n```";
const at = (m: number) => `2026-12-18T10:${String(m).padStart(2, "0")}:00.000Z`;
function seed() {
  feedback.clearToasts();
  feedback.notify({ tone: "ok", sticky: true, title: "Published as #57", detail: "Read back from GitHub. It is not authorized." });
  feedback.notify({ op: "g-pending", tone: "info", pending: true, title: "Attaching 2 file(s)…", detail: "Each file is stored, then the manifest is posted." });
  feedback.notify({ key: "g-coalesced", tone: "warn", sticky: true, title: "Approval required · 3 jobs", detail: "Open the inbox to see them.", action: { label: "Open", target: { name: "inbox" } } });
  feedback.notify({ key: "g-coalesced", tone: "warn", sticky: true, title: "Approval required · 3 jobs", detail: "Open the inbox to see them.", action: { label: "Open", target: { name: "inbox" } } });
  feedback.notify({ tone: "error", title: "Publication outcome unknown", detail: "It is not sent again. Check what GitHub has.", action: { label: "Open", target: { name: "new" } } });
  feedback.record([
    { id: "g1", at: at(9), tone: "warn", kind: "action", title: "Approval required", detail: "example/widgets · WIDGET-42", target: { name: "inbox" }, source: "record" },
    { id: "g2", at: at(8), tone: "error", kind: "action", title: "Blocked", detail: "example/widgets · WIDGET-18", target: { name: "inbox" }, source: "record" },
    { id: "g3", at: at(7), tone: "ok", kind: "info", title: "Published as #57", detail: "example/widgets · WIDGET-57", target: null, source: "window" },
    { id: "g4", at: at(6), tone: "ok", kind: "info", title: "Completed", detail: "example/widgets · WIDGET-40", target: { name: "jobs" }, source: "record" },
  ]);
  feedback.markRead(["g4"]);
}
onMounted(seed);
const live = ref<Label>({ text: "Running", tone: "info" });
const cycle = () => {
  const order: Label[] = [
    { text: "Running", tone: "info" },
    { text: "Verifying", tone: "info" },
    { text: "Delivering", tone: "info" },
    { text: "Pull request open · awaiting review", tone: "neutral" },
  ];
  live.value = order[(order.findIndex((l) => l.text === live.value.text) + 1) % order.length] as Label;
};
</script>

<template>
  <UApp :toaster="null">
    <!-- On the workspace sheet, as every screen of the window is (contrast is measured there). -->
    <div class="shell gallery-shell"><div class="content">
    <main class="page" aria-labelledby="gallery">
      <div class="page-head">
        <div>
          <h1 id="gallery" tabindex="-1">Component gallery</h1>
          <p class="lead">The window's shared components and their variants, over synthetic data. Development only.</p>
        </div>
        <div class="bar">
          <UButton color="neutral" variant="outline" @click="setAppearance({ theme: appearance.theme === 'dark' ? 'light' : 'dark' })">Theme: {{ appearance.theme }}</UButton>
          <UButton color="neutral" variant="outline" @click="setAppearance({ motion: appearance.motion === 'reduce' ? 'system' : 'reduce' })">Motion: {{ appearance.motion }}</UButton>
        </div>
      </div>

      <section aria-labelledby="g-workspace" class="panel">
        <h2 id="g-workspace">Workspace: feedback, activity, palette</h2>
        <p class="muted">Toasts (bottom right): ok, a pending operation, a coalesced repeat (×2), and an error that never times out. Activity: unread entries are heavier; "needs you" marks an action.</p>
        <div class="bar">
          <UButton color="neutral" variant="outline" icon="i-lucide-bell" @click="feedback.panelOpen = true">Open activity ({{ feedback.unread }} unread)</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-search" @click="palette = true">Open the command palette</UButton>
          <UButton color="neutral" variant="ghost" @click="seed">Show the toasts again</UButton>
        </div>
        <h3>Markdown preview (escaped, nothing loads or links)</h3>
        <div class="review-body"><MarkdownView :source="SAMPLE" label="Sample" /></div>
      </section>

      <section aria-labelledby="g-actions" class="panel">
        <h2 id="g-actions">Actions: an icon and a verb, one primary per region</h2>
        <div class="bar">
          <UButton icon="i-lucide-plus">New spec</UButton>
          <UButton icon="i-lucide-play">Start listening</UButton>
          <UButton icon="i-lucide-shield-check">Review approval</UButton>
          <UButton icon="i-lucide-message-circle-question">Answer</UButton>
          <UButton icon="i-lucide-triangle-alert">Resolve</UButton>
          <UButton icon="i-lucide-rotate-ccw">Retry</UButton>
          <UButton icon="i-lucide-git-pull-request">Open PR</UButton>
          <UButton icon="i-lucide-download">Download</UButton>
        </div>
        <div class="bar">
          <UButton color="neutral" variant="outline" icon="i-lucide-pause">Pause listening</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw">Check for updates</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-shield-check">Review permissions</UButton>
          <UButton color="neutral" variant="ghost" icon="i-lucide-github">GitHub</UButton>
          <UButton color="error" variant="outline" icon="i-lucide-circle-stop">Cancel job</UButton>
          <UButton color="error" variant="outline" icon="i-lucide-trash-2">Remove route</UButton>
          <UButton icon="i-lucide-save" disabled>Save</UButton>
          <UButton icon="i-lucide-upload" loading>Publish</UButton>
        </div>
        <small>Every button is the shared chip with a leading glyph and a short verb; no label ends in an ellipsis. A button that changes something still asks in a system dialog first; the label does not have to say so. Destructive actions are red and name what they end.</small>
      </section>

      <section aria-labelledby="g-icons" class="panel">
        <h2 id="g-icons">Icon buttons: one glyph per action, named for assistive technology</h2>
        <div class="bar">
          <IconAction action="inspect" label="Inspect the record" />
          <IconAction action="open-external" label="Open issue #42 on GitHub" />
          <IconAction action="refresh" label="Read the journal again" />
          <IconAction action="delete" label="Remove command 1" />
          <IconAction action="refresh" label="Reading…" pending />
          <IconAction action="delete" label="Remove (unavailable)" disabled />
        </div>
        <small>Row actions only, never a region's primary action. Hover shows the name; pending keeps focus.</small>
      </section>

      <section aria-labelledby="g-status" class="panel">
        <h2 id="g-status">Status tags: a glyph and words, never colour alone</h2>
        <div class="bar"><StatusTag v-for="tone in TONES" :key="tone" :label="{ text: tone, tone }" /></div>
        <div class="bar"><StatusTag v-for="label in labels" :key="label.text" :label="label" /></div>
        <div class="bar">
          <StatusTag :label="live" />
          <UButton color="neutral" variant="outline" size="sm" @click="cycle">Record the next state</UButton>
          <small>Changes in place (the website's <code>state</code> transition) only when its words change.</small>
        </div>
      </section>

      <section aria-labelledby="g-banners">
        <h2 id="g-banners">State banners: what, why, next, one action</h2>
        <div class="grid">
          <StateBanner tone="warn" headline="Waiting for your approval." next="Review its scope and authorize it, or leave it."><template #actions><UButton icon="i-lucide-shield-check">Review approval</UButton></template></StateBanner>
          <StateBanner tone="error" headline="Stopped before it could continue." why="A check before launch failed, so no agent was started." next="Fix what the findings name, then retry." code="preflight-failed"><template #actions><UButton icon="i-lucide-rotate-ccw">Retry</UButton></template></StateBanner>
          <StateBanner tone="error" headline="The outcome of the last step is unknown." why="Delivery stopped part-way and its outcome is not known." next="Reconcile the job to read back what actually happened." code="delivery-incomplete"><template #actions><UButton icon="i-lucide-list-restart">Reconcile</UButton></template></StateBanner>
          <StateBanner tone="info" headline="Answer sent. Waiting for the dispatcher to record it." why="It is not sent again." />
          <StateBanner tone="ok" headline="Completed and cleaned up." />
          <StateBanner tone="neutral" headline="This job cannot be authorized now." why="It is no longer waiting for an approval." />
        </div>
      </section>

      <section aria-labelledby="g-rows">
        <h2 id="g-rows">Rows, empty and loading</h2>
        <div class="rows">
          <div class="job-row">
            <div class="who"><span class="ref">#42 WIDGET-42</span><small>example/widgets</small></div>
            <div class="what">Waiting for your approval.</div>
            <div class="end"><StatusTag :label="{ text: 'Approval required', tone: 'warn' }" /><UButton icon="i-lucide-shield-check">Review approval</UButton></div>
          </div>
          <div class="job-row" data-selected>
            <div class="who"><span class="ref">#41 WIDGET-41</span><small>example/widgets</small></div>
            <div class="what">The agent is working. (the row last opened)</div>
            <div class="end"><StatusTag :label="{ text: 'Running', tone: 'info' }" /></div>
          </div>
        </div>
        <div class="grid mt-3">
          <div class="rows"><EmptyState title="Nothing needs you" body="Approvals, questions and stopped jobs appear here." /></div>
          <div class="rows"><EmptyState title="Not known right now" body="The queue could not be read since the last successful read. This is not shown as empty." icon="i-lucide-triangle-alert" /></div>
        </div>
        <SkeletonRows class="mt-3" :rows="2" />
      </section>

      <section aria-labelledby="g-agents" class="panel">
        <h2 id="g-agents">Agent identity</h2>
        <p class="muted">One silhouette; the accent is the runner's identity, the badge and the words its recorded state. Lit eyes only for observed activity. Sizes 24, 32, 44, 64.</p>
        <div class="bar">
          <template v-for="r in RUNNERS" :key="String(r)">
            <AgentAvatar v-for="size in [24, 32, 44, 64] as const" :key="size" :identity="identity(r)" :size="size" :label="`${identity(r).name}, ${size} pixels`" />
          </template>
        </div>
        <ul class="flow-jobs">
          <li v-for="(p, i) in AGENT_STATES" :key="i"><AgentIdentity :presence="p" :size="32" detail /></li>
        </ul>
      </section>

      <section aria-labelledby="g-actors" class="panel">
        <h2 id="g-actors">Actors</h2>
        <p class="muted">Who acts, as what, holding what (issue #227). Only a recorded coding agent has a face; this computer's checks, the dispatcher, Studio's guidance and you are tiles of their own shape. Synthetic records.</p>
        <div class="bar">
          <template v-for="a in SIZED" :key="a?.name">
            <ActorAvatar v-for="size in [18, 24, 32, 44, 64] as const" :key="size" :actor="a!.actor" :size="size" :label="`${a!.name}, ${size} pixels`" />
          </template>
        </div>
        <ul class="actor-gallery">
          <li v-for="a in ACTORS" :key="a.name"><small class="eyebrow">{{ a.name }}</small><ActorScene :actor="a.actor" tag /></li>
        </ul>
        <h3 id="g-flows">Handoffs</h3>
        <p class="muted">Who passed what to whom: at the receiver when it was passed on, before a named boundary when it was stopped, at the source when it is only planned. Nothing here moves: each is as a first look finds it.</p>
        <ul class="actor-gallery">
          <li v-for="f in FLOWS" :key="f.name"><small class="eyebrow">{{ f.name }}</small><ActorHandoff v-if="f.flow" :handoff="f.flow" :size="32" /></li>
        </ul>
        <h3 id="g-gestures">Gestures, side by side</h3>
        <p class="muted">Each from the plan before it to its own record, all by one press. What is drawn when they rest says the same; with less motion that is all there is.</p>
        <div class="bar"><UButton size="sm" color="neutral" variant="outline" data-gestures="play" @click="record(() => { played = !played; })">{{ played ? "Back to the plan" : "Play every gesture" }}</UButton></div>
        <ul class="actor-gallery" data-wide aria-labelledby="g-gestures">
          <li v-for="g in GESTURES" :key="g.verb" :data-gesture="g.verb"><small class="eyebrow">{{ g.verb }}</small><ActorHandoff v-if="PLANNED && g.after" :handoff="played ? g.after : PLANNED" :size="44" /></li>
        </ul>
        <h3 id="g-loop">One job round the loop</h3>
        <div class="bar">
          <UButton size="sm" color="neutral" variant="outline" data-loop="next" @click="record(() => { loopAt = (loopAt + 1) % LOOP.length; })">Next record of the loop</UButton>
          <small class="muted">{{ loopAt + 1 }} of {{ LOOP.length }}: {{ LOOP[loopAt]?.state }}</small>
        </div>
        <ActorScene id="g-loop-scene" :actor="loopActor" :handoff="loopFlow" tag />
        <h3 id="g-actor-steps">One job, record by record</h3>
        <p class="muted">Each press is one recorded change. Reading the same record again, or an out-of-date read, moves nothing.</p>
        <div class="bar" role="group" aria-labelledby="g-actor-steps">
          <UButton size="sm" color="neutral" variant="outline" data-step="previous" :aria-disabled="stepAt === 0 || undefined" @click="record(() => { stepAt = Math.max(0, stepAt - 1); })">Previous record</UButton>
          <UButton size="sm" color="neutral" variant="outline" data-step="next" :aria-disabled="stepAt === STEPS.length - 1 || undefined" @click="record(() => { stepAt = Math.min(STEPS.length - 1, stepAt + 1); })">Next record</UButton>
          <UButton size="sm" color="neutral" variant="outline" data-step="same" @click="record(() => { stepAt = Number(stepAt); })">Read the same again</UButton>
          <UButton size="sm" color="neutral" variant="outline" data-step="stale" :aria-pressed="stale" @click="stale = !stale">Out-of-date read</UButton>
          <small class="muted" data-step-at>{{ stepAt + 1 }} of {{ STEPS.length }}: {{ STEPS[stepAt]?.state }}</small>
        </div>
        <ActorScene id="g-actor-scene" :actor="stepActor" :handoff="stepHandoff" :size="64" tag />
        <StageLane id="g-actor-lane" class="mt-3" :items="LANE" :selected="stepStage" :at="stepStage" label="Where the synthetic job is" id-prefix="g-lane" panel-id="g-actor-scene" />
        <details>
          <summary>The motion catalogue</summary>
          <table class="actor-catalogue">
            <thead><tr><th>Change of record</th><th>Shown</th><th>Duration</th><th>With reduced motion</th></tr></thead>
            <tbody><tr v-for="m in MOTION_CATALOGUE" :key="m.change"><td>{{ m.change }}</td><td>{{ m.shows }}</td><td>{{ m.motion.ms }} ms</td><td>{{ m.reduced }}</td></tr></tbody>
          </table>
        </details>
      </section>

      <section aria-labelledby="g-rail" class="panel">
        <h2 id="g-rail">Execution map and evidence packets</h2>
        <div v-for="r in runs" :key="r.name" class="group-block">
          <h3 class="mb-2">{{ r.name }}</h3>
          <ExecutionMap :execution="r.run" :pull-request="57" />
        </div>
        <div class="bar">
          <span class="packet" data-bound>digest <b>{{ "a".repeat(64) }}</b></span>
          <span class="packet">pull request <b>#57</b></span>
          <span class="packet">verified head <b>{{ "c0ffee".padEnd(40, "0") }}</b></span>
        </div>
      </section>

      <section aria-labelledby="g-steps" class="panel">
        <h2 id="g-steps">Steppers</h2>
        <FlowStepper label="Setup stages" :steps="[{ name: 'GitHub', state: 'done' }, { name: 'Repository', state: 'done' }, { name: 'Agent', state: 'current' }, { name: 'Readiness', state: 'todo' }, { name: 'Start', state: 'todo' }]" />
        <div class="mt-3" /><FlowStepper label="Policy edit stages" :steps="[{ name: 'Edit', state: 'done' }, { name: 'Review', state: 'current' }, { name: 'Confirm', state: 'todo' }, { name: 'Written locally', state: 'todo' }, { name: 'On the base branch', state: 'todo' }]" />
      </section>

      <section aria-labelledby="g-code" class="panel">
        <h2 id="g-code">Code and output</h2>
        <pre class="code-surface">$ comforge verify WIDGET-42
PASS  validation (3 commands)</pre>
      </section>
    </main>
    </div></div>
    <ToastStack />
    <ActivityPanel />
    <CommandPalette :open="palette" @close="palette = false" />
  </UApp>
</template>

<style scoped>
/* A sheet of every component: the shell grows with its content instead of scrolling inside one window. */
.gallery-shell { height: auto; min-height: 100vh; }
.gallery-shell .content { display: block; overflow: visible; }
</style>
