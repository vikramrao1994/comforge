/**
 * How the site reads a doc's Markdown: one parser (GitHub-flavoured, the dialect the docs are
 * written in and GitHub renders), and the constructs the site refuses because it would show them
 * differently from GitHub or run them. Pure: no file system.
 *
 * The site renders Markdown with Nuxt Content (MDC), which differs from GitHub in places
 * (docs/contributing/website.md#markdown-on-the-site). Where a difference would ship wrong output
 * silently, the build fails here with the file, the line and what to write instead.
 */
import type { Html, Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

const parsed = new Map<string, Root>();

/**
 * The document's syntax tree. Parsing every doc takes most of a second, and a build asks for the
 * same doc more than once (diagrams, checks, search), so each text is parsed once. Callers never
 * modify the tree.
 */
export function parseMarkdown(md: string): Root {
  let tree = parsed.get(md);
  if (!tree) {
    tree = fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as Root;
    parsed.set(md, tree);
  }
  return tree;
}

/** Visits every node with its parent's type. */
export function walk(node: Nodes, visit: (node: Nodes, parent: string) => void, parent = "") {
  visit(node, parent);
  if ("children" in node) for (const c of node.children as Nodes[]) walk(c, visit, node.type);
}

/**
 * Raw HTML elements a doc may use: what GitHub keeps and the site renders the same way. Anything
 * else (script, style, iframe, img, form, …) is refused: GitHub strips most of it, while the site
 * would render it, and a script would run.
 */
export const HTML_ELEMENTS = new Set(["a", "br", "sub", "sup", "kbd", "details", "summary"]);
/** Attributes they may carry. `<a id>` keeps an old anchor (scripts/sync.ts keptAnchors). */
const HTML_ATTRIBUTES = new Set(["id", "href", "title", "open"]);

const ALERT = /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;

/** Why a doc cannot be rendered faithfully, each with its location and what to write instead. */
export function markdownProblems(md: string, source: string): string[] {
  const problems: string[] = [];
  // Every construct refused here contains "<" (HTML) or "[!" (an alert): no parse without one.
  if (!md.includes("<") && !md.includes("[!")) return problems;
  walk(parseMarkdown(md), (node) => {
    const line = node.position?.start.line ?? 0;
    const at = `${source}:${line}`;
    if (node.type === "blockquote") {
      const text = md.slice(node.position?.start.offset, node.position?.end.offset);
      const alert = text.match(ALERT);
      if (alert)
        problems.push(
          `${at}: GitHub alert [!${alert[1]?.toUpperCase()}] is not rendered on the site (it would show "!${alert[1]?.toUpperCase()}" as text); write a blockquote with a bold label instead: > **${alert[1]?.[0]?.toUpperCase()}${alert[1]?.slice(1).toLowerCase()}:** …`,
        );
    }
    if (node.type !== "html") return;
    const value = (node as Html).value;
    for (const tag of value.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[^>]*?)?)\/?>/g)) {
      const name = (tag[1] as string).toLowerCase();
      if (!HTML_ELEMENTS.has(name)) {
        problems.push(
          `${at}: raw HTML <${name}> is not allowed in docs (allowed: ${[...HTML_ELEMENTS].join(", ")}); use Markdown`,
        );
        continue;
      }
      for (const attr of (tag[2] ?? "").matchAll(
        /([^\s=/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g,
      )) {
        const key = (attr[1] as string).toLowerCase();
        const val = (attr[2] ?? "").replace(/^["']|["']$/g, "");
        if (!HTML_ATTRIBUTES.has(key))
          problems.push(`${at}: attribute ${key} on <${name}> is not allowed in docs`);
        else if (/^\s*(javascript|data|vbscript):/i.test(val))
          problems.push(`${at}: <${name} ${key}> uses a ${val.split(":")[0]}: URL`);
      }
    }
  });
  return problems;
}
