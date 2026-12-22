/**
 * What the window knows about its own health (issue #214), for three readers: the fallback shown
 * when the window cannot draw (fallback.ts), the native watchdog, which asks `window.__studioHealth()`
 * (src-tauri/src/window.rs), and a diagnostics export.
 *
 * Imported first by main.ts, so an exception while the rest of the window loads is seen too. It
 * keeps allowlisted facts only: the kind of error, where in the bundle, which component, which
 * screen. Never an error's message: that can hold a job's or a person's words.
 */
export type Phase = "starting" | "running" | "failed";
export type Source = "draw" | "view" | "handler" | "promise" | "script" | "record" | "start";
export interface WindowError {
  n: number;
  at: string;
  source: Source;
  /** A JavaScript error class ("TypeError"), or "Error". */
  error: string;
  /** The component's file name, when Vue knows it. */
  component: string | null;
  /** `file.js:line:column` in the bundle, never a path. */
  where: string | null;
  route: string;
}
export interface Health {
  schema: "comforge-studio-window/v1";
  phase: Phase;
  /** Something is on the screen: the shell, the start line or the fallback. */
  drawn: boolean;
  route: string;
  errors: WindowError[];
}

const KEEP = 10;
const NAMES = new Set([
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "DOMException",
]);
let phase: Phase = "starting";
let route = "start";
let count = 0;
let errors: WindowError[] = [];

export function describe(error: unknown): Pick<WindowError, "error" | "where"> {
  const e = error instanceof Error || error instanceof DOMException ? error : null;
  const name = error instanceof DOMException ? "DOMException" : (e?.name ?? "");
  const at = /([A-Za-z0-9_.-]{1,80}\.(?:js|ts|vue))(?:\?[^:\s)]*)?:(\d{1,7}):(\d{1,7})/.exec(
    e?.stack ?? "",
  );
  return {
    error: NAMES.has(name) ? name : "Error",
    where: at ? `${at[1]}:${at[2]}:${at[3]}` : null,
  };
}

/** Vue's codes in production, its words in development: setup, render, the scheduler, an update. */
const DRAWING =
  /#runtime-(?:0|1|14|15)$|^(?:setup function|render function|scheduler flush|component update)$/;
export const breaksDrawing = (info: string) => DRAWING.test(info);
export const componentName = (instance: unknown): string | null => {
  const type = (instance as { $options?: { name?: string; __name?: string } } | null)?.$options;
  return type?.name ?? type?.__name ?? null;
};

/** Remembers one failure, newest last; the same one repeated (a poll every 4 s) is kept once. */
export function note(source: Source, error: unknown, component: string | null = null) {
  const what = {
    source,
    ...describe(error),
    component: component && /^\w{1,60}$/.test(component) ? component : null,
    route,
  };
  const last = errors.at(-1);
  if (
    last &&
    last.source === what.source &&
    last.where === what.where &&
    last.component === what.component &&
    last.error === what.error &&
    last.route === route
  )
    return;
  count += 1;
  errors = [...errors, { n: count, at: new Date().toISOString(), ...what }].slice(-KEEP);
}
export function setPhase(next: Phase) {
  phase = next;
}
export function setRoute(next: string) {
  route = /^[a-z]{1,20}$/.test(next) ? next : "unknown";
}

/** Read from the document, not from what the code believes: a blank window believes it is fine. */
const drawn = () =>
  [".shell .rail", "[data-window-fallback]", "[data-window-start]"].some(
    (s) => (document.querySelector(s)?.textContent ?? "").trim() !== "",
  );
export const health = (): Health => ({
  schema: "comforge-studio-window/v1",
  phase,
  drawn: drawn(),
  route,
  errors,
});

export function resetHealth() {
  phase = "starting";
  route = "start";
  count = 0;
  errors = [];
}

if (typeof window !== "undefined") {
  Object.defineProperty(window, "__studioHealth", { value: health, configurable: true });
  window.addEventListener("error", (event) => note("script", event.error));
  window.addEventListener("unhandledrejection", (event) => note("promise", event.reason));
}
