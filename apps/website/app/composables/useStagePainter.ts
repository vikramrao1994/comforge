import type { StagePainter } from "../gpu/stagePainter";
import type { Shape } from "../utils/handoffMotion";

/** How long a device may take to answer before the reader's next step may ask again. */
const PATIENCE_MS = 10_000;

/**
 * The life of the hero's WebGPU drawing (issue #227, R4): asked for when a step is set in motion, shown
 * from its first frame that finished without an error, and gone with everything it holds when the scene
 * cannot be seen, motion is reduced, the theme changes, the device is lost or the page is left. Whatever
 * fails, the SVG under it is the picture, and only the reader's next step tries again.
 */
export function useStagePainter() {
  const canvas = ref<HTMLCanvasElement | null>(null);
  const wanted = ref(false);
  const lit = ref(false);
  let painter: StagePainter | null = null;
  let patience: ReturnType<typeof setTimeout> | null = null;
  /** Another number is another device: what an older one still answers is not heard. */
  let life = 0;
  let count = 0;
  let halved = false;

  function drop() {
    life++;
    if (patience) clearTimeout(patience);
    patience = null;
    painter?.dispose();
    painter = null;
    wanted.value = lit.value = false;
  }
  /** `between`: a frame on the way, of which a touch device draws every second one. */
  function paint(shapes: readonly Shape[], between = false) {
    if (!painter || (between && halved && ++count % 2)) return;
    const mine = life;
    try {
      painter.paint(shapes).then((clean) => {
        if (mine !== life) return;
        if (clean) lit.value = true;
        else drop();
      });
    } catch {
      drop();
    }
  }
  /** `still`: what to draw first if nothing moves any more by the time that it is ready. */
  async function ask(still: () => readonly Shape[]) {
    if (wanted.value || !("gpu" in navigator)) return;
    const mine = ++life;
    wanted.value = true;
    halved = matchMedia("(pointer: coarse)").matches;
    patience = setTimeout(() => mine === life && !painter && drop(), PATIENCE_MS);
    try {
      const [{ createStagePainter }] = await Promise.all([import("../gpu/stagePainter"), nextTick()]);
      if (mine !== life || !canvas.value) return;
      const made = await createStagePainter(canvas.value, () => mine === life && drop());
      if (mine !== life) return made.dispose();
      painter = made;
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
