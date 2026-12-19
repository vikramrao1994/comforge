<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import StatusTag from "../../components/StatusTag.vue";
import { shortTime, updateLabel, updateProgress } from "../../model.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { Prefs } from "../../types.ts";

/**
 * Application updates. The window asks for four things and names nothing: what is known, a check,
 * the offered download, the installation. The feed, the verification key and the package stay on
 * the native side; the release notes are text from the feed and are shown as text.
 */
const store = useDispatcher();
const bridge = useBridge();
const update = computed(() => store.update);
const status = computed(() => update.value?.status ?? "idle");
const working = computed(() => ["checking", "downloading", "installing"].includes(status.value));
const progress = computed(() => updateProgress(update.value));
const prefs = ref<Pick<Prefs, "updateCheck" | "updateInstall"> | null>(
  store.boot ? { updateCheck: store.boot.prefs.updateCheck, updateInstall: store.boot.prefs.updateInstall } : null,
);
// While something is in flight the state is read often; the timer ends with the panel.
let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  void store.refreshUpdate();
  timer = setInterval(() => {
    if (working.value) void store.refreshUpdate();
  }, 1000);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

async function check() {
  const next = await store.run("update", () => bridge.updateCheck());
  if (next) store.update = next;
}
async function download() {
  const next = await store.run("update", () => bridge.updateDownload());
  if (next) store.update = { ...next, status: next.status === "available" ? "downloading" : next.status };
}
async function install() {
  // On success the application restarts and this never returns; a refusal comes back as an error.
  await store.run("update", () => bridge.updateInstall());
  await store.refreshUpdate();
}
async function savePrefs() {
  if (!prefs.value || !store.boot) return;
  const saved = await store.run("prefs", () => bridge.prefsSave({ ...(store.boot as NonNullable<typeof store.boot>).prefs, ...prefs.value }));
  if (saved) {
    store.boot.prefs = saved;
    store.notice = "Update preferences saved.";
    await store.refreshUpdate();
  }
}
</script>

<template>
  <div class="panel" aria-labelledby="app-updates">
    <div class="row">
      <div>
        <h2 id="app-updates">Updates</h2>
        <span role="status" aria-live="polite"><StatusTag :label="updateLabel(update)" /></span>
      </div>
      <div class="bar">
        <UButton v-if="status === 'available'" :disabled="store.busy !== null" @click="download">Download {{ update?.available?.version }}</UButton>
        <UButton v-if="status === 'downloaded'" :disabled="store.busy !== null || Boolean(update?.waiting)" @click="install">Install and restart…</UButton>
        <UButton v-if="status !== 'unavailable' && status !== 'installed'" color="neutral" variant="outline" :disabled="store.busy !== null || working" @click="check">Check for updates</UButton>
      </div>
    </div>
    <dl class="facts">
      <dt>This version</dt>
      <dd>{{ update?.current ?? store.boot?.desktop }}</dd>
      <template v-if="update?.available">
        <dt>Available</dt>
        <dd>{{ update.available.version }}<template v-if="update.available.published"> · published {{ shortTime(update.available.published) }}</template></dd>
      </template>
      <template v-if="update?.checkedAt">
        <dt>Last checked</dt>
        <dd>{{ shortTime(update.checkedAt) }}</dd>
      </template>
    </dl>
    <AppNotice v-if="update?.notice">{{ update.notice }}</AppNotice>
    <AppNotice v-if="status === 'unavailable'">{{ update?.reason }}</AppNotice>
    <p v-if="status === 'downloading'" role="status">{{ progress }}</p>
    <AppNotice v-if="update?.waiting" tone="warn">{{ update.waiting }}</AppNotice>
    <AppNotice v-if="status === 'installed'" tone="warn">The update is installed. Quit and open the application again to use it.</AppNotice>
    <AppNotice v-if="status === 'failed' && update?.problem" tone="error">
      {{ update.problem.message }}
      <small>Code: <code>{{ update.problem.code }}</code></small>
    </AppNotice>
    <template v-if="update?.available?.notes">
      <h3>Release notes for {{ update.available.version }}</h3>
      <small>From the update feed · shown as plain text</small>
      <pre class="notes">{{ update.available.notes }}</pre>
    </template>
    <template v-if="prefs && status !== 'unavailable'">
      <UCheckbox v-model="prefs.updateCheck" label="Check for updates automatically" class="my-1" />
      <UCheckbox v-model="prefs.updateInstall" label="Download updates automatically and install them when I quit" class="my-1" />
      <small>A check asks comforge.dev which version is current and sends nothing about you or your repositories. An update is installed only if its signature verifies against the key built into this application, and never while the dispatcher is listening or a job is running. Your configuration, job ledger and stored secrets are not changed.</small>
      <div class="bar"><UButton color="neutral" variant="outline" :disabled="store.busy !== null" @click="savePrefs">Save update preferences</UButton></div>
    </template>
  </div>
</template>

<style scoped>
.notes {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 14rem;
  overflow: auto;
  margin: 0.4rem 0;
  padding: 0.6rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  font-size: 0.85rem;
}
</style>
