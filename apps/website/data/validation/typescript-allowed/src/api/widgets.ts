import type { Widget } from "../domain/widget";

export function show(widget: Widget): string {
  return widget.name;
}
