import type { Shape } from "@/ui/types";
import { listShapes } from "../storage/db";

export async function loadShapes(): Promise<Shape[]> {
  return listShapes();
}

/** The Rust `geometry` crate compiled to WebAssembly; built output is not committed. */
export async function nativeArea(width: number, height: number): Promise<number> {
  const wasm = await import("../../pkg/geometry.js");
  return wasm.area(width, height);
}
