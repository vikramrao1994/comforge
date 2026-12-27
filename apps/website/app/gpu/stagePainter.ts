/**
 * Draws the handoff's shapes with WebGPU (issue #227, R4). Imported only when a reader sets a step in
 * motion. One device, one canvas, one pipeline; it holds no clock and draws only when told to.
 */
import { effect, frame, type Gpu, init, surface } from "vgpu";
import { BOX, type Shape } from "../utils/handoffMotion";
import shader from "./handoff.wgsl";

export interface StagePainter {
  paint(shapes: readonly Shape[]): Promise<void>;
  lost: Promise<unknown>;
  dispose(): void;
}
const MAX_SHAPES = 48;
/** The whole picture: about 512 by 384 physical pixels, whatever the screen. */
const MAX_PIXELS = 512 * 384;

/** The drawing's inks as the page resolves them, in either theme. */
function inksOf(el: Element): number[][] {
  const probe = el.appendChild(document.createElement("i"));
  const c = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const inks = Array.from({ length: 10 }, (_, i) => {
    if (!c) return [0, 0, 0, 0];
    c.clearRect(0, 0, 1, 1);
    probe.style.color = `var(--ink-${i})`;
    c.fillStyle = getComputedStyle(probe).color;
    c.fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].map((v) => v / 255);
  });
  probe.remove();
  return inks;
}

export async function createStagePainter(canvas: HTMLCanvasElement): Promise<StagePainter> {
  const gpu: Gpu = await init();
  try {
    const css = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (css.width * css.height)));
    const size = [Math.round(css.width * scale), Math.round(css.height * scale)] as const;
    const out = surface(gpu, canvas, { size, clearColor: [0, 0, 0, 0] });
    const figures = effect(gpu, shader);
    await figures.compile(out);
    const inks = inksOf(canvas.parentElement ?? canvas);
    return {
      lost: gpu.lost,
      dispose: () => gpu.dispose(),
      paint(shapes) {
        const packed = Array.from({ length: 2 * MAX_SHAPES }, () => [0, 0, 0, 0]);
        shapes.slice(0, MAX_SHAPES).forEach(([x, y, w, h, r, turn, ink], i) => {
          const t = (turn * Math.PI) / 180;
          packed[2 * i] = [x, y, w, h];
          packed[2 * i + 1] = [Math.cos(t), Math.sin(t), r, ink];
        });
        figures.set({ params: { view: [size[0] / BOX.w, BOX.y, shapes.length, 0], size: [BOX.w, BOX.h, 0, 0], inks, shapes: packed } });
        return frame(gpu, (f) => f.pass(out, figures)).done;
      },
    };
  } catch (error) {
    gpu.dispose();
    throw error;
  }
}
