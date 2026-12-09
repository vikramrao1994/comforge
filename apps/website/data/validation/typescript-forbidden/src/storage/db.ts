import type { Widget } from "../domain/widget";

export function findWidget(id: string): Widget {
  return { id, name: "widget" };
}
