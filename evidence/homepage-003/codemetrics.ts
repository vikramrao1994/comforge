// Code metrics for apps/website, same method before and after (homepage-003).
// usage: bun codemetrics.ts <siteDir> <out.json>
// Lines are non-blank lines. SFC blocks are split on their top-level <script>, <template>, <style>
// tags. "Branches" counts template directives v-if/v-else-if/v-for/v-show and script
// if/else if/?/&&/||/case/for/while/catch (a transparent proxy for complexity, not a parser).
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [site, out] = process.argv.slice(2) as [string, string];
const tracked = execSync("git ls-files", { cwd: site, encoding: "utf8" }).trim().split("\n");
const nonBlank = (t: string) => t.split("\n").filter((l) => l.trim() !== "").length;
const kind = (f: string) =>
  f.startsWith("tests/") ? "test" : f.startsWith("data/") || f.startsWith("content/") || f === "bun.lock" ? "fixture/data/generated" : /\.(vue|ts|css)$/.test(f) ? "handwritten" : "other";

const totals: Record<string, { files: number; lines: number }> = {};
for (const f of tracked) {
  const k = kind(f);
  totals[k] ??= { files: 0, lines: 0 };
  totals[k].files++;
  try {
    totals[k].lines += nonBlank(readFileSync(path.join(site, f), "utf8"));
  } catch {}
}
const block = (t: string, tag: string) => {
  const m = t.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*)</${tag}>`));
  return m ? (m[1] as string) : "";
};
const sfcs = tracked
  .filter((f) => f.endsWith(".vue"))
  .map((f) => {
    const t = readFileSync(path.join(site, f), "utf8");
    const script = block(t, "script");
    const style = block(t, "style");
    const template = t.replace(/<script[\s\S]*?<\/script>/, "").replace(/<style[\s\S]*?<\/style>/, "");
    const tplBranches = (template.match(/\bv-(?:if|else-if|for|show)=/g) ?? []).length;
    const scriptBranches = (script.match(/\bif\s*\(|\?\s|&&|\|\||\bcase\b|\bfor\s*\(|\bwhile\s*\(|\bcatch\b/g) ?? []).length;
    return {
      file: f,
      total: nonBlank(t),
      script: nonBlank(script),
      template: nonBlank(template),
      style: nonBlank(style),
      templateBranches: tplBranches,
      scriptBranches,
      watchers: (script.match(/\bwatch\(/g) ?? []).length,
      listeners: (script.match(/addEventListener\(/g) ?? []).length,
      observers: (script.match(/new IntersectionObserver\(/g) ?? []).length,
      timers: (script.match(/setTimeout\(/g) ?? []).length,
    };
  })
  .sort((a, b) => b.total - a.total);

// Local import graph (relative and ~/ imports) for cycle detection.
const src = tracked.filter((f) => /^(app|lib|scripts)\/.*\.(vue|ts)$/.test(f));
const edges: Record<string, string[]> = {};
for (const f of src) {
  const t = readFileSync(path.join(site, f), "utf8");
  edges[f] = [...t.matchAll(/from\s+["']((?:\.{1,2}|~)\/[^"']+)["']/g)]
    .map((m) => {
      const spec = (m[1] as string).replace(/^~\//, "app/");
      const base = spec.startsWith("app/") ? spec : path.join(path.dirname(f), spec);
      return [base, `${base}.ts`, `${base}.vue`].find((c) => src.includes(c)) ?? null;
    })
    .filter((x): x is string => x !== null);
}
const cycles: string[][] = [];
const visit = (n: string, stack: string[]) => {
  if (stack.includes(n)) {
    cycles.push([...stack.slice(stack.indexOf(n)), n]);
    return;
  }
  for (const m of edges[n] ?? []) visit(m, [...stack, n]);
};
for (const n of src) visit(n, []);

// Pairs of identical non-trivial lines across SFC scripts (duplicate logic, a coarse signal).
const seen = new Map<string, Set<string>>();
for (const s of sfcs) {
  const t = block(readFileSync(path.join(site, s.file), "utf8"), "script");
  for (const l of t.split("\n").map((x) => x.trim()))
    if (l.length > 24 && !l.startsWith("//") && !l.startsWith("*") && !l.startsWith("import")) {
      if (!seen.has(l)) seen.set(l, new Set());
      seen.get(l)?.add(s.file);
    }
}
const duplicateLines = [...seen].filter(([, f]) => f.size > 1).map(([l, f]) => ({ line: l, files: [...f] }));

const result = { totals, sfcs, importCycles: cycles.length, duplicateScriptLines: duplicateLines };
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ totals, top: sfcs.slice(0, 8), cycles, duplicateLines }, null, 1));
