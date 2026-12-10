import type { Ref } from "vue";

/**
 * A one-shot reading-focus entrance for the scenes of one page: one IntersectionObserver for all
 * of them, never replayed. It arms (hides) a scene only when, at mount, it lies wholly below the
 * viewport, so server-rendered content that is already visible is never hidden again (no
 * hydration flash). Without IntersectionObserver, with reduced motion or on a narrow screen it
 * does nothing and the content stays as rendered.
 */
export function useReveal(targets: Ref<HTMLElement | null>[]) {
  const reduced = useReducedMotion();
  let observer: IntersectionObserver | null = null;
  onMounted(() => {
    if (reduced.value || typeof IntersectionObserver !== "function") return;
    if (window.matchMedia?.("(max-width: 639px)").matches) return; // mobile: no entrance motion
    // Already seen at mount: left alone.
    const unseen = targets
      .map((t) => t.value)
      .filter((el): el is HTMLElement => !!el && el.getBoundingClientRect().top >= window.innerHeight);
    if (unseen.length === 0) return;
    let pending = unseen.length;
    observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("reveal-in");
          e.target.classList.remove("reveal-armed");
          observer?.unobserve(e.target);
          pending--;
        }
        if (pending > 0) return;
        observer?.disconnect();
        observer = null;
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    for (const el of unseen) {
      el.classList.add("reveal-armed");
      observer.observe(el);
    }
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });
}
