import type { Ref } from "vue";

/**
 * A one-shot reading-focus entrance for one scene: one IntersectionObserver per scene, never
 * replayed. It arms (hides) the element only when, at mount, it lies wholly below the viewport,
 * so server-rendered content that is already visible is never hidden again (no hydration flash).
 * Without IntersectionObserver, with reduced motion or on a narrow screen it does nothing and the
 * content stays as rendered.
 */
export function useReveal(target: Ref<HTMLElement | null>) {
  const reduced = useReducedMotion();
  let observer: IntersectionObserver | null = null;
  onMounted(() => {
    const el = target.value;
    if (!el || reduced.value || typeof IntersectionObserver !== "function") return;
    if (window.matchMedia?.("(max-width: 639px)").matches) return; // mobile: no entrance motion
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return; // already seen: leave it
    el.classList.add("reveal-armed");
    observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        el.classList.add("reveal-in");
        el.classList.remove("reveal-armed");
        observer?.disconnect();
        observer = null;
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    observer.observe(el);
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });
}
