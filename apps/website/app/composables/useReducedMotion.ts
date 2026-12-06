/**
 * The user's motion preference, tracked live. Server render and unsupported browsers report
 * `false` only for scheduling; content never depends on it, because every scene renders its
 * final, readable state first. Components use it to skip observers, timers and frames entirely.
 */
export function useReducedMotion() {
  const reduced = useState("comforge-reduced-motion", () => false);
  if (import.meta.client) {
    onMounted(() => {
      if (typeof window.matchMedia !== "function") return;
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      reduced.value = query.matches;
      const update = (e: MediaQueryListEvent) => {
        reduced.value = e.matches;
      };
      query.addEventListener("change", update);
      onBeforeUnmount(() => query.removeEventListener("change", update));
    });
  }
  return reduced;
}
