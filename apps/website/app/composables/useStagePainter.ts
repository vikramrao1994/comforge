import type { StagePainter } from "../gpu/stagePainter";
import { framePace } from "../utils/framePace";
import type { Shape } from "../utils/handoffMotion";

/** How long a device may take to answer before the page stops waiting for it. */
const PATIENCE_MS = 10_000;
/** A request that no device has answered yet, of this visit to the page or an earlier one: there is one at most. */
let unanswered = false;

/**
 * The life of the hero's WebGPU drawing (issue #227, R4 and R5). **Off by default**: the SVG is the page's
 * drawing until people and real phones have been shown to gain from this one (docs/reports/homepage-008.md);
 * `?renderer=webgpu` asks for it.
 *
 * A session is one gesture of the reader: a step chosen, or Play and the steps that follow. In a session the
 * device is asked for once. Whatever fails, the SVG under it is the picture for the rest of that session, and
 * only another gesture asks again; not even that while an earlier request is still unanswered, because a
 * request cannot be taken back and would leave a second device. What answers late is disposed of.
 */
export function useStagePainter() {
  const canvas = ref<HTMLCanvasElement | null>(null);
  const wanted = ref(false);
  const lit = ref(false);
  let painter: StagePainter | null = null;
  let patience: ReturnType<typeof setTimeout> | null = null;
  /** Another number is another device: what an older one still answers is not heard. */
  let life = 0;
  /** The step on screen: a frame of an earlier one never makes the canvas visible. */
  let step = 0;
  let failed = false;
  let busy = false;
  let due = framePace();

  /** Back to the SVG, with nothing held and nothing pending. */
  function drop() {
    life++;
    if (patience) clearTimeout(patience);
    patience = null;
    painter?.dispose();
    painter = null;
    busy = false;
    wanted.value = lit.value = false;
    window.removeEventListener("resize", drop);
  }
  function fail() {
    failed = true;
    drop();
  }
  /** `now`: the time of a frame on the way, which is left out if it is not due or the device still draws the one before. */
  function paint(shapes: () => readonly Shape[], now?: number) {
    if (!painter || (now !== undefined && (!due(now) || busy))) return;
    busy = true;
    const [mine, at] = [life, step];
    try {
      painter.paint(shapes()).then((clean) => {
        if (mine !== life) return;
        busy = false;
        if (!clean) fail();
        else if (at === step) lit.value = true;
      });
    } catch {
      fail();
    }
  }
  /** A step begins to move. `gesture`: the reader's own, not one that Play goes on to. `still`: what to draw first. */
  async function ask(gesture: boolean, still: () => readonly Shape[]) {
    step++;
    due = framePace();
    if (gesture) failed = false;
    if (wanted.value || failed || unanswered || !("gpu" in navigator)) return;
    if (new URLSearchParams(window.location.search).get("renderer") !== "webgpu") return;
    const mine = ++life;
    wanted.value = true;
    unanswered = true;
    patience = setTimeout(() => mine === life && !painter && fail(), PATIENCE_MS);
    try {
      const [{ createStagePainter }] = await Promise.all([import("../gpu/stagePainter"), nextTick()]);
      if (mine !== life || !canvas.value) return;
      const made = await createStagePainter(canvas.value, () => mine === life && fail());
      if (mine !== life) return made.dispose();
      painter = made;
      // Its size and its inks are read once, when it is made.
      window.addEventListener("resize", drop);
      paint(still);
    } catch {
      if (mine === life) fail();
    } finally {
      unanswered = false;
    }
  }
  const mode = useColorMode();
  watch(() => mode.value, drop);
  onBeforeUnmount(drop);
  return { canvas, wanted, lit, ask, paint, drop };
}
