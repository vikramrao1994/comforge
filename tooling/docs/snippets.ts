/**
 * `bun tooling/docs/snippets.ts [--check]` — keeps code shown in the docs identical to the
 * executable examples it comes from (`bun run docs:snippets`).
 *
 * In a Markdown page, a snippet is a marker comment immediately followed by a fenced block:
 *
 *   <!-- snippet: examples/typescript/secure-agent-workflow/src/check.ts#check -->
 *   ```ts [src/check.ts]
 *   …generated…
 *   ```
 *
 * The block's content is the named `// #region <name>` … `// #endregion <name>` of the file
 * (or the whole file without `#name`), with every region marker line removed and the common
 * indentation stripped. The info string is the language from the extension and, in brackets, the
 * path relative to the example's directory, which the website shows as the block's filename.
 * Without `--check` the blocks are rewritten in place; with it, drift is reported.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "../..");
const MARKER = /^<!--\s*snippet:\s*([^\s#]+)(?:#([a-z][a-z0-9-]*))?\s*-->\s*$/;
const REGION_LINE = /^\s*\/\/ #(region|endregion)\b.*$/;
const LANGUAGES: Record<string, string> = {
  ".ts": "ts",
  ".json": "json",
  ".sh": "sh",
  ".yml": "yaml",
};
/** Where snippets may appear. */
const SCOPES = ["docs", "examples/typescript", "README.md"];

export class SnippetError extends Error {}

/** The text of `#region name` in `source` (the whole file when `name` is undefined). */
export function extractRegion(source: string, name?: string): string {
  const lines = source.replace(/\n$/, "").split("\n");
  let body: string[];
  if (!name) body = lines;
  else {
    const start = lines.findIndex((l) => new RegExp(`^\\s*// #region ${name}\\s*$`).test(l));
    if (start < 0) throw new SnippetError(`no "// #region ${name}"`);
    const end = lines.findIndex(
      (l, i) => i > start && new RegExp(`^\\s*// #endregion ${name}\\s*$`).test(l),
    );
    if (end < 0) throw new SnippetError(`region "${name}" is never closed`);
    body = lines.slice(start + 1, end);
  }
  body = body.filter((l) => !REGION_LINE.test(l));
  while (body.length && body[0]?.trim() === "") body.shift();
  while (body.length && body.at(-1)?.trim() === "") body.pop();
  const indent = Math.min(
    ...body.filter((l) => l.trim()).map((l) => (l.match(/^ */) as RegExpMatchArray)[0].length),
  );
  return body.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
}

/** The example directory owning `file`: the nearest ancestor holding a package.json. */
function exampleRoot(file: string): string {
  let dir = path.dirname(file);
  while (dir.startsWith(REPO_ROOT) && dir !== REPO_ROOT) {
    if (existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  return path.dirname(file);
}

export type SnippetUse = { page: string; line: number; source: string; region?: string };

/** Renders every snippet of one page; returns the new text and the snippets it holds. */
export function renderSnippets(
  page: string,
  text: string,
  readSource: (rel: string) => string | undefined = (rel) => {
    const abs = path.join(REPO_ROOT, rel);
    return existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
  },
): { text: string; uses: SnippetUse[]; problems: string[] } {
  const lines = text.split("\n");
  const out: string[] = [];
  const uses: SnippetUse[] = [];
  const problems: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    out.push(line);
    const m = line.match(MARKER);
    if (!m) continue;
    const [, rel, region] = m as unknown as [string, string, string | undefined];
    const where = `${page}:${i + 1}`;
    uses.push({ page, line: i + 1, source: rel, region });
    const fence = lines[i + 1] ?? "";
    if (!fence.startsWith("```")) {
      problems.push(`${where}: a snippet marker must be followed directly by a fenced block`);
      continue;
    }
    const close = lines.findIndex((l, j) => j > i + 1 && l.startsWith("```"));
    if (close < 0) {
      problems.push(`${where}: the snippet's fenced block is never closed`);
      continue;
    }
    if (!rel.startsWith("examples/")) {
      problems.push(`${where}: snippets come from examples/ only (found ${rel})`);
      continue;
    }
    const source = readSource(rel);
    if (source === undefined) {
      problems.push(`${where}: ${rel} does not exist`);
      continue;
    }
    let body: string;
    try {
      body = extractRegion(source, region);
    } catch (e) {
      problems.push(`${where}: ${rel}: ${(e as Error).message}`);
      continue;
    }
    const abs = path.join(REPO_ROOT, rel);
    const title = path.relative(exampleRoot(abs), abs).split(path.sep).join("/");
    const lang = LANGUAGES[path.extname(rel)] ?? "text";
    out.push(`\`\`\`${lang} [${title}]`, ...body.split("\n"), "```");
    i = close;
  }
  return { text: out.join("\n"), uses, problems };
}

function markdownFiles(): string[] {
  const files: string[] = [];
  for (const scope of SCOPES) {
    const abs = path.join(REPO_ROOT, scope);
    if (!existsSync(abs)) continue;
    if (scope.endsWith(".md")) files.push(scope);
    else
      for (const f of readdirSync(abs, { recursive: true, encoding: "utf8" }))
        if (f.endsWith(".md") && !f.includes("node_modules")) files.push(path.join(scope, f));
  }
  return files.sort();
}

/** Every snippet use in the repository's Markdown, and the problems (drift included). */
export function checkSnippets(): string[] {
  const problems: string[] = [];
  for (const page of markdownFiles()) {
    const text = readFileSync(path.join(REPO_ROOT, page), "utf8");
    if (!text.includes("<!-- snippet:")) continue;
    const r = renderSnippets(page, text);
    problems.push(...r.problems);
    if (r.problems.length === 0 && r.text !== text)
      problems.push(`${page}: a snippet differs from its example; run bun run docs:snippets`);
  }
  return problems;
}

export function listSnippetUses(): SnippetUse[] {
  return markdownFiles().flatMap((page) => {
    const text = readFileSync(path.join(REPO_ROOT, page), "utf8");
    return text.includes("<!-- snippet:") ? renderSnippets(page, text).uses : [];
  });
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  if (check) {
    const problems = checkSnippets();
    for (const p of problems) console.error(`✗ ${p}`);
    process.exit(problems.length ? 1 : 0);
  }
  let changed = 0;
  const problems: string[] = [];
  for (const page of markdownFiles()) {
    const abs = path.join(REPO_ROOT, page);
    const text = readFileSync(abs, "utf8");
    if (!text.includes("<!-- snippet:")) continue;
    const r = renderSnippets(page, text);
    problems.push(...r.problems);
    if (r.problems.length === 0 && r.text !== text) {
      writeFileSync(abs, r.text);
      changed++;
      console.log(`updated ${page}`);
    }
  }
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(`${listSnippetUses().length} snippets, ${changed} page(s) updated`);
  process.exit(problems.length ? 1 : 0);
}
