/**
 * Where each repository document lives on the site, and how a link inside it resolves.
 * Pure (no I/O) so the unit tests cover it directly.
 */
import path from "node:path";

/** docs/reference → /docs/api, docs/integrations → /integrations, every other doc under /docs. */
export function docRoute(source: string): string {
  if (!source.startsWith("docs/") || !source.endsWith(".md"))
    throw new Error(`not a doc: ${source}`);
  let rel = source.slice("docs/".length, -".md".length);
  if (rel === "README") return "/docs";
  if (rel.endsWith("/README")) rel = rel.slice(0, -"/README".length);
  if (rel === "reference" || rel.startsWith("reference/"))
    return `/docs/api${rel.slice("reference".length)}`;
  if (rel === "integrations" || rel.startsWith("integrations/")) return `/${rel}`;
  return `/docs/${rel}`;
}

export interface LinkContext {
  /** The document the link appears in (repository-relative). */
  source: string;
  /** Every doc that has a route. */
  known: Set<string>;
  /** https://github.com/<owner>/<repo> */
  github: string;
}

/**
 * Resolves one link target:
 * - absolute URLs, mailto and in-page anchors are kept;
 * - a link to another doc becomes its route (anchor kept);
 * - a link into docs/assets becomes the copied static asset;
 * - any other repository path becomes a GitHub URL on main (a directory a tree URL).
 */
export function resolveDocLink(href: string, ctx: LinkContext, image = false): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("//"))
    return href;
  const [rawPath, anchor] = href.split("#", 2);
  const hash = anchor !== undefined ? `#${anchor}` : "";
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(ctx.source), rawPath));
  if (target.startsWith("..")) return href;
  if (target.startsWith("docs/assets/"))
    return `/docs-assets/${target.slice("docs/assets/".length)}`;
  const asDoc = target.endsWith(".md") ? target : null;
  if (asDoc && ctx.known.has(asDoc)) return `${docRoute(asDoc)}${hash}`;
  const asDir = `${target.replace(/\/$/, "")}/README.md`;
  if (!asDoc && ctx.known.has(asDir)) return `${docRoute(asDir)}${hash}`;
  const isDir = rawPath.endsWith("/") || !path.posix.extname(target);
  const kind = image ? "raw" : isDir ? "tree" : "blob";
  return `${ctx.github}/${kind}/main/${target}${hash}`;
}
