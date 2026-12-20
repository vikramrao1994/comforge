<script setup lang="ts">
import IconAction from "../components/IconAction.vue";
import AppNotice from "../components/AppNotice.vue";
import { computed, ref } from "vue";
import { appearance, type Motion, setAppearance, type Theme } from "../appearance.ts";
import EventTimeline from "../components/EventTimeline.vue";
import StatusTag from "../components/StatusTag.vue";
import { runtimeLabel, shortTime, signingLabel } from "../model.ts";
import { runtimeActions } from "../presentation.ts";
import { useFeedback } from "../feedback.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DoctorResult, Prefs } from "../types.ts";
import AppUpdates from "./settings/AppUpdates.vue";
import RemoteConnections from "./settings/RemoteConnections.vue";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();
const CATEGORIES = [
  { key: "notifyApproval", label: "Approval required", note: "needs you" },
  { key: "notifyQuestion", label: "An agent asked a question", note: "needs you" },
  { key: "notifyBlocked", label: "Blocked, failed or outcome unknown", note: "needs you" },
  { key: "notifyRuntime", label: "The local dispatcher stopped unexpectedly", note: "needs you" },
  { key: "notifyDelivered", label: "A draft pull request is ready for review", note: "optional" },
  { key: "notifyFinished", label: "A job completed", note: "optional" },
  { key: "notifyUpdate", label: "An application update is available", note: "optional" },
] as const;
async function testNotification() {
  const done = await store.run("notify-test", () => bridge.notifyTest());
  if (done)
    feedback.notify({
      tone: "info",
      title: "Test notification sent",
      detail: "If nothing appeared, your system is holding it back: check its notification settings (or Focus / Do Not Disturb) for Comforge Dispatcher.",
    });
}
const state = computed(() => store.runtime?.state ?? "unknown");
const actions = computed(() => runtimeActions(state.value));
const THEMES: { label: string; value: Theme }[] = [
  { label: "Same as the system", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];
const MOTIONS: { label: string; value: Motion }[] = [
  { label: "Same as the system", value: "system" },
  { label: "Reduce motion", value: "reduce" },
];
const theme = computed({ get: () => appearance.value.theme, set: (theme: Theme) => setAppearance({ theme }) });
const motion = computed({ get: () => appearance.value.motion, set: (motion: Motion) => setAppearance({ motion }) });
const doctor = ref<DoctorResult | null>(null);
const prefs = ref<Prefs | null>(store.boot ? { ...store.boot.prefs } : null);
const extraPath = ref((store.boot?.prefs.extraPath ?? []).join("\n"));
const exit = computed(() => store.runtime?.process);
const CLOSE = [
  { label: "Ask each time", value: "ask" },
  { label: "Keep listening in the tray", value: "tray" },
  { label: "Stop after active jobs and quit", value: "drain-quit" },
];

async function runDoctor() {
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor"));
}
async function savePrefs() {
  if (!prefs.value) return;
  prefs.value.extraPath = extraPath.value
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const saved = await store.run("prefs", () => bridge.prefsSave(prefs.value as Prefs));
  if (saved && store.boot) {
    store.boot.prefs = saved;
    feedback.notify({ key: "prefs-saved", tone: "ok", title: "Preferences saved" });
  }
}
async function exportDiagnostics() {
  const done = await store.run("export", () => bridge.exportDiagnostics());
  if (done) store.notice = "The redacted diagnostics were written to the file you chose.";
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Settings</h1>
      <p class="lead">Appearance, the local runtime, notifications, updates, connections and diagnostics.</p>
    </div>
  </div>

  <section class="panel" aria-labelledby="appearance">
    <h2 id="appearance">Appearance</h2>
    <div class="grid">
      <div>
        <label for="theme">Theme</label>
        <USelect id="theme" v-model="theme" :items="THEMES" class="w-full" />
      </div>
      <div>
        <label for="motion">Motion</label>
        <USelect id="motion" v-model="motion" :items="MOTIONS" class="w-full" />
      </div>
    </div>
    <small>Applied at once, on this computer only. "Reduce motion" makes every transition immediate, whatever the system setting.</small>
  </section>

  <div class="panel">
    <div class="row">
      <div>
        <h2>Local dispatcher</h2>
        <StatusTag :label="runtimeLabel(store.runtime)" />
      </div>
      <div class="bar">
        <UButton v-if="actions.includes('pause')" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause</UButton>
        <UButton v-if="actions.includes('resume')" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume</UButton>
        <UButton v-if="actions.includes('start')" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening…</UButton>
        <UButton v-if="actions.includes('setup')" @click="store.go({ name: 'setup' })">Open setup</UButton>
      </div>
    </div>
    <p>Pause stops new jobs from being taken; running jobs continue. Closing the window while it listens asks whether to keep it in the tray. Sleep stops local execution; it is not always on.</p>
    <AppNotice v-if="exit?.phase === 'exited' && exit.ok === false" tone="warn">It did not start: {{ exit.error?.message ?? exit.error?.detail?.reason ?? "the engine refused" }}</AppNotice>
    <AppNotice v-if="state === 'crashed'" tone="error">The runtime stopped without reporting why. It is not restarted automatically. Jobs that were running are held as "outcome unknown" until you reconcile them.</AppNotice>
    <div v-if="actions.includes('drain') || actions.includes('cancel')" class="bar">
      <UButton v-if="actions.includes('drain')" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('stop', () => bridge.runtimeStop('drain'))">Stop after active jobs</UButton>
      <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="store.run('stop', () => bridge.runtimeStop('cancel'))">Stop and cancel…</UButton>
    </div>
    <AppNotice>Unattended background operation requires verified isolation (a dedicated account or a container, declared in the configuration). Otherwise this app runs attended only.</AppNotice>
  </div>

  <RemoteConnections />

  <section v-if="prefs" class="panel" aria-labelledby="notifications">
    <h2 id="notifications">Notifications</h2>
    <p class="muted">
      Shown by your system while this window is in the background. Everything also appears in Activity (the bell) and, when it needs you, in the Inbox, so a notification your system holds back is never the only sign.
      Nothing is notified while the application is not running.
    </p>
    <fieldset class="checks">
      <legend>Notify me when</legend>
      <UCheckbox v-for="c in CATEGORIES" :key="c.key" v-model="prefs[c.key]" :label="c.label" :description="c.note" class="my-1" />
    </fieldset>
    <fieldset class="checks">
      <legend>Privacy and focus</legend>
      <UCheckbox v-model="prefs.notifyDetail" label="Name the repository and issue" description="Off: “A job needs your approval”, which says nothing about the work on a locked screen. Issue text and agent output are never shown." class="my-1" />
      <UCheckbox v-model="prefs.notifyWhenFocused" label="Also notify while this window is in front" class="my-1" />
    </fieldset>
    <div class="bar">
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="savePrefs">Save preferences</UButton>
      <UButton color="neutral" variant="ghost" :disabled="store.busy !== null" @click="testNotification">Send a test notification</UButton>
    </div>
  </section>

  <div v-if="prefs" class="panel">
    <h2>Window</h2>
    <label for="close">When the window is closed while listening</label>
    <USelect id="close" v-model="prefs.closeBehavior" :items="CLOSE" class="w-full" />
    <label for="extra-path">Extra program folders (one absolute folder per line)</label>
    <UTextarea id="extra-path" v-model="extraPath" class="w-full" :rows="2" spellcheck="false" placeholder="/opt/tools/bin" />
    <small>Searched for git, gh and the agent clients, after the usual locations. Takes effect at the next start of the application.</small>
    <div class="bar"><UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="savePrefs">Save preferences</UButton></div>
  </div>

  <AppUpdates />

  <div class="panel">
    <div class="row">
      <div>
        <h2>Readiness and diagnostics</h2>
        <small>{{ doctor ? (doctor.ok ? "Last check: no failed check" : "Last check: problems found") : "Not checked in this session" }}</small>
      </div>
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !store.configured" @click="runDoctor">Run doctor</UButton>
    </div>
    <ul v-if="doctor && !doctor.ok">
      <li v-for="check in doctor.checks.filter((c) => c.status === 'fail')" :key="check.id"><strong>{{ check.id }}</strong>: {{ check.detail }}</li>
    </ul>
    <details>
      <summary>Show status, delivery, events and versions</summary>
      <dl class="facts">
        <dt>Application</dt>
        <dd>{{ store.boot?.desktop }} · {{ signingLabel(store.boot?.signing).text }} · engine {{ store.boot?.verification }}</dd>
        <dt>Engine</dt>
        <dd>dispatch {{ store.boot?.engine?.versions.dispatch }} · cli {{ store.boot?.engine?.versions.cli }} · {{ store.boot?.engine?.versions.runtime }}</dd>
        <dt>Runtime owner</dt>
        <dd>{{ exit?.pid ? `this application (process ${exit.pid})` : state === "external" ? "a process outside this application" : "none" }}</dd>
        <dt>Heartbeat</dt>
        <dd>{{ shortTime(store.runtime?.heartbeat?.at) }}</dd>
        <dt>Event cursor</dt>
        <dd><code>{{ store.cursor ?? "none" }}</code></dd>
        <dt>Configuration</dt>
        <dd><code>{{ store.config?.file }}</code> · revision <code>{{ store.config?.revision?.slice(0, 12) }}</code></dd>
        <dt>State directory</dt>
        <dd><code>{{ store.config?.stateDirectory }}</code></dd>
      </dl>
      <AppNotice v-if="store.eventGaps.length" tone="warn">
        Events are missing in what was read for {{ store.eventGaps.length }} job(s) (the engine keeps each job's last 100).
        <IconAction action="refresh" label="Read the journal again" @click="store.replayEvents()" />
      </AppNotice>
      <ul v-if="doctor">
        <li v-for="check in doctor.checks" :key="check.id"><code>{{ check.status }}</code> {{ check.id }} — {{ check.detail }}</li>
      </ul>
      <h3>Latest events</h3>
      <EventTimeline :events="store.events" :limit="30" context />
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="exportDiagnostics">Export redacted diagnostics…</UButton>
        <UButton color="neutral" variant="outline" @click="bridge.openLink('docs', '', 0)">Open the guide</UButton>
      </div>
    </details>
  </div>
</template>
