import { isWithin } from "./paths.js";
/** The domain owning a path: the longest root that is the path itself or a directory above it. */
export function domainOf(path, domains) {
    let best;
    for (const d of domains)
        if (isWithin(path, d.root) && (!best || d.root.length > best.root.length))
            best = d;
    return best;
}
