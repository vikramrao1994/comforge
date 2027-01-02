<script setup lang="ts">
import { leaveAtOnce } from "./motion.ts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, watch } from "vue";
// The website's own mark, reused as it is: one implementation of the logo for both surfaces.
import SiteLogo from "../../website/app/components/SiteLogo.vue";
import ActivityPanel from "./components/ActivityPanel.vue";
import CommandPalette from "./components/CommandPalette.vue";
import ErrorNotice from "./components/ErrorNotice.vue";
import SkeletonRows from "./components/SkeletonRows.vue";
import StatusStrip from "./components/StatusStrip.vue";
import ToastStack from "./components/ToastStack.vue";
import ViewBoundary from "./components/ViewBoundary.vue";
import { useFeedback } from "./feedback.ts";
import { signingLabel } from "./model.ts";
import { type RouteName, useDispatcher } from "./store.ts";
import { loadView, loadViews, views } from "./views.ts";
import { useWorkspace } from "./workspaceStore.ts";

const store = useDispatcher();
const feedback = useFeedback();
const workspace = useWorkspace();
const palette = ref(false);
const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
/** Cmd/Ctrl+K opens the palette from anywhere; it only ever navigates. */
async function onKey(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
    event.preventDefault();
    // Decided from the dialog itself, not the last known flag: the dialog's close event comes in a
    // later task, so after Escape the flag can still say open while the dialog is closed. Then
    // the flag is reset first, so setting it opens the dialog again.
    const open = document.querySelector<HTMLDialogElement>("dialog.palette")?.open ?? false;
    if (open) {
      palette.value = false;
      return;
    }
    if (palette.value) {
      palette.value = false;
      await nextTick();
    }
    palette.value = true;
  }
}
/** The present screen's own scroller. */
const scroller = ref<HTMLElement | null>(null);
// The primary shell (#201): what needs you, the configured workflow, its executions, the
// repositories, this computer's settings. Knowledge is reached from the palette (⌘K) and from a
// repository's Governance tab.
const nav: { name: RouteName; label: string; icon: string }[] = [
  { name: "inbox", label: "Overview", icon: "i-lucide-layout-dashboard" },
  { name: "workflows", label: "Workflows", icon: "i-lucide-workflow" },
  { name: "jobs", label: "Executions", icon: "i-lucide-list-checks" },
  { name: "repositories", label: "Repositories", icon: "i-lucide-folder-git-2" },
  { name: "health", label: "Repository Health", icon: "i-lucide-heart-pulse" },
  { name: "settings", label: "Settings", icon: "i-lucide-settings" },
];
/** From the rail: the screen itself, not the one item that was looked at in it. */
function visit(name: RouteName) {
  if (name === "inbox") store.focusJob = null;
  store.go({ name });
}
const section = computed<RouteName>(() => {
  const n = store.route.name;
  if (n === "job" || n === "approval") return store.inbox.some((a) => a.job.jobId === store.route.jobId) ? "inbox" : "jobs";
  if (n === "repository") return "repositories";
  if (n === "setup" || n === "onboarding") return "repositories";
  if (n === "new") return "inbox";
  return n;
});
const view = computed(() => views[store.route.name]);
/** The screens whose code could not be read. */
const unread = shallowReactive(new Set<RouteName>());
async function open(name: RouteName) {
  try {
    unread.delete(name);
    await loadView(name);
  } catch {
    unread.add(name);
  }
}
// A screen restored from before a reload may be another than the overview.
void open(store.route.name);
const viewKey = computed(() => `${store.route.name}:${store.route.jobId ?? ""}:${store.route.repositoryKey ?? ""}:${store.route.handle ?? ""}:${store.route.query ?? ""}`);

// Known by the time the engine has answered, so the way in is not shown and then replaced.
watch(
  () => store.begun,
  (begun) => {
    if (begun && !store.configured) void workspace.openLast();
  },
  { flush: "sync" },
);
onMounted(() => {
  void workspace.loadLocal();
  window.addEventListener("keydown", onKey);
  // Polling starts with the shell, not after the first answer: a start that fails is tried again by
  // the next refresh, and the strip says what is not known (issue #214).
  store.startPolling();
  void store.init().finally(() => {
    // The first screen is drawn: the others' code is read now, when nothing waits for it.
    ahead = setTimeout(() => void loadViews(), 200);
  });
});
let ahead: ReturnType<typeof setTimeout> | undefined;
// The timer belongs to this component: it is cleared when the shell goes away.
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  clearTimeout(ahead);
  store.stopPolling();
});
// Leaving a screen keeps its scroll position; coming back to a list restores it, and moves focus
// to the row the person had opened. Any other new screen moves focus to its heading, so a screen
// reader announces where it is.
watch(viewKey, async (next, previous) => {
  if (scroller.value) store.scroll[previous] = scroller.value.scrollTop;
  // Nothing to wait for once a screen's code was read, which is nearly always.
  if (!view.value) await open(store.route.name);
  await nextTick();
  // The person went on while it was read: the later screen has the focus.
  if (viewKey.value !== next) return;
  const list = store.route.name === "inbox" || store.route.name === "jobs";
  if (scroller.value) scroller.value.scrollTop = list ? (store.scroll[next] ?? 0) : 0;
  const row = list && store.returnTo ? scroller.value?.querySelector<HTMLElement>(`[data-job="${CSS.escape(store.returnTo)}"] [data-open]`) : null;
  (row ?? scroller.value?.querySelector<HTMLElement>("h1"))?.focus();
});
</script>

<template>
  <!-- Nuxt UI's toaster styles itself inline, which the content security policy refuses: the
       window's own ToastStack (feedback.ts) is the one toast container. -->
  <UApp :toaster="null">
    <div class="shell">
      <a class="skip" href="#main">Skip to content</a>
      <header class="topbar">
        <SiteLogo />
        <span class="product text-muted">Studio</span>
        <!-- A notarized build carries no signing badge; it is still a developer preview (#201, R14). -->
        <UBadge v-if="store.boot && !signingLabel(store.boot.signing).badge" class="product" color="neutral" variant="outline" size="sm" title="Comforge Studio is a developer preview">Preview</UBadge>
        <UBadge v-if="store.boot && signingLabel(store.boot.signing).badge" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="signingLabel(store.boot.signing).title">{{ signingLabel(store.boot.signing).badge }}</UBadge>
        <UButton v-if="store.update && ['available', 'downloaded'].includes(store.update.status)" color="neutral" variant="outline" size="xs" @click="store.go({ name: 'settings', query: 'updates' })">Update {{ store.update.available?.version }}</UButton>
        <span class="spacer" />
        <StatusStrip />
        <div class="top-actions">
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-search" :aria-label="`Go to (${mac ? '⌘' : 'Ctrl+'}K)`" :title="`Go to (${mac ? '⌘' : 'Ctrl+'}K)`" aria-keyshortcuts="Meta+K Control+K" @click="palette = true" />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-bell"
            class="bell"
            :aria-label="feedback.unread ? `Activity, ${feedback.unread} unread` : 'Activity'"
            title="Activity"
            @click="feedback.panelOpen = true"
          >
            <span v-if="feedback.unread" class="pill nav-count" data-tone="info" aria-hidden="true">{{ feedback.unread > 99 ? "99+" : feedback.unread }}</span>
          </UButton>
          <UButton v-if="store.boot" size="sm" icon="i-lucide-plus" @click="store.go({ name: 'new' })">New spec</UButton>
        </div>
      </header>
      <div class="frame">
        <nav class="rail" aria-label="Main">
          <UButton
            v-for="item in nav"
            :key="item.name"
            color="neutral"
            variant="ghost"
            :icon="item.icon"
            block
            class="nav-item justify-start"
            :class="{ 'font-semibold': section === item.name }"
            :aria-current="section === item.name ? 'page' : undefined"
            :aria-label="item.name === 'inbox' && store.inbox.length ? `${item.label}, ${store.inbox.length} need you` : item.label"
            :title="item.label"
            @click="visit(item.name)"
          >
            <span class="label-text grow text-left">{{ item.label }}</span>
            <span v-if="item.name === 'inbox' && store.inbox.length" class="pill nav-count" data-tone="warn" aria-hidden="true">{{ store.inbox.length }}</span>
          </UButton>
          <div class="foot">
            <template v-if="store.boot?.engine">Engine: dispatch {{ store.boot.engine.versions.dispatch }}<br />cli {{ store.boot.engine.versions.cli }}<br /></template>
            App {{ store.boot?.desktop ?? "" }}
          </div>
        </nav>
        <main id="main" class="content">
          <!-- The new screen fades in; the old one is removed at once (its leave ends immediately),
               so two screens never coexist and nothing waits on motion. Each screen brings its own
               scroller: WebKit does not give back what one that outlives them drew for a long list. -->
          <Transition name="view" @leave="leaveAtOnce">
            <div :key="viewKey" ref="scroller" class="content-scroll">
              <div class="page">
                <UAlert v-if="store.boot && !store.boot.platform.supported" color="error" variant="subtle" role="alert" icon="i-lucide-circle-x" description="The dispatcher does not run on this operating system. This application supports macOS and Linux." />
                <ErrorNotice v-if="store.boot?.engineProblem" :error="{ ...store.boot.engineProblem, detail: {} }" />
                <UAlert v-if="store.slowStart" class="my-3" color="warning" variant="subtle" icon="i-lucide-hourglass" role="status" description="The engine has not answered yet. It is started once and checked first; if it does not answer in 20 seconds, the reason is said here." />
                <ErrorNotice :error="store.lastError" />
                <UAlert v-if="store.notice" class="my-3" color="neutral" variant="subtle" icon="i-lucide-info" role="status" :description="store.notice" />
                <ViewBoundary v-if="view"><component :is="view" /></ViewBoundary>
                <template v-else-if="unread.has(store.route.name)">
                  <h1 tabindex="-1">This screen could not be opened</h1>
                  <p>Its part of the application could not be read. No job was changed.</p>
                  <UButton icon="i-lucide-rotate-ccw" @click="open(store.route.name)">Try again</UButton>
                </template>
                <SkeletonRows v-else />
              </div>
            </div>
          </Transition>
        </main>
      </div>
    </div>
    <ToastStack />
    <ActivityPanel />
    <CommandPalette :open="palette" @close="palette = false" />
  </UApp>
</template>
