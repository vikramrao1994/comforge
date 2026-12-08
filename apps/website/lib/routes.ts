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

/**
 * The id the site gives a heading whose GitHub anchor is `fragment`. Nuxt Content starts from the
 * same slug (github-slugger), then collapses repeated hyphens, trims them and prefixes a leading
 * digit with "_" ("2. Run it" → GitHub `2-run-it`, site `_2-run-it`). A Markdown link keeps the
 * GitHub form, so it works on GitHub; the site rewrites it with this.
 */
export function siteAnchor(fragment: string): string {
  return fragment.replace(/-+/g, "-").replace(/^-|-$/g, "").replace(/^(\d)/, "_$1");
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
 * - absolute URLs and mailto are kept; an in-page anchor becomes the site's heading id;
 * - a link to another doc becomes its route, its anchor the site's heading id;
 * - a link into docs/assets becomes the copied static asset;
 * - any other repository path becomes a GitHub URL on main (a directory a tree URL).
 */
export function resolveDocLink(href: string, ctx: LinkContext, image = false): string {
  if (href.startsWith("#")) return `#${siteAnchor(href.slice(1))}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return href;
  const [rawPath, anchor] = href.split("#", 2);
  const hash = anchor !== undefined ? `#${anchor}` : "";
  const siteHash = anchor !== undefined ? `#${siteAnchor(anchor)}` : "";
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(ctx.source), rawPath));
  if (target.startsWith("..")) return href;
  if (target.startsWith("docs/assets/"))
    return `/docs-assets/${target.slice("docs/assets/".length)}`;
  const asDoc = target.endsWith(".md") ? target : null;
  if (asDoc && ctx.known.has(asDoc)) return `${docRoute(asDoc)}${siteHash}`;
  const asDir = `${target.replace(/\/$/, "")}/README.md`;
  if (!asDoc && ctx.known.has(asDir)) return `${docRoute(asDir)}${siteHash}`;
  const isDir = rawPath.endsWith("/") || !path.posix.extname(target);
  const kind = image ? "raw" : isDir ? "tree" : "blob";
  return `${ctx.github}/${kind}/main/${target}${hash}`;
}
