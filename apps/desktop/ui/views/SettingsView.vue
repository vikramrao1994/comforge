<script setup lang="ts">
import AppNotice from "../components/AppNotice.vue";
import { computed, ref } from "vue";
import StatusTag from "../components/StatusTag.vue";
import { eventText, runtimeLabel, shortTime } from "../model.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DoctorResult, Prefs } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const state = computed(() => store.runtime?.state ?? "unknown");
const mine = computed(() => ["listening", "paused", "starting"].includes(state.value));
const doctor = ref<DoctorResult | null>(null);
const delivery = ref<Record<string, any> | null>(null);
const prefs = ref<Prefs | null>(store.boot ? { ...store.boot.prefs } : null);
const extraPath = ref((store.boot?.prefs.extraPath ?? []).join("\n"));
const webhooks = computed(() => store.config?.config?.events?.webhooks ?? []);
const exit = computed(() => store.runtime?.process);
const CLOSE = [
  { label: "Ask each time", value: "ask" },
  { label: "Keep listening in the tray", value: "tray" },
  { label: "Stop after active jobs and quit", value: "drain-quit" },
];

async function runDoctor() {
  doctor.value = await store.run("doctor", () => bridge.read<DoctorResult>("doctor"));
}
async function checkDelivery() {
  delivery.value = await store.run("delivery", () => bridge.read("deliveryStatus"));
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
    store.notice = "Preferences saved.";
  }
}
async function exportDiagnostics() {
  const done = await store.run("export", () => bridge.exportDiagnostics());
  if (done) store.notice = "The redacted diagnostics were written to the file you chose.";
}
</script>

<template>
  <h1 tabindex="-1">Dispatcher settings</h1>
  <p>Manage the local runtime and optional connections.</p>

  <div class="panel">
    <div class="row">
      <div>
        <h2>Local dispatcher</h2>
        <StatusTag :label="runtimeLabel(store.runtime)" />
      </div>
      <div class="bar">
        <UButton color="neutral" variant="outline" v-if="state === 'listening'" :disabled="store.busy !== null" @click="store.run('pause', () => bridge.runtimePause(true))">Pause</UButton>
        <UButton color="neutral" variant="outline" v-if="state === 'paused'" :disabled="store.busy !== null" @click="store.run('resume', () => bridge.runtimePause(false))">Resume</UButton>
        <UButton v-if="['stopped', 'crashed'].includes(state)" :disabled="store.busy !== null" @click="store.run('start', () => bridge.runtimeStart())">Start listening…</UButton>
        <UButton v-if="state === 'not-configured'" @click="store.go({ name: 'setup' })">Open setup</UButton>
      </div>
    </div>
    <p>Pause stops new jobs from being taken; running jobs continue. Closing the window while it listens asks whether to keep it in the tray. Sleep stops local execution; it is not always on.</p>
    <AppNotice v-if="exit?.phase === 'exited' && exit.ok === false" tone="warn">It did not start: {{ exit.error?.message ?? exit.error?.detail?.reason ?? "the engine refused" }}</AppNotice>
    <AppNotice v-if="state === 'crashed'" tone="error">The runtime stopped without reporting why. It is not restarted automatically. Jobs that were running are held as "outcome unknown" until you reconcile them.</AppNotice>
    <div v-if="mine || state === 'draining'" class="bar">
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || state === 'draining'" @click="store.run('stop', () => bridge.runtimeStop('drain'))">Stop after active jobs</UButton>
      <UButton color="error" variant="outline" :disabled="store.busy !== null" @click="store.run('stop', () => bridge.runtimeStop('cancel'))">Stop and cancel…</UButton>
    </div>
    <AppNotice>Unattended background operation requires verified isolation (a dedicated account or a container, declared in the configuration). Otherwise this app runs attended only.</AppNotice>
  </div>

  <div class="panel">
    <h2>Remote connections</h2>
    <p v-if="webhooks.length === 0">No remote connection is configured. Local dispatch works independently.</p>
    <ul v-else>
      <li v-for="(hook, i) in webhooks" :key="i">Signed event webhook <code>{{ hook.id ?? i }}</code></li>
    </ul>
    <p class="muted">Events leave as signed facts to receivers you configure; nothing a receiver answers is read as a command. A remote approval takes effect only when this dispatcher has received and applied its signed grant. Webhook targets are added in the configuration file (see the guide).</p>
    <div class="bar">
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || !store.configured" @click="checkDelivery">Check delivery status</UButton>
      <UButton color="neutral" variant="outline" :disabled="store.busy !== null || webhooks.length === 0" @click="store.control('deliverEvents', {})">Deliver pending events…</UButton>
    </div>
    <ul v-if="delivery">
      <li v-for="(target, i) in delivery.targets ?? []" :key="i"><code>{{ target.id ?? i }}</code>: {{ target.status ?? "pending" }}<template v-if="target.cursor"> · delivered up to {{ target.cursor }}</template></li>
      <li v-if="!(delivery.targets ?? []).length">No delivery target.</li>
    </ul>
  </div>

  <div v-if="prefs" class="panel">
    <h2>Notifications and window</h2>
    <p class="muted">Off until you turn a category on. A notification names the repository and issue number only.</p>
    <UCheckbox v-model="prefs.notifyApproval" label="Approval required" class="my-1" />
    <UCheckbox v-model="prefs.notifyQuestion" label="Agent question" class="my-1" />
    <UCheckbox v-model="prefs.notifyBlocked" label="Blocked or failed" class="my-1" />
    <label for="close">When the window is closed while listening</label>
    <USelect id="close" v-model="prefs.closeBehavior" :items="CLOSE" class="w-full" />
    <label for="extra-path">Extra program folders (one absolute folder per line)</label>
    <UTextarea id="extra-path" v-model="extraPath" class="w-full" :rows="2" spellcheck="false" placeholder="/opt/tools/bin" />
    <small>Searched for git, gh and the agent clients, after the usual locations. Takes effect at the next start of the application.</small>
    <div class="bar"><UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="savePrefs">Save preferences</UButton></div>
  </div>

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
        <dd>{{ store.boot?.desktop }} · {{ store.boot?.signing === "signed" ? "signed" : "unsigned preview build" }} · engine {{ store.boot?.verification }}</dd>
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
        <UButton color="neutral" variant="outline" @click="store.replayEvents()">Read the journal again</UButton>
      </AppNotice>
      <ul v-if="doctor">
        <li v-for="check in doctor.checks" :key="check.id"><code>{{ check.status }}</code> {{ check.id }} — {{ check.detail }}</li>
      </ul>
      <h3>Latest events</h3>
      <ol class="timeline">
        <li v-for="event in store.events.slice(0, 30)" :key="event.eventId">{{ shortTime(event.at) }} · {{ event.repository }} {{ event.ticket }} · {{ eventText(event) }}</li>
      </ol>
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="exportDiagnostics">Export redacted diagnostics…</UButton>
        <UButton color="neutral" variant="outline" @click="bridge.openLink('docs', '', 0)">Open the guide</UButton>
      </div>
    </details>
  </div>
</template>
