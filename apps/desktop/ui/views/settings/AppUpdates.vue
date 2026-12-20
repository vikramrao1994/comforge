<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import AppNotice from "../../components/AppNotice.vue";
import PreferenceRow from "../../components/PreferenceRow.vue";
import StatusTag from "../../components/StatusTag.vue";
import { shortTime, updateLabel, updateProgress } from "../../model.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { Prefs } from "../../types.ts";

/**
 * Application updates. The window asks for four things and names nothing: what is known, a check,
 * the offered download, the installation. The feed, the verification key and the package stay on
 * the native side; the release notes are text from the feed and are shown as text. The two
 * automatic choices are switches saved when they change (issue #201).
 */
const store = useDispatcher();
const bridge = useBridge();
const update = computed(() => store.update);
const status = computed(() => update.value?.status ?? "idle");
const working = computed(() => ["checking", "downloading", "installing"].includes(status.value));
const progress = computed(() => updateProgress(update.value));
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
const saving = ref<"updateCheck" | "updateInstall" | null>(null);
async function setPref(key: "updateCheck" | "updateInstall", value: boolean) {
  if (!store.boot || saving.value) return;
  saving.value = key;
  try {
    store.boot.prefs = await bridge.prefsSave({ ...(store.boot.prefs as Prefs), [key]: value });
    await store.refreshUpdate();
  } catch (error) {
    store.fail(error);
  } finally {
    saving.value = null;
  }
}
</script>

<template>
  <section class="pref-section" aria-labelledby="app-updates">
    <h2 id="app-updates" class="pref-heading">Updates</h2>
    <div class="pref-group">
      <PreferenceRow label="This version" :description="update?.checkedAt ? `Last checked ${shortTime(update.checkedAt)}` : status === 'unavailable' ? undefined : 'Not checked yet'">
        <span class="update-version">{{ update?.current ?? store.boot?.desktop }}</span>
        <span role="status" aria-live="polite"><StatusTag :label="updateLabel(update)" /></span>
      </PreferenceRow>
      <PreferenceRow
        v-if="status !== 'unavailable' && status !== 'installed'"
        :label="update?.available ? `Version ${update.available.version}` : 'Check now'"
        :description="update?.available?.published ? `Published ${shortTime(update.available.published)}` : 'Asks which version is current; nothing is downloaded.'"
      >
        <UButton v-if="status === 'available'" size="sm" :disabled="store.busy !== null" @click="download">Download {{ update?.available?.version }}</UButton>
        <UButton v-if="status === 'downloaded'" size="sm" :disabled="store.busy !== null || Boolean(update?.waiting)" @click="install" icon="i-lucide-power">Install and restart</UButton>
        <UButton size="sm" color="neutral" variant="outline" :disabled="store.busy !== null || working" @click="check" icon="i-lucide-refresh-cw">Check for updates</UButton>
      </PreferenceRow>
      <template v-if="store.boot && status !== 'unavailable'">
        <PreferenceRow
          label="Check for updates automatically"
          description="Shortly after the start, then every six hours."
          :model-value="store.boot.prefs.updateCheck"
          :busy="saving === 'updateCheck'"
          :disabled="saving === 'updateInstall'"
          @update:model-value="setPref('updateCheck', $event)"
        />
        <PreferenceRow
          label="Download automatically, install when I quit"
          description="Never while the dispatcher is listening or a job is running."
          :model-value="store.boot.prefs.updateInstall"
          :busy="saving === 'updateInstall'"
          :disabled="saving === 'updateCheck'"
          @update:model-value="setPref('updateInstall', $event)"
        />
      </template>
    </div>
    <AppNotice v-if="update?.notice">{{ update.notice }}</AppNotice>
    <AppNotice v-if="status === 'unavailable'">{{ update?.reason }}</AppNotice>
    <!-- Not a live region: the figure changes every second; the status pill above announces the phase. -->
    <p v-if="status === 'downloading'">{{ progress }}</p>
    <AppNotice v-if="update?.waiting" tone="warn">{{ update.waiting }}</AppNotice>
    <AppNotice v-if="status === 'installed'" tone="warn">The update is installed. Quit and open the application again to use it.</AppNotice>
    <AppNotice v-if="status === 'failed' && update?.problem" tone="error">
      {{ update.problem.message }}
      <small>Code: <code>{{ update.problem.code }}</code></small>
    </AppNotice>
    <template v-if="update?.available?.notes">
      <h3 class="mt-3">Release notes for {{ update.available.version }}</h3>
      <small>From the update feed · shown as plain text</small>
      <pre class="notes" tabindex="0" :aria-label="`Release notes for ${update.available.version}`">{{ update.available.notes }}</pre>
    </template>
    <p v-if="status !== 'unavailable'" class="pref-note">A check asks comforge.dev which version is current and sends nothing about you or your repositories. An update is installed only if its signature verifies against the key built into this application. Your configuration, job ledger and stored secrets are not changed.</p>
  </section>
</template>

<style scoped>
.update-version {
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}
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
