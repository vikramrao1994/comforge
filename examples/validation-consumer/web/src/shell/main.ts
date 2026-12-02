import { loadShapes } from "@/api/client";
import { render } from "@/ui/view";

export async function start(): Promise<string> {
  return render(await loadShapes());
}
