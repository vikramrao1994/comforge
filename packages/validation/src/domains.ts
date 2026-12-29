import { isWithin } from "./paths.ts";
import type { Domain } from "./policy.ts";

/** The domain owning a path: the longest root that is the path itself or a directory above it. */
export function domainOf(path: string, domains: readonly Domain[]): Domain | undefined {
  let best: Domain | undefined;
  for (const d of domains)
    if (isWithin(path, d.root) && (!best || d.root.length > best.root.length)) best = d;
  return best;
}
