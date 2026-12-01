import { Database } from "bun:sqlite";
import type { Shape } from "../ui/types";

export function listShapes(): Shape[] {
  return new Database(":memory:").query("select 'square' as id, 1 as width, 1 as height").all() as Shape[];
}
