<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
// The website's own mark, reused as it is: one implementation of the logo for both surfaces.
import SiteLogo from "../../website/app/components/SiteLogo.vue";
import ErrorNotice from "./components/ErrorNotice.vue";
import StatusStrip from "./components/StatusStrip.vue";
import { signingLabel } from "./model.ts";
import { type RouteName, useDispatcher } from "./store.ts";
import ApprovalView from "./views/ApprovalView.vue";
import InboxView from "./views/InboxView.vue";
import JobsView from "./views/JobsView.vue";
import JobView from "./views/JobView.vue";
import RepositoriesView from "./views/RepositoriesView.vue";
import RepositoryView from "./views/RepositoryView.vue";
import SettingsView from "./views/SettingsView.vue";
import SetupView from "./views/SetupView.vue";

const store = useDispatcher();
const main = ref<HTMLElement | null>(null);
const nav: { name: RouteName; label: string; icon: string }[] = [
  { name: "inbox", label: "Inbox", icon: "i-lucide-inbox" },
  { name: "jobs", label: "Jobs", icon: "i-lucide-list-checks" },
  { name: "repositories", label: "Repositories", icon: "i-lucide-folder-git-2" },
  { name: "settings", label: "Settings", icon: "i-lucide-settings" },
];
const section = computed<RouteName>(() => {
  const n = store.route.name;
  if (n === "job" || n === "approval") return store.inbox.some((a) => a.job.jobId === store.route.jobId) ? "inbox" : "jobs";
  if (n === "repository") return "repositories";
  return n;
});
const views = { inbox: InboxView, jobs: JobsView, job: JobView, approval: ApprovalView, repositories: RepositoriesView, repository: RepositoryView, setup: SetupView, settings: SettingsView };
const view = computed(() => views[store.route.name]);
const leaveAtOnce = (_el: Element, done: () => void) => done();
const viewKey = computed(() => `${store.route.name}:${store.route.jobId ?? ""}:${store.route.repositoryKey ?? ""}:${store.route.handle ?? ""}`);

onMounted(async () => {
  await store.init();
  store.startPolling();
});
// The timer belongs to this component: it is cleared when the shell goes away.
onBeforeUnmount(() => store.stopPolling());
// Leaving a screen keeps its scroll position; coming back to a list restores it, and moves focus
// to the row the person had opened. Any other new screen moves focus to its heading, so a screen
// reader announces where it is.
watch(viewKey, async (next, previous) => {
  if (main.value) store.scroll[previous] = main.value.scrollTop;
  await nextTick();
  const list = store.route.name === "inbox" || store.route.name === "jobs";
  if (main.value) main.value.scrollTop = list ? (store.scroll[next] ?? 0) : 0;
  const row = list && store.returnTo ? main.value?.querySelector<HTMLElement>(`[data-job="${CSS.escape(store.returnTo)}"] [data-open]`) : null;
  (row ?? main.value?.querySelector<HTMLElement>("h1"))?.focus();
});
</script>

<template>
  <!-- No toaster: this application reports through the page, and a toaster styles itself inline. -->
  <UApp :toaster="null">
    <div class="shell">
      <a class="skip" href="#main">Skip to content</a>
      <header class="topbar">
        <SiteLogo />
        <span class="product text-muted">Dispatcher</span>
        <UBadge v-if="store.boot && signingLabel(store.boot.signing).badge" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="signingLabel(store.boot.signing).title">{{ signingLabel(store.boot.signing).badge }}</UBadge>
        <UButton v-if="store.update && ['available', 'downloaded'].includes(store.update.status)" color="neutral" variant="outline" size="xs" @click="store.go({ name: 'settings' })">Update {{ store.update.available?.version }}</UButton>
        <span class="spacer" />
        <StatusStrip />
      </header>
      <div class="frame">
        <nav class="rail" aria-label="Main">
          <UButton
            v-for="item in nav"
            :key="item.name"
            color="neutral"
            :variant="section === item.name ? 'soft' : 'ghost'"
            :icon="item.icon"
            block
            class="nav-item justify-start"
            :class="{ 'font-semibold': section === item.name }"
            :aria-current="section === item.name ? 'page' : undefined"
            :aria-label="item.name === 'inbox' && store.inbox.length ? `${item.label}, ${store.inbox.length} need you` : item.label"
            :title="item.label"
            @click="store.go({ name: item.name })"
          >
            <span class="label-text grow text-left">{{ item.label }}</span>
            <UBadge v-if="item.name === 'inbox' && store.inbox.length" class="nav-count" color="warning" variant="subtle" aria-hidden="true">{{ store.inbox.length }}</UBadge>
          </UButton>
          <div class="foot">
            <template v-if="store.boot?.engine">Engine: dispatch {{ store.boot.engine.versions.dispatch }}<br />cli {{ store.boot.engine.versions.cli }}<br /></template>
            App {{ store.boot?.desktop ?? "" }}
          </div>
        </nav>
        <main id="main" ref="main" class="content">
          <!-- The new screen fades in; the old one is removed at once (its leave ends immediately),
               so two screens never coexist and nothing waits on motion. -->
          <Transition name="view" @leave="leaveAtOnce">
            <div :key="viewKey" class="page">
              <UAlert v-if="store.boot && !store.boot.platform.supported" color="error" variant="subtle" role="alert" icon="i-lucide-circle-x" description="The dispatcher does not run on this operating system. This application supports macOS and Linux." />
              <ErrorNotice v-if="store.boot?.engineProblem" :error="{ ...store.boot.engineProblem, detail: {} }" />
              <ErrorNotice :error="store.lastError" />
              <UAlert v-if="store.notice" class="my-3" color="neutral" variant="subtle" icon="i-lucide-info" role="status" :description="store.notice" />
              <component :is="view" />
            </div>
          </Transition>
        </main>
      </div>
    </div>
  </UApp>
</template>
