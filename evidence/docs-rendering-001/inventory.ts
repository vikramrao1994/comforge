/**
 * `bun evidence/docs-rendering-001/inventory.ts [out.json]` — every Mermaid fence and every
 * GitHub-flavoured Markdown construct in docs/, found with the site's own parser
 * (apps/website/lib/markdown.ts; run `bun install` in apps/website first). Writes the diagram
 * inventory and the feature counts behind the parity table of docs/reports/docs-rendering-001.md.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Code, Html, Image, ListItem, Nodes } from "mdast";
import { assetUrl, budgetFor, findDiagrams, sourceProblems } from "../../apps/website/lib/diagrams";
import { markdownProblems, parseMarkdown, walk } from "../../apps/website/lib/markdown";
import { docRoute } from "../../apps/website/lib/routes";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const files = (readdirSync(path.join(REPO, "docs"), { recursive: true }) as string[])
  .filter((f) => f.endsWith(".md"))
  .map((f) => `docs/${f}`)
  .sort();

const diagrams = files.flatMap((f) =>
  findDiagrams(readFileSync(path.join(REPO, f), "utf8"), f).map((d) => ({
    path: d.source,
    line: d.line,
    heading: d.heading,
    type: d.kind,
    title: d.title,
    digest: d.digest,
    route: docRoute(d.source),
    light: assetUrl(d.digest, "light"),
    dark: assetUrl(d.digest, "dark"),
    budget: budgetFor(d),
    problems: sourceProblems(d),
  })),
);

const features = new Map<string, Set<string>>();
const note = (k: string, f: string) => features.set(k, (features.get(k) ?? new Set()).add(f));
const languages = new Map<string, number>();
for (const f of files) {
  const md = readFileSync(path.join(REPO, f), "utf8");
  walk(parseMarkdown(md), (node: Nodes, parent) => {
    if (node.type === "table") note("table", f);
    if (node.type === "list" && parent === "listItem") note("nested list", f);
    if (node.type === "listItem" && typeof (node as ListItem).checked === "boolean")
      note("task list", f);
    if (node.type === "footnoteReference") note("footnote", f);
    if (node.type === "delete") note("strikethrough", f);
    if (node.type === "image")
      note(/^https?:/.test((node as Image).url) ? "image (remote)" : "image (relative)", f);
    if (node.type === "blockquote") {
      const text = md.slice(node.position?.start.offset, node.position?.end.offset);
      note(/^>\s*\[!\w+\]/.test(text) ? "GitHub alert" : "blockquote", f);
    }
    if (node.type === "html")
      for (const m of (node as Html).value.matchAll(/<!--|<([a-zA-Z][\w-]*)/g))
        note(m[0] === "<!--" ? "HTML comment" : `HTML <${(m[1] as string).toLowerCase()}>`, f);
    if (node.type === "code") {
      const c = node as Code;
      languages.set(c.lang ?? "(none)", (languages.get(c.lang ?? "(none)") ?? 0) + 1);
      if (c.value.split("\n").some((l) => l.length > 120)) note("code line over 120 characters", f);
      if (parent !== "root") note(`code block inside ${parent}`, f);
    }
    if (node.type === "inlineMath" || node.type === "math") note("math", f);
  });
}

const out = {
  schema: "comforge-docs-rendering-inventory/v1",
  files: files.length,
  diagrams,
  features: Object.fromEntries(
    [...features].sort((a, b) => b[1].size - a[1].size).map(([k, v]) => [k, { files: v.size, examples: [...v].slice(0, 3) }]),
  ),
  languages: Object.fromEntries([...languages].sort((a, b) => b[1] - a[1])),
  markdownProblems: files.flatMap((f) => markdownProblems(readFileSync(path.join(REPO, f), "utf8"), f)),
};
const json = `${JSON.stringify(out, null, 2)}\n`;
if (process.argv[2]) writeFileSync(process.argv[2], json);
else process.stdout.write(json);
