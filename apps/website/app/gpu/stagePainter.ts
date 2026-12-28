/**
 * Draws the handoff's shapes with WebGPU (issue #227, R4). Imported only when a reader sets a step in
 * motion. One device, one canvas, one pipeline; it holds no clock and draws only when told to.
 */
import { effect, frame, type Gpu, init, surface } from "vgpu";
import { BOX, INKS, MAX_SHAPES, type Shape } from "../utils/handoffMotion";
import shader from "./handoff.wgsl";

export interface StagePainter {
  /** Whether the frame reached the canvas without an error. May throw: a lost device cannot draw. */
  paint(shapes: readonly Shape[]): Promise<boolean>;
  dispose(): void;
}
/** Where the shapes begin in the uniform array (handoff.wgsl). */
const FIRST = 2 + INKS;
/** How many shapes share a box, and how far a shape can be seen outside itself: its shadow and its soft edge. */
const [RUN, HALO] = [8, 4];
/** The whole picture: about 512 by 384 physical pixels, whatever the screen. */
const MAX_PIXELS = 512 * 384;

/** The drawing's inks as the page resolves them, in either theme. */
function inksOf(el: Element): number[][] {
  const probe = el.appendChild(document.createElement("i"));
  const c = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const inks = Array.from({ length: INKS }, (_, i) => {
    if (!c) return [0, 0, 0, 0];
    c.clearRect(0, 0, 1, 1);
    probe.className = `i${i}`;
    c.fillStyle = getComputedStyle(probe).fill;
    c.fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].map((v) => v / 255);
  });
  probe.remove();
  return inks;
}

export async function createStagePainter(canvas: HTMLCanvasElement, onFailure: () => void): Promise<StagePainter> {
  const gpu: Gpu = await init();
  // `Frame.done` never rejects: what goes wrong is told here, and to the device's own listeners.
  let failed = false;
  const fail = () => {
    failed = true;
    onFailure();
  };
  gpu.onError(fail);
  gpu.gpu.addEventListener("uncapturederror", fail);
  void gpu.lost.then(fail);
  try {
    const css = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (css.width * css.height)));
    const size = [Math.round(css.width * scale), Math.round(css.height * scale)] as const;
    const out = surface(gpu, canvas, { size, clearColor: [0, 0, 0, 0] });
    const figures = effect(gpu, shader);
    await figures.compile(out);
    // One array for every frame: a hundred new ones each time are garbage that a slow phone stops for.
    const params: number[][] = [
      [size[0] / BOX.w, BOX.y, 0, 0],
      [BOX.w, BOX.h, 0, 0],
      ...inksOf(canvas.parentElement ?? canvas),
      ...Array.from({ length: 2 * MAX_SHAPES + MAX_SHAPES / RUN }, () => [0, 0, 0, 0]),
    ];
    const put = (at: number, a: number, b: number, c: number, d: number) => {
      const v = params[at];
      if (v) [v[0], v[1], v[2], v[3]] = [a, b, c, d];
    };
    return {
      dispose: () => gpu.dispose(),
      paint(shapes) {
        const count = shapes.length;
        if (count > MAX_SHAPES) throw new Error("too many shapes");
        put(0, size[0] / BOX.w, BOX.y, count, 0);
        let [l, r, t, b] = [1e3, -1e3, 1e3, -1e3];
        for (let i = 0; i < count; i++) {
          const [x, y, w, h, corner, turn, ink, joined] = shapes[i] as Shape;
          const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
          put(FIRST + 2 * i, x, y, joined ? -w : w, h);
          put(FIRST + 1 + 2 * i, c, s, corner, ink);
          const [ex, ey] = [Math.abs(c) * w + Math.abs(s) * h + HALO, Math.abs(s) * w + Math.abs(c) * h + HALO];
          [l, r, t, b] = [Math.min(l, x - ex), Math.max(r, x + ex), Math.min(t, y - ey), Math.max(b, y + ey)];
          if (i % RUN < RUN - 1 && i < count - 1) continue;
          put(FIRST + 2 * MAX_SHAPES + Math.floor(i / RUN), (l + r) / 2, (t + b) / 2, (r - l) / 2, (b - t) / 2);
          [l, r, t, b] = [1e3, -1e3, 1e3, -1e3];
        }
        figures.set({ params });
        frame(gpu, (f) => f.pass(out, figures));
        return gpu.settled().then(() => !failed);
      },
    };
  } catch (error) {
    gpu.dispose();
    throw error;
  }
}
