import type { StagePainter } from "../gpu/stagePainter";
import type { Shape } from "../utils/handoffMotion";

/**
 * The life of the hero's WebGPU drawing (issue #227, R4): asked for when a step is set in motion, shown
 * from its first finished frame, and gone with everything it holds when the scene cannot be seen, motion is
 * reduced, the device is lost or the page is left. Whatever fails, the SVG under it is the picture, and
 * only the reader's next step tries again.
 */
export function useStagePainter() {
  const canvas = ref<HTMLCanvasElement | null>(null);
  const wanted = ref(false);
  const lit = ref(false);
  let painter: StagePainter | null = null;
  let life = 0;
  let count = 0;
  let halved = false;

  function drop() {
    life++;
    painter?.dispose();
    painter = null;
    wanted.value = lit.value = false;
  }
  /** `between`: a frame on the way, of which a touch device draws every second one. */
  function paint(shapes: readonly Shape[], between = false) {
    if (!painter || (between && halved && ++count % 2)) return;
    const mine = life;
    painter.paint(shapes).then(
      () => mine === life && (lit.value = true),
      () => mine === life && drop(),
    );
  }
  /** `still`: what to draw first if nothing moves any more by the time that it is ready. */
  async function ask(still: () => readonly Shape[]) {
    if (wanted.value || !("gpu" in navigator)) return;
    const mine = ++life;
    wanted.value = true;
    halved = matchMedia("(pointer: coarse)").matches;
    try {
      const [{ createStagePainter }] = await Promise.all([import("../gpu/stagePainter"), nextTick()]);
      if (mine !== life || !canvas.value) return;
      const made = await createStagePainter(canvas.value);
      if (mine !== life) return made.dispose();
      painter = made;
      made.lost.then(() => mine === life && drop());
      paint(still());
    } catch {
      if (mine === life) drop();
    }
  }
  // Its inks are read once, when it is made.
  const mode = useColorMode();
  watch(() => mode.value, drop);
  onBeforeUnmount(drop);
  return { canvas, wanted, lit, ask, paint, drop };
}
