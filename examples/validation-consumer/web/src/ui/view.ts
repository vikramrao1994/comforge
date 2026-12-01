import type { Shape } from "./types";

export function render(shapes: Shape[]): string {
  return shapes.map((s) => `${s.id}: ${s.width}x${s.height}`).join("\n");
}
