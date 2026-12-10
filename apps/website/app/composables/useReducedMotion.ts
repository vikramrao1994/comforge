/**
 * The user's motion preference, tracked live. Server render and unsupported browsers report
 * `false` only for scheduling; content never depends on it, because every scene renders its
 * final, readable state first. Components use it to skip observers, timers and frames entirely.
 *
 * One media-query listener for the page, however many consumers ask: the first mounted consumer
 * subscribes, the last unmounted one unsubscribes. The value is current when the caller's own
 * `onMounted` runs, because this hook is registered first (call it in setup, before the caller's
 * `onMounted`), so a caller never needs its own `matchMedia` check.
 */
let consumers = 0;
let query: MediaQueryList | null = null;
let listener: ((e: MediaQueryListEvent) => void) | null = null;

export function useReducedMotion() {
  const reduced = useState("comforge-reduced-motion", () => false);
  if (import.meta.client) {
    let subscribed = false;
    onMounted(() => {
      if (typeof window.matchMedia !== "function") return;
      if (!query) {
        query = window.matchMedia("(prefers-reduced-motion: reduce)");
        listener = (e) => {
          reduced.value = e.matches;
        };
        query.addEventListener("change", listener);
      }
      consumers++;
      subscribed = true;
      reduced.value = query.matches;
    });
    onBeforeUnmount(() => {
      if (!subscribed) return;
      subscribed = false;
      if (--consumers > 0) return;
      if (query && listener) query.removeEventListener("change", listener);
      query = null;
      listener = null;
    });
  }
  return reduced;
}
