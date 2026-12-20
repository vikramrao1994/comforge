import type { Ref } from "vue";

/**
 * Whether a scene can be seen: on screen (one IntersectionObserver for the scene) and the page
 * not hidden (`visibilitychange`). The one owner of that lifecycle for the scenes that move
 * (`AmbientField`, `WorkflowPlayground`, `SessionReplay`, `ContextFlow`, `AgentRelay`): each is released on unmount. `observed` is false on the
 * server, before mount and without IntersectionObserver, so a caller that needs to know when the
 * scene leaves the screen can stay static instead.
 */
export function useSceneVisibility(target: Ref<HTMLElement | null>) {
  const observed = ref(false);
  const onScreen = ref(true);
  const pageHidden = ref(false);
  let observer: IntersectionObserver | null = null;
  const onVisibility = () => {
    pageHidden.value = document.visibilityState === "hidden";
  };
  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibility);
    const el = target.value;
    if (!el || typeof IntersectionObserver !== "function") return;
    observer = new IntersectionObserver((entries) => {
      onScreen.value = entries.some((e) => e.isIntersecting);
    });
    observer.observe(el);
    observed.value = true;
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
    document.removeEventListener("visibilitychange", onVisibility);
  });
  const visible = computed(() => onScreen.value && !pageHidden.value);
  return { observed, visible };
}
