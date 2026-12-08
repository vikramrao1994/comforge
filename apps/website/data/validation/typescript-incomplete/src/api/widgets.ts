import type { Widget } from "../domain/widget";
import { schema } from "./generated/schema";

export function show(widget: Widget): string {
  return schema.parse(widget).name;
}
