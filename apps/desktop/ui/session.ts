/**
 * What survives a reload of the interface (issue #214): where the person was, the answers they were
 * writing, and which controls were on their way. Kept in the web view's session storage: it is gone
 * when the application ends and is never written to a file. Nothing here is ever sent: a draft is
 * offered again to its own request, and a control in flight comes back as "outcome unknown" until
 * the job's record says what happened.
 */
import { watch } from "vue";
import type { Route, useDispatcher } from "./store.ts";

const KEY = "comforge.studio.window.v1";
const MAX = 256 * 1024;
const ROUTES = [
  "health",
  "onboarding",
  "inbox",
  "jobs",
  "job",
  "approval",
  "repositories",
  "repository",
  "setup",
  "settings",
  "new",
  "knowledge",
  "workflows",
];
type Store = ReturnType<typeof useDispatcher>;

const strings = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(value && typeof value === "object" ? value : {}).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );

export function restoreSession(store: Store) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Record<
      string,
      unknown
    > | null;
    if (!saved || typeof saved !== "object") return;
    const route = strings(saved.route);
    if (route.name && ROUTES.includes(route.name)) store.route = route as unknown as Route;
    store.focusJob = typeof saved.focusJob === "string" ? saved.focusJob : null;
    store.drafts = strings(saved.drafts);
    store.jobTabs = strings(saved.jobTabs);
    store.uncertain = { ...strings(saved.sending), ...strings(saved.uncertain) };
  } catch {
    // Unreadable: the window starts on the overview, as on any other start.
  }
}

/** Saves what `restoreSession` reads, whenever it changes. Returns how to stop. */
export function keepSession(store: Store) {
  return watch(
    () =>
      JSON.stringify({
        route: store.route,
        focusJob: store.focusJob,
        drafts: store.drafts,
        jobTabs: store.jobTabs,
        uncertain: store.uncertain,
        sending: store.sending,
      }),
    (text) => {
      try {
        if (text.length <= MAX) sessionStorage.setItem(KEY, text);
      } catch {
        // No room or no storage: a reload starts on the overview.
      }
    },
    // At once: a control on its way is remembered before it can be interrupted.
    { flush: "sync", immediate: true },
  );
}

/** Before a reload the person chose because the window failed: the screen may be the reason. */
export function forgetRoute(store: Store) {
  store.route = { name: "inbox" };
  store.focusJob = null;
}
