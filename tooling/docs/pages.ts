/**
 * `bun run validate pages` — the documentation's page manifest (`docs/pages.json`) and the
 * contracts it carries. `bun tooling/docs/pages.ts --anchors` prints every page's heading anchors
 * (the format of the frozen fixture `tests/docs/fixtures/doc-anchors.json`).
 *
 * The manifest is the one place that says, for every page under `docs/`:
 * - where it sits in the site's navigation (`group`, optional `sub`), in reading order;
 * - what kind of page it is (`type`, after Diátaxis: tutorial, how-to, reference, explanation,
 *   plus index, reproduction, evidence and project pages);
 * - for a tutorial or how-to, the one task it owns (`task`, unique), who it is for
 *   (`audience`) and the interfaces it shows (`interfaces`);
 * - search synonyms (`keywords`) for words a reader types that the page does not use.
 * The website's sidebar, breadcrumbs, previous/next links and search read it (the site's content
 * adapter, scripts/sync.ts); URLs still follow the file path, so no page moves.
 *
 * Checks (each a deterministic property, not a judgement of the prose):
 * - every page under docs/ (except recipe fixtures) is listed exactly once, and nothing else is;
 * - groups, subs, types, audiences and interfaces come from the declared vocabularies;
 * - a tutorial or how-to has a unique task, an audience and at least one interface, and the
 *   sections the authoring contract requires (docs/contributing/writing.md#page-types):
 *   "Before you begin", at least one numbered step ("## 1. …"), a "Verify…" section,
 *   "Troubleshooting" and "Next steps";
 * - every heading anchor frozen in tests/docs/fixtures/doc-anchors.json still exists on its page,
 *   as a heading or as an explicit `<a id="…"></a>`: a link into the docs from a README, a
 *   package, an agent's context or another site keeps working after a page is rewritten.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { REPO } from "./contracts";
import { anchors } from "./links";

export const MANIFEST = "docs/pages.json";
export const ANCHORS_FIXTURE = "tests/docs/fixtures/doc-anchors.json";
export const PAGE_TYPES = [
  "index",
  "tutorial",
  "how-to",
  "reference",
  "explanation",
  "reproduction",
  "evidence",
  "project",
] as const;
export const AUDIENCES = [
  "evaluator",
  "agent-user",
  "sdk-developer",
  "maintainer",
  "host-operator",
  "contributor",
] as const;
export const INTERFACES = ["cli", "typescript", "mcp", "agent-config", "ci"] as const;
/** Sections a tutorial or how-to must have, as h2 headings (matched case-insensitively). */
export const REQUIRED_SECTIONS: { name: string; pattern: RegExp }[] = [
  { name: "Before you begin", pattern: /^before you begin$/i },
  { name: "a numbered step (## 1. …)", pattern: /^1\.\s+\S/ },
  { name: "Verify…", pattern: /^verify\b/i },
  { name: "Troubleshooting", pattern: /^troubleshooting$/i },
  { name: "Next steps", pattern: /^next steps$/i },
];

export interface PageGroup {
  id: string;
  title: string;
  /** Previous/next links follow the group's order (a reading sequence). */
  sequence?: boolean;
  subs?: { id: string; title: string; sequence?: boolean }[];
}

export interface PageEntry {
  source: string;
  group: string;
  sub?: string;
  type: (typeof PAGE_TYPES)[number];
  task?: string;
  audience?: (typeof AUDIENCES)[number][];
  interfaces?: (typeof INTERFACES)[number][];
  /** Shorter title for the sidebar; the page's h1 stays its title everywhere else. */
  label?: string;
  keywords?: string[];
}

export interface PageManifest {
  schema: "comforge-docs-pages/v1";
  groups: PageGroup[];
  pages: PageEntry[];
}

const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");

export function loadManifest(root = REPO): PageManifest {
  return JSON.parse(readFileSync(path.join(root, MANIFEST), "utf8")) as PageManifest;
}

/** Every Markdown page the website publishes: docs/**.md except the recipes' fixture trees. */
export function docPages(root = REPO): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.posix.join(rel, e.name);
      if (e.isDirectory()) {
        if (child !== "docs/recipes/fixtures") walk(child);
      } else if (child.endsWith(".md")) out.push(child);
    }
  };
  walk("docs");
  return out.sort();
}

/** The text of every h2 heading, outside fenced code. */
export function h2Headings(markdown: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (line.trimStart().startsWith("```")) fenced = !fenced;
    if (fenced) continue;
    const m = line.match(/^##\s+(.*?)\s*$/);
    if (m) out.push((m[1] as string).replace(/`/g, ""));
  }
  return out;
}

/** Problems with a manifest against the pages that exist (pure, for tests). */
export function manifestProblems(
  manifest: PageManifest,
  pages: string[],
  text: (source: string) => string,
): string[] {
  const problems: string[] = [];
  if (manifest.schema !== "comforge-docs-pages/v1")
    problems.push(`${MANIFEST}: schema must be comforge-docs-pages/v1`);
  const groups = new Map(manifest.groups.map((g) => [g.id, g]));
  const seen = new Map<string, number>();
  const tasks = new Map<string, string>();
  const known = new Set(pages);
  for (const p of manifest.pages) {
    seen.set(p.source, (seen.get(p.source) ?? 0) + 1);
    const where = `${MANIFEST}: ${p.source}`;
    if (!known.has(p.source)) {
      problems.push(`${where} is listed but is not a page under docs/`);
      continue;
    }
    const group = groups.get(p.group);
    if (!group) problems.push(`${where}: unknown group ${p.group}`);
    else if (p.sub && !group.subs?.some((s) => s.id === p.sub))
      problems.push(`${where}: group ${p.group} has no sub ${p.sub}`);
    else if (!p.sub && group.subs?.length) problems.push(`${where}: group ${p.group} needs a sub`);
    if (!PAGE_TYPES.includes(p.type)) problems.push(`${where}: unknown type ${p.type}`);
    for (const a of p.audience ?? [])
      if (!AUDIENCES.includes(a)) problems.push(`${where}: unknown audience ${a}`);
    for (const i of p.interfaces ?? [])
      if (!INTERFACES.includes(i)) problems.push(`${where}: unknown interface ${i}`);
    if (p.task !== undefined) {
      const other = tasks.get(p.task);
      if (other) problems.push(`${where}: task ${p.task} is already owned by ${other}`);
      tasks.set(p.task, p.source);
    }
    if (p.type === "tutorial" || p.type === "how-to") {
      if (!p.task) problems.push(`${where}: a ${p.type} names the one task it owns (task)`);
      if (!p.audience?.length) problems.push(`${where}: a ${p.type} names its audience`);
      if (!p.interfaces?.length) problems.push(`${where}: a ${p.type} names its interfaces`);
      const headings = h2Headings(text(p.source));
      for (const s of REQUIRED_SECTIONS)
        if (!headings.some((h) => s.pattern.test(h)))
          problems.push(`${p.source}: a ${p.type} needs a section: ${s.name}`);
    }
  }
  for (const [source, n] of seen)
    if (n > 1) problems.push(`${MANIFEST}: ${source} is listed ${n} times`);
  for (const page of pages)
    if (!seen.has(page)) problems.push(`${MANIFEST}: ${page} is not listed (give it a group)`);
  return problems;
}

/** Problems: an anchor frozen in the fixture that its page no longer has. */
export function anchorProblems(
  frozen: Record<string, string[]>,
  current: (source: string) => Set<string> | null,
): string[] {
  const problems: string[] = [];
  for (const [source, list] of Object.entries(frozen)) {
    const now = current(source);
    if (!now) {
      problems.push(`${source}: the page is gone; ${list.length} anchors pointed into it`);
      continue;
    }
    for (const a of list)
      if (!now.has(a))
        problems.push(
          `${source}#${a}: the anchor is gone; keep the heading or add <a id="${a}"></a>`,
        );
  }
  return problems;
}

export function currentAnchors(pages: string[] = docPages()): Record<string, string[]> {
  return Object.fromEntries(pages.map((p) => [p, [...anchors(read(p))].sort()]));
}

export function checkPages(): string[] {
  const pages = docPages();
  if (!existsSync(path.join(REPO, MANIFEST))) return [`${MANIFEST} is missing`];
  const problems = manifestProblems(loadManifest(), pages, read);
  const frozen = JSON.parse(read(ANCHORS_FIXTURE)) as { anchors: Record<string, string[]> };
  problems.push(
    ...anchorProblems(frozen.anchors, (source) =>
      existsSync(path.join(REPO, source)) ? anchors(read(source)) : null,
    ),
  );
  return problems;
}

if (import.meta.main) {
  if (process.argv.includes("--anchors")) {
    console.log(
      JSON.stringify({ schema: "comforge-doc-anchors/v1", anchors: currentAnchors() }, null, 2),
    );
  } else {
    const problems = checkPages();
    for (const p of problems) console.log(p);
    process.exit(problems.length ? 1 : 0);
  }
}
