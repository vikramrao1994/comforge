<script setup lang="ts">
/**
 * Settings (issues #201, #206): five tabs of grouped preference rows instead of one long form.
 * General (the local dispatcher, appearance, the window), Dispatcher (limits for every
 * repository), Notifications (what needs you, then what is optional, then privacy), Updates, and
 * Advanced (readiness, program folders, event targets, versions and paths, the last crash). A
 * preference is saved by the native side when it changes, and the control shows what was saved;
 * the dispatcher's configuration changes only through the limits and the event targets, each with
 * its own reviewed, confirmed save.
 */
import { computed, nextTick, ref } from "vue";
import { appearance, type Motion, setAppearance, type Theme } from "../appearance.ts";
import AppNotice from "../components/AppNotice.vue";
import ChoiceControl from "../components/ChoiceControl.vue";
import EventTimeline from "../components/EventTimeline.vue";
import IconAction from "../components/IconAction.vue";
import PreferenceRow from "../components/PreferenceRow.vue";
import StatusTag from "../components/StatusTag.vue";
import { useFeedback } from "../feedback.ts";
import { crashText, runtimeLabel, shortTime, signingLabel } from "../model.ts";
import { runtimeActions } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DoctorResult, Prefs } from "../types.ts";
import AppUpdates from "./settings/AppUpdates.vue";
import DispatcherLimits from "./settings/DispatcherLimits.vue";
import RemoteConnections from "./settings/RemoteConnections.vue";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();

const TABS = [
  { value: "general", label: "General" },
  // Issue #206: the dispatcher-wide limits, which 0.1.5 showed inside a repository's permissions.
  { value: "dispatcher", label: "Dispatcher" },
  { value: "notifications", label: "Notifications" },
  { value: "updates", label: "Updates" },
  { value: "advanced", label: "Advanced" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const tab = ref<Tab>(TABS.some((t) => t.value === store.route.query) ? (store.route.query as Tab) : "general");
async function onTabKey(event: KeyboardEvent) {
  const at = TABS.findIndex((t) => t.value === tab.value);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  tab.value = TABS[(to + TABS.length) % TABS.length]?.value ?? tab.value;
  await nextTick();
  document.getElementById(`settings-tab-${tab.value}`)?.focus();
}

// ── Preferences: saved by the native side one change at a time ───────────────────────────
const prefs = computed<Prefs | null>(() => store.boot?.prefs ?? null);
const saving = ref<keyof Prefs | null>(null);
async function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): Promise<boolean> {
  if (!store.boot || saving.value) return false;
  saving.value = key;
  try {
    store.boot.prefs = await bridge.prefsSave({ ...store.boot.prefs, [key]: value });
    return true;
  } catch (error) {
    store.fail(error);
    feedback.notify({ tone: "error", title: "The preference was not saved", detail: "It is shown as it was. Try again; if it repeats, export diagnostics from Advanced." });
    return false;
  } finally {
    saving.value = null;
  }
}

const ATTENTION = [
  { key: "notifyApproval", label: "Approval required", description: "A job waits for your authorization." },
  { key: "notifyQuestion", label: "An agent asked a question", description: "The agent waits for your answer." },
  { key: "notifyBlocked", label: "Blocked, failed or outcome unknown", description: "A job stopped and needs a decision." },
  { key: "notifyRuntime", label: "The local dispatcher stopped unexpectedly", description: "It is not restarted by itself." },
] as const;
const OPTIONAL = [
  { key: "notifyDelivered", label: "A pull request is ready for review" },
  { key: "notifyFinished", label: "A job completed" },
  { key: "notifyUpdate", label: "An application update is available" },
] as const;
async function testNotification() {
  const done = await store.run("notify-test", () => bridge.notifyTest());
  if (done)
    feedback.notify({
      tone: "info",
      title: "Test notification sent",
      detail: "If nothing appeared, your system is holding it back: check its notification settings (or Focus / Do Not Disturb) for Comforge Studio.",
    });
}

// ── General ──────────────────────────────────────────────────────────────────────────────
const state = computed(() => store.runtime?.state ?? "unknown");
const actions = computed(() => runtimeActions(state.value));
const exit = computed(() => store.runtime?.process);
const THEMES: { label: string; value: Theme }[] = [
  { label: "System", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];
const theme = computed({ get: () => appearance.value.theme, set: (theme: Theme) => setAppearance({ theme }) });
const reduceMotion = computed({
  get: () => appearance.value.motion === "reduce",
  set: (on: boolean) => setAppearance({ motion: (on ? "reduce" : "system") as Motion }),
});
const CLOSE: { label: string; value: Prefs["closeBehavior"] }[] = [
  { label: "Ask", value: "ask" },
  { label: "Keep in the tray", value: "tray" },
  { label: "Stop and quit", value: "drain-quit" },
];

// ── Advanced ─────────────────────────────────────────────────────────────────────────────
const doctor = ref<DoctorResult | null>(null);
const extraPath = ref((store.boot?.prefs.extraPath ?? []).join("\n"));
const pathChanged = computed(() => extraPath.value.trim() !== (store.boot?.prefs.extraPath ?? []).join("\n").trim());
async function runDoctor() {
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor"));
}
async function savePath() {
  const lines = extraPath.value
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (await setPref("extraPath", lines)) feedback.notify({ key: "prefs-saved", tone: "ok", title: "Program folders saved", detail: "Used from the next start of the application." });
}
async function exportDiagnostics() {
  const done = await store.run("export", () => bridge.exportDiagnostics());
  if (done) store.notice = "The redacted diagnostics were written to the file you chose.";
}
const crash = computed(() => store.boot?.lastCrash ?? null);
// A tab chosen anew: its panel rises in; the old one leaves at once (#201, R15).
const leaveAtOnce = (_el: Element, done: () => void) => done();
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Settings</h1>
      <p class="lead">This computer's preferences. A repository's own are under Repositories.</p>
    </div>
  </div>

  <div class="tabs" role="tablist" aria-label="Settings" @keydown="onTabKey">
    <UButton
      v-for="t in TABS"
      :id="`settings-tab-${t.value}`"
      :key="t.value"
      color="neutral"
      variant="ghost"
      role="tab"
      :aria-selected="tab === t.value"
      :aria-controls="`settings-panel-${t.value}`"
      :tabindex="tab === t.value ? 0 : -1"
      @click="tab = t.value"
    >
      {{ t.label }}
    </UButton>
  </div>

  <Transition name="panel" @leave="leaveAtOnce">
  <div v-if="tab === 'general'" id="settings-panel-general" role="tabpanel" aria-labelledby="settings-tab-general">
    <section class="pref-section" aria-labelledby="runtime-heading">
      <h2 id="runtime-heading" class="pref-heading">Local dispatcher</h2>
      <div class="pref-group">
        <PreferenceRow label="State" :description="state === 'external' ? 'Started outside this application: shown here, not controlled.' : state === 'unverified' ? 'A recent heartbeat from a process this computer cannot check (another host or user): not started here until it is stale.' : 'Pause stops new jobs; running jobs continue.'">
          <StatusTag :label="runtimeLabel(store.runtime)" />
          <UButton v-if="actions.includes('pause')" size="sm" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause</UButton>
          <UButton v-if="actions.includes('resume')" size="sm" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume</UButton>
          <UButton v-if="actions.includes('start')" size="sm" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening</UButton>
          <UButton v-if="actions.includes('setup')" size="sm" @click="store.go({ name: 'setup' })" icon="i-lucide-wrench">Open setup</UButton>
        </PreferenceRow>
        <PreferenceRow v-if="actions.includes('drain') || actions.includes('cancel')" label="Stop" description="After the active jobs, or now with every running job cancelled.">
          <UButton v-if="actions.includes('drain')" size="sm" color="neutral" variant="outline" :disabled="store.busy !== null" @click="store.run('stop', () => bridge.runtimeStop('drain'))">Stop after active jobs</UButton>
          <UButton size="sm" color="error" variant="outline" :disabled="store.busy !== null" @click="store.run('stop', () => bridge.runtimeStop('cancel'))">Stop and cancel</UButton>
        </PreferenceRow>
        <PreferenceRow v-if="prefs" v-slot="{ labelledby }" label="When the window closes while listening">
          <ChoiceControl :model-value="prefs.closeBehavior" :items="CLOSE" :labelledby="labelledby" @update:model-value="setPref('closeBehavior', $event)" />
        </PreferenceRow>
      </div>
      <AppNotice v-if="exit?.phase === 'exited' && exit.ok === false" tone="warn">It did not start: {{ exit.error?.message ?? exit.error?.detail?.reason ?? "the engine refused" }}</AppNotice>
      <AppNotice v-if="state === 'crashed'" tone="error">The runtime stopped without reporting why. It is not restarted automatically. Jobs that were running are held as "outcome unknown" until you reconcile them.</AppNotice>
      <p class="pref-note">Sleep stops local execution. Unattended operation requires verified isolation (a dedicated account or a container, declared in the configuration); otherwise this application runs attended only.</p>
    </section>

    <section class="pref-section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading" class="pref-heading">Appearance</h2>
      <div class="pref-group">
        <PreferenceRow v-slot="{ labelledby }" label="Theme">
          <ChoiceControl v-model="theme" :items="THEMES" :labelledby="labelledby" />
        </PreferenceRow>
        <PreferenceRow v-model="reduceMotion" label="Reduce motion" description="Every transition is immediate, whatever the system setting. Off follows the system." />
      </div>
    </section>
  </div>

  <div v-else-if="tab === 'notifications'" id="settings-panel-notifications" role="tabpanel" aria-labelledby="settings-tab-notifications">
    <template v-if="prefs">
      <section class="pref-section" aria-labelledby="attention-heading">
        <h2 id="attention-heading" class="pref-heading">Needs you</h2>
        <div class="pref-group">
          <PreferenceRow
            v-for="c in ATTENTION"
            :key="c.key"
            :label="c.label"
            :description="c.description"
            :model-value="prefs[c.key]"
            :busy="saving === c.key"
            :disabled="saving !== null && saving !== c.key"
            @update:model-value="setPref(c.key, $event)"
          />
        </div>
      </section>
      <section class="pref-section" aria-labelledby="optional-heading">
        <h2 id="optional-heading" class="pref-heading">Optional</h2>
        <div class="pref-group">
          <PreferenceRow
            v-for="c in OPTIONAL"
            :key="c.key"
            :label="c.label"
            :model-value="prefs[c.key]"
            :busy="saving === c.key"
            :disabled="saving !== null && saving !== c.key"
            @update:model-value="setPref(c.key, $event)"
          />
        </div>
      </section>
      <section class="pref-section" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading" class="pref-heading">Privacy and focus</h2>
        <div class="pref-group">
          <PreferenceRow
            label="Name the repository and issue"
            description="Off: “A job needs your approval”, which says nothing about the work on a locked screen. Issue text and agent output are never shown."
            :model-value="prefs.notifyDetail"
            :busy="saving === 'notifyDetail'"
            :disabled="saving !== null && saving !== 'notifyDetail'"
            @update:model-value="setPref('notifyDetail', $event)"
          />
          <PreferenceRow
            label="Also notify while this window is in front"
            :model-value="prefs.notifyWhenFocused"
            :busy="saving === 'notifyWhenFocused'"
            :disabled="saving !== null && saving !== 'notifyWhenFocused'"
            @update:model-value="setPref('notifyWhenFocused', $event)"
          />
          <PreferenceRow label="Test" description="Shows one notification now, as your system allows it.">
            <UButton size="sm" color="neutral" variant="outline" :disabled="store.busy !== null" @click="testNotification" icon="i-lucide-bell-ring">Send a test notification</UButton>
          </PreferenceRow>
        </div>
      </section>
      <p class="pref-note">Everything also appears in Activity (the bell) and, when it needs you, in Overview: a notification your system holds back is never the only sign. Nothing is notified while the application is not running.</p>
    </template>
  </div>

  <div v-else-if="tab === 'dispatcher'" id="settings-panel-dispatcher" role="tabpanel" aria-labelledby="settings-tab-dispatcher">
    <DispatcherLimits />
  </div>
  <div v-else-if="tab === 'updates'" id="settings-panel-updates" role="tabpanel" aria-labelledby="settings-tab-updates">
    <AppUpdates />
  </div>

  <div v-else id="settings-panel-advanced" role="tabpanel" aria-labelledby="settings-tab-advanced">
    <AppNotice v-if="crash" tone="warn">
      The last run stopped unexpectedly<template v-if="crash.at"> at {{ shortTime(crash.at) }}</template><template v-if="crash.version"> (version {{ crash.version }})</template>: {{ crashText(crash.category) }}<template v-if="crash.location"> · <code>{{ crash.location }}</code></template>. Only this is recorded: no message, path or data from your repositories.
    </AppNotice>
    <section class="pref-section" aria-labelledby="readiness-heading">
      <h2 id="readiness-heading" class="pref-heading">Readiness and diagnostics</h2>
      <div class="pref-group">
        <PreferenceRow label="Doctor" :description="doctor ? (doctor.ok ? 'Last check: no failed check.' : 'Last check: problems found.') : 'Not checked in this session.'">
          <UButton size="sm" color="neutral" variant="outline" :disabled="store.busy !== null || !store.configured" @click="runDoctor" icon="i-lucide-stethoscope">Run doctor</UButton>
        </PreferenceRow>
        <PreferenceRow label="Diagnostics" description="A redacted file for a bug report: no secret, issue text or agent output.">
          <UButton size="sm" color="neutral" variant="outline" :disabled="store.busy !== null" @click="exportDiagnostics" icon="i-lucide-file-down">Export redacted diagnostics</UButton>
        </PreferenceRow>
        <PreferenceRow label="Guide" description="How the application works, and what each state means.">
          <UButton size="sm" color="neutral" variant="ghost" @click="bridge.openLink('docs', '', 0)" icon="i-lucide-life-buoy">Open the guide</UButton>
        </PreferenceRow>
      </div>
      <ul v-if="doctor && !doctor.ok">
        <li v-for="check in doctor.checks.filter((c) => c.status === 'fail')" :key="check.id"><strong>{{ check.id }}</strong>: {{ check.detail }}</li>
      </ul>
    </section>

    <section class="pref-section" aria-labelledby="programs-heading">
      <h2 id="programs-heading" class="pref-heading">Programs</h2>
      <div class="pref-group">
        <div class="pref-row pref-stack">
          <div class="pref-text">
            <label for="extra-path" class="pref-label">Extra program folders</label>
            <span id="extra-path-help" class="pref-description">One absolute folder per line. Searched for git, gh and the agent clients after the usual locations, from the next start.</span>
          </div>
          <div class="pref-control">
            <UTextarea id="extra-path" v-model="extraPath" class="w-full" :rows="2" spellcheck="false" placeholder="/opt/tools/bin" aria-describedby="extra-path-help" />
            <UButton size="sm" color="neutral" variant="outline" :disabled="!pathChanged || saving !== null" @click="savePath" icon="i-lucide-save">Save</UButton>
          </div>
        </div>
      </div>
    </section>

    <section class="pref-section" aria-labelledby="targets-heading">
      <h2 id="targets-heading" class="pref-heading">Event targets</h2>
      <RemoteConnections />
    </section>

    <details class="pref-section">
      <summary>Versions, paths and recent events</summary>
      <dl class="facts">
        <dt>Application</dt>
        <dd>Comforge Studio {{ store.boot?.desktop }} · {{ signingLabel(store.boot?.signing).text }} · engine {{ store.boot?.verification }}</dd>
        <dt>Engine</dt>
        <dd>dispatch {{ store.boot?.engine?.versions.dispatch }} · cli {{ store.boot?.engine?.versions.cli }} · {{ store.boot?.engine?.versions.runtime }}</dd>
        <dt>Runtime owner</dt>
        <dd>{{ exit?.pid ? `this application (process ${exit.pid})` : state === "external" ? "a process outside this application" : "none" }}</dd>
        <dt>Heartbeat</dt>
        <dd>{{ shortTime(store.runtime?.heartbeat?.at) }}</dd>
        <dt>Last read</dt>
        <dd>{{ shortTime(store.lastRefreshed) }}<template v-if="store.stale"> · the last refresh failed</template></dd>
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
    </details>
  </div>
  </Transition>
</template>
