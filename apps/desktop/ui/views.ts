/**
 * The screens and their code (issue #211). The overview, where the window opens, is part of the
 * first script; every other screen is a file of its own, read when it is first shown or, once the
 * first screen is drawn, ahead of that (`loadViews`), so a first visit does not wait. All of them
 * are files of the application itself.
 */
import { type Component, markRaw, shallowReactive } from "vue";
import type { RouteName } from "./store.ts";
import InboxView from "./views/InboxView.vue";

const LOADERS: Record<Exclude<RouteName, "inbox">, () => Promise<{ default: Component }>> = {
  jobs: () => import("./views/JobsView.vue"),
  job: () => import("./views/JobView.vue"),
  approval: () => import("./views/ApprovalView.vue"),
  workflows: () => import("./views/WorkflowsView.vue"),
  repositories: () => import("./views/RepositoriesView.vue"),
  repository: () => import("./views/RepositoryView.vue"),
  settings: () => import("./views/SettingsView.vue"),
  health: () => import("./views/HealthView.vue"),
  onboarding: () => import("./views/OnboardingView.vue"),
  knowledge: () => import("./views/KnowledgeView.vue"),
  setup: () => import("./views/SetupView.vue"),
  new: () => import("./views/SpecView.vue"),
};
export const views = shallowReactive<Partial<Record<RouteName, Component>>>({
  inbox: markRaw(InboxView),
});

/** Reads a screen's code once; a failure is the caller's to show, and the next call tries again. */
export async function loadView(name: RouteName): Promise<void> {
  if (views[name] || name === "inbox") return;
  const loaded = await LOADERS[name]();
  views[name] ??= markRaw(loaded.default);
}

/** Reads every screen's code, one after another, in the order they are likely to be opened. */
export async function loadViews(): Promise<void> {
  for (const name of Object.keys(LOADERS) as RouteName[]) await loadView(name).catch(() => {});
}
