<script setup lang="ts">
/**
 * The component gallery: every shared component of the window in each of its variants, over
 * synthetic data, in both themes. A development page of the synthetic preview
 * (`preview.html?view=gallery`), never part of the packaged application. The contracts are in
 * docs/contributing/desktop-frontend.md; this page shows them.
 */
import { onMounted, ref } from "vue";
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
import StatusTag from "../components/StatusTag.vue";
import type { Label, Tone } from "../model.ts";
import { execution } from "../execution.ts";
import { jobStatus } from "../presentation.ts";
import { job } from "../test/fake.ts";

const TONES: Tone[] = ["neutral", "info", "ok", "warn", "error"];
const STATES = ["awaiting_authorization", "ready", "running", "verifying", "delivering", "completed", "blocked", "failed", "uncertain", "cancelled", "superseded"];
const labels: Label[] = STATES.map((state) => jobStatus(job({ state, pullRequest: state === "completed" ? 57 : null, cleanup: state === "completed" ? { state: "awaiting-merge" } : null })).label);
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
