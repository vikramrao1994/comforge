/**
 * Draws the window, and says so when it cannot (issue #214). Vue answers an exception in a
 * component's drawing by drawing nothing in its place: in the shell, that is a blank window that
 * keeps polling. Here such an exception ends the drawing and shows the fallback instead. A screen's
 * own exception stays inside the shell (components/ViewBoundary.vue), and one in an event handler or
 * a promise is only noted: what is drawn is still right.
 */
import { createPinia } from "pinia";
import { createApp, type App as VueApp, watch } from "vue";
import App from "./App.vue";
import { showFallback } from "./fallback.ts";
import { breaksDrawing, componentName, note, setPhase, setRoute } from "./health.ts";
import { onUnreadable } from "./presentation.ts";
import { forgetRoute, keepSession, restoreSession } from "./session.ts";
import { useBridge, useDispatcher } from "./store.ts";
import ui from "./ui.ts";

export function openWindow(root: HTMLElement, options: { version: string; reload?: () => void }) {
  const pinia = createPinia();
  let app: VueApp | null = null;
  let failed = false;
  const store = useDispatcher(pinia);
  const reload = options.reload ?? (() => window.location.reload());
  restoreSession(store);
  const stop = keepSession(store);
  const stopRoute = watch(() => store.route.name, setRoute, { flush: "sync" });
  onUnreadable((error) => note("record", error));

  const fail = () => {
    if (failed) return;
    failed = true;
    setPhase("failed");
    // Not inside Vue's own flush, which is still running when it reports the exception.
    queueMicrotask(() => {
      close();
      showFallback(root, options.version, {
        again: () => {
          store.forgetReads();
          draw();
        },
        reload: () => {
          forgetRoute(store);
          reload();
        },
        exportDiagnostics: () => useBridge().exportDiagnostics(),
      });
    });
  };
  const close = () => {
    try {
      app?.unmount();
    } catch {
      // A half-drawn tree may not come apart; its elements are replaced all the same.
    }
    app = null;
    store.stopPolling();
  };
  function draw() {
    failed = false;
    setPhase("starting");
    setRoute(store.route.name);
    root.replaceChildren();
    try {
      app = createApp(App);
      app.config.errorHandler = (error, instance, info) => {
        console.error(error);
        note(breaksDrawing(info) ? "draw" : "handler", error, componentName(instance));
        if (breaksDrawing(info)) fail();
      };
      app.use(pinia).use(ui).mount(root);
      if (!failed) setPhase("running");
    } catch (error) {
      note("draw", error);
      fail();
    }
  }
  draw();
  return {
    pinia,
    close() {
      close();
      stop();
      stopRoute();
    },
  };
}
