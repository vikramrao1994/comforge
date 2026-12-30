/**
 * `bun scripts/sync.ts [--check]` — the website's content adapter. It reads the repository's
 * canonical sources (docs/, evidence/, releases/, packages/*\/package.json and CHANGELOG.md) and
 * writes everything the site renders into `.generated/` (Git-ignored): Markdown pages with their
 * links rewritten to site routes, and typed JSON data. Nothing the site states is maintained by
 * hand twice; a fact changes in its source and the next build follows.
 *
 * `--check` regenerates into memory and fails when a claim in data/claims.json no longer matches
 * the value derived from its source, or when a comparison or source record fails its schema.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateLifecycleAction } from "@comforge/core";
import {
  aggregate as aggregateGuided,
  guidedInconsistencies,
} from "../../../tooling/benchmarks/guided";
import { buildAdoption, type CatalogInput } from "../lib/adoption";
import { AssuranceProblem, buildModelCase, buildRunOutcome } from "../lib/assurance";
import { type GuidedEvidence, guidedRows } from "../lib/benchmarks";
import { compareRegisterSchema } from "../lib/compare";
import { buildConnected, buildRepositoryCase, ConnectedProblem } from "../lib/connected";
import { buildDesktop } from "../lib/desktop";
import {
  ASSET_DIR,
  assetPath,
  BUDGET_EXCEPTIONS,
  budgetFor,
  budgetKey,
  type Diagram,
  diagramBlock,
  findDiagrams,
  replaceDiagrams,
  sourceProblems,
  svgProblems,
  svgSize,
  THEMES,
} from "../lib/diagrams";
import { buildLedger, KnowledgeProblem } from "../lib/knowledge";
import { markdownProblems, parseMarkdown, walk as walkTree } from "../lib/markdown";
import { buildMedia } from "../lib/media";
import { buildProofs, type Ref } from "../lib/proofs";
import { docRoute, type LinkContext, resolveDocLink, siteAnchor } from "../lib/routes";
import { buildScenarios, ScenarioProblem } from "../lib/scenarios";
import { buildScenes, CAPABILITY_SCENES, HERO_SCENES } from "../lib/scenes";
import { buildSession, SessionProblem } from "../lib/session";
import { siteUrl } from "../lib/site";
import {
  analyzerLanguages,
  caseProblems,
  ENGINE,
  evaluateCase,
  loadCases,
} from "../lib/validationDemo";

export const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = path.resolve(SITE, "../..");
const OUT = path.join(SITE, ".generated");
const GITHUB = "https://github.com/vikramrao1994/comforge";
const CHECK = process.argv.includes("--check");

const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");
const json = <T>(rel: string): T => JSON.parse(read(rel)) as T;

function walk(rel: string, keep: (f: string) => boolean): string[] {
  const abs = path.join(REPO, rel);
  return readdirSync(abs, { withFileTypes: true })
    .flatMap((e) => {
      const child = path.posix.join(rel, e.name);
      if (e.isDirectory()) return walk(child, keep);
      return keep(child) ? [child] : [];
    })
    .sort();
}

function git(...args: string[]): string {
  const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

// ---------------------------------------------------------------- docs
/**
 * The page manifest (docs/pages.json, validated by `bun run validate pages`): each page's group,
 * sub-group, type and reading order. URLs still follow the file path (lib/routes.ts); the
 * manifest only decides where a page sits in the navigation and how search describes it.
 */
interface ManifestGroup {
  id: string;
  title: string;
  sequence?: boolean;
  subs?: { id: string; title: string; sequence?: boolean }[];
}
interface ManifestPage {
  source: string;
  group: string;
  sub?: string;
  type: string;
  label?: string;
  keywords?: string[];
  interfaces?: string[];
}
export interface PageManifest {
  groups: ManifestGroup[];
  pages: ManifestPage[];
}

/** How a page's type is named to readers (search results, the label above a title). */
export const TYPE_LABELS: Record<string, string> = {
  index: "Overview",
  tutorial: "Tutorial",
  "how-to": "Guide",
  reference: "Reference",
  explanation: "Concept",
  reproduction: "Recipe",
  evidence: "Evidence",
  project: "Project",
};

export interface DocEntry {
  source: string;
  route: string;
  title: string;
  /** The sidebar's text: the manifest's label, else the title. */
  label: string;
  description: string;
  group: string;
  groupTitle: string;
  sub: string | null;
  subTitle: string | null;
  type: string;
  keywords: string[];
  interfaces: string[];
}

function firstHeading(md: string, fallback: string): string {
  const m = md.match(/^#\s+(.+)$/m);
  return (m?.[1] ?? fallback).replace(/`/g, "").trim();
}

function firstParagraph(md: string): string {
  const body = md
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .find(
      (b) =>
        b &&
        !b.startsWith("#") &&
        !b.startsWith("```") &&
        !b.startsWith("|") &&
        !b.startsWith("!") &&
        !b.startsWith(">") &&
        !b.startsWith("-"),
    );
  if (!body) return "";
  const plain = body
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 200 ? `${plain.slice(0, 197).replace(/\s\S*$/, "")}…` : plain;
}

/** Rewrites every Markdown link and image in a doc to a site route, an asset or a GitHub URL. */
export function rewriteLinks(md: string, ctx: LinkContext): string {
  const rewrite = (chunk: string) =>
    chunk.replace(
      /(!?)\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g,
      (_all, bang, text, href, title) => {
        const target = resolveDocLink(href, ctx, Boolean(bang));
        return `${bang}[${text}](${target}${title ?? ""})`;
      },
    );
  // Code (fenced, indented and inline) is left untouched. Its ranges come from the Markdown
  // parser: a pattern paired a fence written in inline code (` ```mermaid `) with the next fence,
  // and every link between them stayed relative to the repository.
  // Code that is a link's text (`[`@comforge/cli`](…)`) belongs to the link and is not skipped.
  const code: [number, number][] = [];
  const links: [number, number][] = [];
  walkTree(parseMarkdown(md), (n) => {
    if (!n.position) return;
    const range: [number, number] = [n.position.start.offset ?? 0, n.position.end.offset ?? 0];
    if (n.type === "code" || n.type === "inlineCode") code.push(range);
    if (n.type === "link" || n.type === "image") links.push(range);
  });
  code.sort((a, b) => a[0] - b[0]);
  const inLink = ([s, e]: [number, number]) => links.some(([ls, le]) => ls <= s && e <= le);
  let out = "";
  let at = 0;
  for (const [start, end] of code) {
    if (start < at || inLink([start, end])) continue;
    out += rewrite(md.slice(at, start)) + md.slice(start, end);
    at = end;
  }
  return out + rewrite(md.slice(at));
}

/**
 * Interface tabs. In the Markdown (readable as-is on GitHub) equivalent code for different
 * interfaces sits between `<!-- code-group: TypeScript | CLI -->` and `<!-- /code-group -->`,
 * one fenced block per label, in order. The site renders them as Nuxt UI's `::code-group` (tabs
 * with arrow-key navigation, every panel kept in the page): each block's title becomes
 * "<label> · <file>" because a tab hides the block's own filename header. `sync="interface"`
 * remembers the reader's choice across pages, so a group's labels are always in the same order
 * (TypeScript, CLI, MCP), and only interfaces that really do the same thing get a tab. A group
 * whose labels are all package managers (`npm | bun`) remembers that choice separately
 * (`sync="package-manager"`).
 */
export const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"];

/**
 * Which remembered choice a group follows: package-manager tabs (npm | bun) are their own
 * preference, so picking Bun to install never switches an interface group to another tab, and
 * the reverse.
 */
export function syncKey(labels: string[]): string {
  return labels.every((l) => PACKAGE_MANAGERS.includes(l.toLowerCase()))
    ? "package-manager"
    : "interface";
}

export function codeGroups(md: string, where = "markdown"): string {
  return md.replace(
    /^<!--\s*code-group:\s*(.+?)\s*-->\n([\s\S]*?)^<!--\s*\/code-group\s*-->$/gm,
    (_all, header: string, inner: string) => {
      const labels = header.split("|").map((l) => l.trim());
      const blocks = [...inner.matchAll(/^(```+)([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm)];
      if (blocks.length !== labels.length)
        throw new Error(
          `${where}: code-group "${header}" has ${labels.length} labels and ${blocks.length} code blocks`,
        );
      const tabs = blocks.map((b, i) => {
        const [, fence, info, code] = b as unknown as [string, string, string, string];
        const m = info.trim().match(/^(\S+)(?:\s+\[([^\]]+)\])?(.*)$/);
        const lang = m?.[1] ?? "text";
        const file = m?.[2];
        const title = file ? `${labels[i]} · ${file}` : labels[i];
        return `${fence}${lang} [${title}]${m?.[3] ?? ""}\n${code}${fence}`;
      });
      return `::code-group{sync="${syncKey(labels)}"}\n${tabs.join("\n\n")}\n::`;
    },
  );
}

/** Shell blocks longer than this are collapsed on the site (the full text stays in the page). */
export const COLLAPSE_LINES = 30;

/**
 * A long shell block in a recipe is a reproduction script (CI runs it), not the code a reader
 * copies first: the site shows its first lines and an "Expand" control (Nuxt UI
 * `::code-collapse`). Copy and in-page search still see all of it. Blocks inside an interface
 * group are left alone.
 */
export function collapseLongShell(md: string): string {
  return md
    .split(/(^<!--\s*code-group:[\s\S]*?^<!--\s*\/code-group\s*-->$)/m)
    .map((chunk, i) =>
      i % 2 === 1
        ? chunk
        : chunk.replace(
            /^(```+)(sh|bash)\b([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm,
            (all, _fence: string, _lang: string, _info: string, code: string) =>
              code.split("\n").length - 1 > COLLAPSE_LINES
                ? `::code-collapse{name="the script"}\n${all}\n::`
                : all,
          ),
    )
    .join("");
}

function yamlString(s: string): string {
  return JSON.stringify(s);
}

/**
 * `<a id="x"></a>` keeps an old anchor in the Markdown (GitHub scrolls to it). On the site it
 * becomes an empty `<span>` with the site's id form: Nuxt UI renders an `<a>` without `href` as
 * an unnamed button, which assistive technology would announce.
 */
export function keptAnchors(md: string): string {
  return md.replace(
    /^<a id="([^"]+)"><\/a>$/gm,
    (_all, id: string) => `<span id="${siteAnchor(id)}"></span>`,
  );
}

/**
 * Orders the docs as the manifest does and reports any page it does not list (the build fails:
 * a page without a place in the navigation is a page nobody finds).
 */
export function placeDocs(
  manifest: PageManifest,
  sources: string[],
): {
  placed: (ManifestPage & { groupTitle: string; subTitle: string | null })[];
  problems: string[];
} {
  const groups = new Map(manifest.groups.map((g) => [g.id, g]));
  const listed = new Map(manifest.pages.map((p) => [p.source, p]));
  const problems = sources
    .filter((s) => !listed.has(s))
    .map((s) => `docs/pages.json does not list ${s}`);
  const exists = new Set(sources);
  const placed = manifest.pages
    .filter((p) => exists.has(p.source))
    .map((p) => {
      const g = groups.get(p.group);
      if (!g) problems.push(`docs/pages.json: ${p.source} has unknown group ${p.group}`);
      const sub = p.sub ? (g?.subs?.find((x) => x.id === p.sub) ?? null) : null;
      return { ...p, groupTitle: g?.title ?? p.group, subTitle: sub?.title ?? null };
    });
  // Navigation order: groups in manifest order, then subs in order, pages in manifest order.
  const rank = (p: ManifestPage) => {
    const gi = manifest.groups.findIndex((g) => g.id === p.group);
    const si = groups.get(p.group)?.subs?.findIndex((x) => x.id === p.sub) ?? 0;
    return gi * 100 + Math.max(si, 0);
  };
  placed.sort((a, b) => rank(a) - rank(b));
  return { placed, problems };
}

/** Previous and next only inside a group or sub-group the manifest marks as a sequence. */
export function sequenceLinks(
  manifest: PageManifest,
  docs: DocEntry[],
): Map<string, { prev: DocEntry | null; next: DocEntry | null }> {
  const out = new Map<string, { prev: DocEntry | null; next: DocEntry | null }>();
  for (const g of manifest.groups) {
    const runs: DocEntry[][] = [];
    if (g.sequence) runs.push(docs.filter((d) => d.group === g.id && !d.sub));
    for (const sub of g.subs ?? [])
      if (sub.sequence) runs.push(docs.filter((d) => d.group === g.id && d.sub === sub.id));
    for (const run of runs)
      run.forEach((d, i) => {
        out.set(d.source, { prev: run[i - 1] ?? null, next: run[i + 1] ?? null });
      });
  }
  return out;
}

/**
 * Mermaid fences (lib/diagrams.ts): each must name committed, allowlisted light and dark SVGs, or
 * the build fails with the fence's file and line and the command that renders it. No fence ships
 * as raw source, and no asset ships that no fence names.
 */
export function placeDiagrams(
  sources: { source: string; md: string }[],
  readAsset: (rel: string) => string | null,
  listAssets: () => string[],
  exceptions: Record<string, unknown> = BUDGET_EXCEPTIONS,
): { blocks: Map<string, { d: Diagram; block: string }[]>; problems: string[]; count: number } {
  const problems: string[] = [];
  const blocks = new Map<string, { d: Diagram; block: string }[]>();
  const expected = new Set<string>();
  const seen = new Set<string>();
  let count = 0;
  const render = "run `bun run diagrams` in apps/website and commit docs/assets/mermaid/";
  for (const { source, md } of sources) {
    const out: { d: Diagram; block: string }[] = [];
    for (const d of findDiagrams(md, source)) {
      count++;
      seen.add(budgetKey(d));
      const bad = sourceProblems(d);
      problems.push(...bad);
      if (bad.length) continue;
      let size: { width: number; height: number } | null = null;
      const before = problems.length;
      for (const theme of THEMES) {
        const rel = assetPath(d.digest, theme);
        expected.add(rel);
        const svg = readAsset(rel);
        if (svg === null) {
          problems.push(
            `${source}:${d.line}: mermaid diagram has no rendered ${theme} asset ${rel}: ${render}`,
          );
          continue;
        }
        for (const p of svgProblems(svg.trimEnd(), budgetFor(d)))
          problems.push(`${source}:${d.line}: ${rel} ${p}: ${render}`);
        size ??= svgSize(svg);
      }
      // Both themes or neither: a page never shows a diagram with one theme's image missing.
      if (size && problems.length === before) out.push({ d, block: diagramBlock(d, size) });
    }
    if (out.length) blocks.set(source, out);
  }
  for (const rel of listAssets())
    if (!expected.has(rel)) problems.push(`${rel} is not named by any diagram: ${render}`);
  for (const key of Object.keys(exceptions))
    if (!seen.has(key))
      problems.push(`lib/diagrams.ts: budget exception "${key}" matches no diagram`);
  return { blocks, problems, count };
}

function buildDocs(
  files: Map<string, string>,
  problems: string[],
): {
  docs: DocEntry[];
  manifest: PageManifest;
} {
  const sources = walk("docs", (f) => f.endsWith(".md"));
  const known = new Set(sources);
  const manifest = json<PageManifest>("docs/pages.json");
  const { placed, problems: placement } = placeDocs(manifest, sources);
  problems.push(...placement);
  const docs: DocEntry[] = placed.map((p) => {
    const md = read(p.source);
    const title = firstHeading(md, path.basename(p.source, ".md"));
    return {
      source: p.source,
      route: docRoute(p.source),
      title,
      label: p.label ?? title,
      description: firstParagraph(md),
      group: p.group,
      groupTitle: p.groupTitle,
      sub: p.sub ?? null,
      subTitle: p.subTitle,
      type: p.type,
      keywords: p.keywords ?? [],
      interfaces: p.interfaces ?? [],
    };
  });
  const around = sequenceLinks(manifest, docs);
  const diagrams = placeDiagrams(
    sources.map((source) => ({ source, md: read(source) })),
    (rel) => (existsSync(path.join(REPO, rel)) ? read(rel) : null),
    () =>
      existsSync(path.join(REPO, ASSET_DIR))
        ? readdirSync(path.join(REPO, ASSET_DIR)).map((f) => `${ASSET_DIR}/${f}`)
        : [],
  );
  problems.push(...diagrams.problems);
  for (const source of sources) problems.push(...markdownProblems(read(source), source));
  for (const d of docs) {
    const md = replaceDiagrams(read(d.source), diagrams.blocks.get(d.source) ?? []);
    const body = codeGroups(
      collapseLongShell(keptAnchors(rewriteLinks(md, { source: d.source, known, github: GITHUB }))),
      d.source,
    );
    const link = (e: DocEntry | null | undefined) => (e ? { path: e.route, title: e.label } : null);
    const seq = around.get(d.source);
    const front = [
      "---",
      `title: ${yamlString(d.title)}`,
      `description: ${yamlString(d.description)}`,
      `source: ${yamlString(d.source)}`,
      `editUrl: ${yamlString(`${GITHUB}/edit/main/${d.source}`)}`,
      `section: ${yamlString(d.subTitle ?? d.groupTitle)}`,
      `group: ${yamlString(d.groupTitle)}`,
      `sub: ${yamlString(d.subTitle ?? "")}`,
      `pageType: ${yamlString(TYPE_LABELS[d.type] ?? d.type)}`,
      `prev: ${JSON.stringify(link(seq?.prev))}`,
      `next: ${JSON.stringify(link(seq?.next))}`,
      "---",
      "",
    ].join("\n");
    // A section index (README.md) becomes <route>/index.md; every other page <route>.md.
    const target = d.source.endsWith("README.md")
      ? `${d.route.slice(1)}/index.md`
      : `${d.route.slice(1)}.md`;
    files.set(path.posix.join("content", target), front + body);
  }
  return { docs, manifest };
}

// ---------------------------------------------------------------- packages and releases
export interface PackageFact {
  name: string;
  id: string;
  description: string;
  workspaceVersion: string;
  released: string | null;
  releasedTag: string | null;
  provenance: string | null;
  dependsOn: string[];
  optionalPeers: string[];
}

function semverCompare(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Every version of a package with an npm pin: releases/records/<id>/<version>/npm-pin.json, and
 * the baseline pin (releases/baseline/<id>/npm-pin.json) for versions released before records.
 * Version → repository-relative path of its pin.
 */
function releasedVersions(id: string): Map<string, string> {
  const out = new Map<string, string>();
  const base = `releases/baseline/${id}/npm-pin.json`;
  if (existsSync(path.join(REPO, base))) out.set(json<{ version: string }>(base).version, base);
  const dir = path.join(REPO, "releases", "records", id);
  if (existsSync(dir))
    for (const v of readdirSync(dir))
      if (existsSync(path.join(dir, v, "npm-pin.json")))
        out.set(v, `releases/records/${id}/${v}/npm-pin.json`);
  return out;
}

function buildPackages(): PackageFact[] {
  const ids = readdirSync(path.join(REPO, "packages")).filter((id) =>
    existsSync(path.join(REPO, "packages", id, "package.json")),
  );
  return ids.sort().map((id) => {
    const pkg = json<{
      name: string;
      description?: string;
      version: string;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    }>(`packages/${id}/package.json`);
    const sibling = (n: string) => n.startsWith("@comforge/");
    const pins = releasedVersions(id);
    const latest = [...pins.keys()].sort(semverCompare).at(-1) ?? null;
    const pin = latest
      ? json<{ provenance?: string; gitRelease?: { tag?: string } }>(pins.get(latest) as string)
      : null;
    return {
      name: pkg.name,
      id,
      description: pkg.description ?? "",
      workspaceVersion: pkg.version,
      released: latest,
      releasedTag: pin?.gitRelease?.tag ?? null,
      provenance: pin?.provenance ?? null,
      dependsOn: [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}).filter(
          (n) => !pkg.peerDependenciesMeta?.[n]?.optional,
        ),
      ]
        .filter(sibling)
        .sort(),
      optionalPeers: Object.keys(pkg.peerDependencies ?? {})
        .filter((n) => sibling(n) && pkg.peerDependenciesMeta?.[n]?.optional)
        .sort(),
    };
  });
}

export interface ChangelogEntry {
  package: string;
  version: string;
  released: boolean;
  items: string[];
}

export function parseChangelog(pkg: string, md: string, released: Set<string>): ChangelogEntry[] {
  const out: ChangelogEntry[] = [];
  let current: ChangelogEntry | null = null;
  for (const line of md.split("\n")) {
    const h = line.match(/^##\s+(\d+\.\d+\.\d+[^\s]*)/);
    if (h) {
      current = { package: pkg, version: h[1], released: released.has(h[1]), items: [] };
      out.push(current);
      continue;
    }
    const item = line.match(/^- (.+)$/);
    if (item && current) current.items.push(item[1]);
    else if (current && /^\s{2,}\S/.test(line) && current.items.length > 0)
      current.items[current.items.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

function buildChangelog(packages: PackageFact[]): ChangelogEntry[] {
  return packages.flatMap((p) => {
    const file = `packages/${p.id}/CHANGELOG.md`;
    if (!existsSync(path.join(REPO, file))) return [];
    return parseChangelog(p.name, read(file), new Set(releasedVersions(p.id).keys()));
  });
}

// ---------------------------------------------------------------- install snippets
/** The first `sh` block under a heading of the CLI quickstart: the install commands, verbatim. */
export function snippetUnder(md: string, heading: string): string {
  const at = md.indexOf(heading);
  if (at < 0) throw new Error(`quickstart heading not found: ${heading}`);
  const m = md.slice(at).match(/```sh\n([\s\S]*?)```/);
  if (!m) throw new Error(`no sh block under ${heading}`);
  return m[1].trimEnd();
}

// ---------------------------------------------------------------- policy explorer
/**
 * Scenarios for the security explorer, each decided by the published @comforge/core
 * `evaluateLifecycleAction` at build time. The page shows the decision and reason codes
 * exactly as returned; nothing here chooses the outcome.
 */
const HEAD = "4f1c2e9a7b3d5f60817293a4b5c6d7e8f9012345";
const OLD = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const POLICY_SCENARIOS = [
  {
    id: "publish-validated",
    label: "Publish a head whose exact commit passed validation",
    request: {
      action: "publish",
      evidence: { head: HEAD, validations: [{ commit: HEAD, status: "PASS" }] },
    },
  },
  {
    id: "publish-stale",
    label: "Publish a head after validation ran on an earlier commit",
    request: {
      action: "publish",
      evidence: { head: HEAD, validations: [{ commit: OLD, status: "PASS" }] },
    },
  },
  {
    id: "publish-failed",
    label: "Publish a head whose validation failed",
    request: {
      action: "publish",
      evidence: { head: HEAD, validations: [{ commit: HEAD, status: "FAIL" }] },
    },
  },
  {
    id: "publish-unobserved",
    label: "Publish without any recorded validation evidence",
    request: { action: "publish", evidence: { head: HEAD } },
  },
  {
    id: "target-fresh",
    label: "Publish to a new branch with no pull request yet",
    request: {
      action: "publication-target",
      evidence: { head: HEAD, remoteSha: null, pullRequests: [], baseBranch: "main" },
    },
  },
  {
    id: "target-diverged",
    label: "Publish over a remote branch that is not an ancestor (force push)",
    request: {
      action: "publication-target",
      evidence: {
        head: HEAD,
        remoteSha: OLD,
        remoteIsAncestor: false,
        pullRequests: [],
        baseBranch: "main",
      },
    },
  },
  {
    id: "target-fork",
    label: "Publish when the branch already has a pull request from a fork",
    request: {
      action: "publication-target",
      evidence: {
        head: HEAD,
        remoteSha: null,
        pullRequests: [{ number: 12, state: "OPEN", crossRepository: true, baseRef: "main" }],
        baseBranch: "main",
      },
    },
  },
  {
    id: "handoff-moved",
    label: "Hand off a pull request whose head moved after publication",
    request: {
      action: "pull-request-handoff",
      evidence: {
        head: HEAD,
        pullRequest: { state: "OPEN", headSha: OLD, isDraft: false, assignees: ["owner"] },
        requireReady: true,
        assignee: "owner",
      },
    },
  },
  {
    id: "merge",
    label: "Merge the pull request (no lifecycle decision exists for it)",
    request: { action: "merge", evidence: {} },
  },
] as const;

function buildPolicy() {
  return POLICY_SCENARIOS.map((s) => {
    const decision = evaluateLifecycleAction(s.request as never) as {
      decision: string;
      reasons?: { code: string; message: string }[];
      scope?: unknown;
    };
    return {
      id: s.id,
      label: s.label,
      action: s.request.action,
      evidence: s.request.evidence,
      decision: decision.decision,
      reasons: (decision.reasons ?? []).map((r) => ({ code: r.code, message: r.message })),
    };
  });
}

// ---------------------------------------------------------------- artifact fixture
const ARTIFACT_FIXTURE = `# Specification excerpt (fixture)

Acceptance: the login form rejects an empty password with a visible error.
This file is a public, synthetic fixture for the artifact lifecycle demo.
`;

function buildArtifact() {
  const sha256 = createHash("sha256").update(ARTIFACT_FIXTURE, "utf8").digest("hex");
  return {
    id: `art_${sha256.slice(0, 24)}`,
    filename: "acceptance-excerpt.md",
    mime: "text/markdown",
    bytes: Buffer.byteLength(ARTIFACT_FIXTURE, "utf8"),
    sha256,
    purpose: "input",
    publisher: "example-publisher[bot]",
    association: { kind: "issue", number: 42 },
    access: { visibility: "repository" },
    retention: { expiresAt: null },
    supersedes: null,
    content: ARTIFACT_FIXTURE,
    schema: "comforge-artifact/v1",
  };
}

// ---------------------------------------------------------------- claims
interface Claim {
  id: string;
  text: string;
  source: string;
  derive: string;
  value: string;
}

function deriveClaims(values: Record<string, string>): { claims: Claim[]; problems: string[] } {
  const claims = JSON.parse(
    readFileSync(path.join(SITE, "data", "claims.json"), "utf8"),
  ) as Claim[];
  const problems: string[] = [];
  for (const c of claims) {
    if (!(c.derive in values)) problems.push(`claim ${c.id}: unknown derivation ${c.derive}`);
    else if (values[c.derive] !== c.value)
      problems.push(
        `claim ${c.id}: states ${c.value}, source ${c.source} now gives ${values[c.derive]}`,
      );
    if (!existsSync(path.join(REPO, c.source)))
      problems.push(`claim ${c.id}: source ${c.source} is missing`);
  }
  return { claims, problems };
}

// ---------------------------------------------------------------- search and sitemap
export const STATIC_PAGES = [
  {
    route: "/",
    title: "Comforge",
    text: "Your agents. Your knowledge. Your software factory. Open source and governed, for the coding agents you already use: a recorded Comforge Studio tour and terminal session, agents sharing one repository's decisions, policies, specifications, files and evidence, a workflow playground of recorded runs, architecture and security rules enforced by code, measured benchmark evidence and a setup prompt.",
  },
  {
    route: "/workflows",
    title: "Workflows",
    text: "Workflow playground and one piece of work from a published specification to a merged pull request: recorded scenarios (feature delivery, policy violation, interrupted delivery, failing CI follow-up, parallel work, agent handoff) with shareable links, the exact digest an owner authorizes, the dispatcher that finds and routes it, the signed-in agent in a governed checkout, questions, blocked jobs and retries, verification of the exact commit, a draft pull request, what stays a person's decision, the security explorer, the artifact lifecycle and a case study.",
  },
  {
    route: "/desktop",
    title: "Comforge Studio",
    text: "Comforge Studio (formerly Comforge Dispatcher Desktop), a developer preview: download, platforms, checksums, signing and notarization status, updates, the inbox, approvals, job questions, blocked jobs, repository setup, policy review, remote connections, GitHub sign-in, known limitations and release notes.",
  },
  {
    route: "/start",
    title: "Generate a setup prompt",
    text: "Setup prompt generator: choose repository, language, agent and setup; copy a prompt for your coding agent.",
  },
  {
    route: "/benchmarks",
    title: "Benchmarks",
    text: "Benchmark explorer: vanilla, passive and guided sessions; tokens, time, cost and quality per task; methodology and limitations.",
  },
  {
    route: "/security",
    title: "Security",
    text: "Security boundaries, deterministic authorization, hooks versus advisory instructions, test-first (TDD) evidence, and the policy explorer.",
  },
  {
    route: "/architecture",
    title: "Architecture",
    text: "Packages, boundaries and architecture decision records.",
  },
  {
    route: "/compare",
    title: "Compare",
    text: "Overlapping capabilities of comparable tools, with dated primary sources.",
  },
  {
    route: "/changelog",
    title: "Changelog",
    text: "Every package's changes, from the package changelogs and release records.",
  },
];

export function plainText(md: string): string {
  return (
    md
      .replace(/^---[\s\S]*?---/, "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/```[\s\S]*?```/g, " ")
      // Kept anchors and the few inline tags the docs use; a placeholder like <TICKET> stays.
      .replace(/<\/?(?:a|sub|sup|br|span|div|img)\b[^>]*>/gi, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#>*_`|]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * One record per page. `keywords` holds what a reader types that a page may not say: the
 * manifest's synonyms, the page's interfaces, and the error codes and commands it names in
 * backticks (`authorization-required`, `comforge security check`), so a search for an error
 * lands on the page that explains it. `type` says what kind of page a result is.
 */
export function pageKeywords(md: string, extra: string[]): string {
  const prose = md.replace(/```[\s\S]*?```/g, " ");
  const codes = [...prose.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g)].map((m) => m[1]);
  return [...new Set([...extra, ...codes])].join(" ");
}

/** Characters of each section's prose the search index carries (see sectionText). */
export const SECTION_CHARS = 600;

/** A page whose prose is at most this long is indexed whole (sectionText). */
export const FULL_PAGE_CHARS = 6_000;

/**
 * A historical report indexes less of each section than a task page: reports are cited as
 * evidence, and at full weight their length outranked the pages that own a task (measured on ten
 * task queries, docs-skill-001). Titles and headings of reports are indexed in full.
 */
export function sectionChars(source: string): number {
  return source.startsWith("docs/reports/") ? 200 : SECTION_CHARS;
}

/**
 * A page's searchable text, section by section: the opening of the page and of every `##`/`###`
 * section, each up to `chars` characters cut at a word, in page order, with a sentence repeated on
 * the page kept once. A concept near the end of a long page is still found by its section, which
 * one excerpt of the page's start never reached.
 */
export function sectionText(md: string, chars = SECTION_CHARS): string {
  // A short page is indexed whole: the cut only pays off on long ones.
  if (plainText(md).length <= FULL_PAGE_CHARS) return plainText(md);
  const parts = md.split(/^(?=#{2,3}\s)/m);
  const seen = new Set<string>();
  return parts
    .map((part) => {
      const text = plainText(part.replace(/^#{2,3}\s+[^\n]*\n/, ""));
      const cut =
        text.length <= chars
          ? text
          : text.slice(0, text.lastIndexOf(" ", chars) + 1 || chars).trim();
      return cut
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => {
          const key = sentence.toLowerCase();
          if (sentence.length > 40 && seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .join(" ");
    })
    .filter(Boolean)
    .join(" · ");
}

function searchIndex(docs: DocEntry[], pages: { route: string; title: string; text: string }[]) {
  return [
    ...pages.map((p) => ({
      id: p.route,
      title: p.title,
      section: "Site",
      type: "Page",
      headings: "",
      keywords: "",
      text: p.text,
    })),
    ...docs.map((d) => {
      const md = read(d.source);
      const headings = [...md.matchAll(/^#{2,3}\s+(.+)$/gm)]
        .map((m) => m[1].replace(/`/g, ""))
        .join(" · ");
      return {
        id: d.route,
        title: d.title,
        section: d.subTitle ?? d.groupTitle,
        type: TYPE_LABELS[d.type] ?? d.type,
        headings,
        keywords: pageKeywords(md, [...d.keywords, ...d.interfaces]),
        // A diagram's source is not prose; its accessible title and description are, where it is.
        // Every section contributes its opening (sectionText), so the index covers whole pages
        // within its budget (docs-skill-001; it was each page's first 2,300 characters).
        // A diagram's accessible title and description are always indexed, whatever the cut.
        text: [
          sectionText(
            replaceDiagrams(
              md,
              findDiagrams(md, d.source).map((x) => ({ d: x, block: "" })),
            ),
            sectionChars(d.source),
          ),
          ...findDiagrams(md, d.source).map((x) => `${x.title}. ${x.description}`),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
}

function sitemap(routes: string[]): string {
  const base = siteUrl();
  const urls = [...new Set(routes)].sort().map((r) => `  <url><loc>${base}${r}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

// ---------------------------------------------------------------- main
export function generate(): {
  files: Map<string, string>;
  problems: string[];
  copies: [string, string][];
} {
  const files = new Map<string, string>();
  const problems: string[] = [];
  // Cloudflare's builds name the commit in WORKERS_CI_COMMIT_SHA; used when git cannot answer.
  const commit = git("rev-parse", "HEAD") || (process.env.WORKERS_CI_COMMIT_SHA ?? "");
  const commitDate = git("log", "-1", "--format=%cs");

  const { docs, manifest } = buildDocs(files, problems);
  const packages = buildPackages();
  const changelog = buildChangelog(packages);
  const quickstart = read("docs/getting-started/quickstart-cli.md");
  const install = {
    readOnly: snippetUnder(quickstart, "## 2. Install the CLI and search what was decided"),
    agents: snippetUnder(quickstart, "## 5. Route tasks and give your agent skills"),
    governed: snippetUnder(quickstart, "## Optional: make governed changes"),
    source: "docs/getting-started/quickstart-cli.md",
  };

  const guided = json<GuidedEvidence>("evidence/benchmarks/guided-integration-001/results.json");
  const { arms, guidedVsVanilla, passiveVsVanilla, usd } = aggregateGuided(guided as never);
  const aggregate = { arms, change: { B: passiveVsVanilla, C: guidedVsVanilla } };
  const rows = guidedRows(guided, usd);
  problems.push(...guidedInconsistencies(guided as never));
  const component = json<unknown>("evidence/benchmarks/component-measurements.json");

  const compare = compareRegisterSchema.safeParse(
    JSON.parse(readFileSync(path.join(SITE, "data", "compare.json"), "utf8")),
  );
  if (!compare.success) problems.push(`data/compare.json: ${compare.error.message}`);

  const released = packages.filter((p) => p.released);
  const values: Record<string, string> = {
    "packages.count": String(packages.length),
    "packages.released": String(released.length),
    "guided.tokens.C": `${aggregate.change.C.inputEquivalent.toFixed(1)}%`,
    "guided.cost.C": `${aggregate.change.C.cacheNeutralUsd.toFixed(1)}%`,
    "guided.wall.C": `${aggregate.change.C.wallMs.toFixed(1)}%`,
    "guided.quality.A": aggregate.arms.A.quality.toFixed(2),
    "guided.quality.C": aggregate.arms.C.quality.toFixed(2),
    "guided.sessions": String(guided.runs.length),
    "docs.recipes": String(
      docs.filter((d) => d.type === "reproduction" && d.source.startsWith("docs/recipes/")).length,
    ),
  };
  for (const p of packages) values[`version.${p.id}`] = p.released ?? "unreleased";
  const { claims, problems: claimProblems } = deriveClaims(values);
  problems.push(...claimProblems);

  const site = {
    generatedFrom: { commit, commitDate, repository: GITHUB },
    packages,
    install,
    values,
    // The claim register's wording for each derived value, so a page shows a figure with its condition.
    conditions: Object.fromEntries(claims.map((c) => [c.derive, c.text])),
  };
  files.set("data/site.json", `${JSON.stringify(site, null, 2)}\n`);
  const nav = {
    docs: docs.map(({ route, title, label, description, group, sub, type, source }) => ({
      route,
      title,
      label,
      description,
      group,
      sub,
      type,
      source,
    })),
    groups: manifest.groups.map(({ id, title, subs }) => ({
      id,
      title,
      subs: (subs ?? []).map(({ id: subId, title: subTitle }) => ({ id: subId, title: subTitle })),
    })),
  };
  files.set("data/docs.json", `${JSON.stringify(nav)}\n`);
  files.set("data/changelog.json", `${JSON.stringify(changelog, null, 2)}\n`);
  // The setup prompt generator: the CLI's adoption catalog, each capability marked released only
  // when npm has every version it needs.
  // (docs/reference/inventory/adoption.json, generated from @comforge/cli's src/adoption.ts by
  // `bun run docs:generate` and drift-checked by `bun run validate`.)
  const adoption = buildAdoption(
    json<CatalogInput>("docs/reference/inventory/adoption.json"),
    packages,
  );
  problems.push(...adoption.problems);
  files.set("data/adoption.json", `${JSON.stringify(adoption.data, null, 2)}\n`);
  files.set(
    "data/benchmarks.json",
    `${JSON.stringify({ guided: { setup: guided.setup, tasks: guided.tasks, status: guided.status, date: guided.date, provenance: guided.provenance, execution: guided.execution, rows, aggregate, source: "evidence/benchmarks/guided-integration-001/results.json", page: "/docs/benchmarks/guided-integration-001" }, component: { evidence: component, source: "evidence/benchmarks/component-measurements.json" } }, null, 2)}\n`,
  );
  files.set(
    "data/policy.json",
    `${JSON.stringify({ engine: "@comforge/core evaluateLifecycleAction", scenarios: buildPolicy() }, null, 2)}\n`,
  );
  files.set("data/artifact.json", `${JSON.stringify(buildArtifact(), null, 2)}\n`);
  // Each homepage layer's recorded proof, validated from the demos' evidence (lib/proofs.ts).
  const proofs = buildProofs(read);
  problems.push(...proofs.problems);
  if (proofs.proofs) {
    const withPages = Object.fromEntries(
      Object.entries(proofs.proofs).map(([k, p]) => [
        k,
        { ...p, refs: p.refs.map((r: Ref) => ({ ...r, page: docRoute(r.source) })) },
      ]),
    );
    files.set("data/proofs.json", `${JSON.stringify(withPages, null, 2)}\n`);
  }
  // The homepage's recorded session: excerpts of the demos' transcripts (lib/session.ts).
  try {
    const session = buildSession(read);
    const pages = Object.fromEntries(
      Object.entries(session.transcripts).map(([d, f]) => [d, docRoute(f)]),
    );
    files.set("data/session.json", `${JSON.stringify({ ...session, pages }, null, 2)}\n`);
  } catch (e) {
    if (!(e instanceof SessionProblem)) throw e;
    problems.push(`homepage session: ${e.message}`);
  }
  // The connected-agents chapter: the recorded cross-agent run and this repository's own case
  // (lib/connected.ts); every join between them is checked here, at build time.
  try {
    const connected = buildConnected(read);
    const repositoryCase = buildRepositoryCase(read);
    files.set(
      "data/connected.json",
      `${JSON.stringify({ ...connected, page: docRoute(connected.transcript), repositoryCase }, null, 2)}\n`,
    );
  } catch (e) {
    if (!(e instanceof ConnectedProblem)) throw e;
    problems.push(`homepage connected agents: ${e.message}`);
  }
  // The workflow playground's scenarios (lib/scenarios.ts): each recorded step resolved from its
  // demo transcript, which must still say what the page shows.
  try {
    const scenarios = buildScenarios(read);
    files.set("data/scenarios.json", `${JSON.stringify(scenarios, null, 2)}\n`);
    // The homepage's scenes (#227, R3): each refused unless its recorded step carries it (lib/scenes.ts).
    const scenes = {
      hero: buildScenes(HERO_SCENES, scenarios),
      capabilities: buildScenes(CAPABILITY_SCENES, scenarios),
    };
    files.set("data/scenes.json", `${JSON.stringify(scenes, null, 2)}\n`);
  } catch (e) {
    if (!(e instanceof ScenarioProblem)) throw e;
    problems.push(`workflow playground: ${e.message}`);
  }
  // The homepage's knowledge ledger (#239, R1): the recorded switch between three agents, each record as a turn left it.
  try {
    files.set("data/knowledge.json", `${JSON.stringify(buildLedger(read), null, 2)}\n`);
  } catch (e) {
    if (!(e instanceof KnowledgeProblem)) throw e;
    problems.push(`homepage knowledge: ${e.message}`);
  }
  // The homepage's bounded model (#239): the engine's two recorded answers, refused unless they say what is shown.
  try {
    const model = buildModelCase(read);
    files.set("data/assurance.json", `${JSON.stringify({ model })}\n`);
    // What the evidence chapter says of it, without the rest.
    const { id, bounds, engine, packages, source, broken } = model;
    const told = {
      id,
      bounds,
      engine,
      packages,
      source,
      broken,
      fixed: { states: model.fixed.states },
    };
    files.set(
      "data/outcomes.json",
      `${JSON.stringify({ model: told, run: buildRunOutcome(read) }, null, 2)}\n`,
    );
  } catch (e) {
    if (!(e instanceof AssuranceProblem)) throw e;
    problems.push(`homepage model: ${e.message}`);
  }
  // The desktop application: release records and captures, checked against each other and against
  // the committed image files; and the update feed installed applications ask.
  const desktopDir = path.join(REPO, "releases", "desktop");
  const desktop = buildDesktop({
    records: Object.fromEntries(
      (existsSync(desktopDir) ? readdirSync(desktopDir) : [])
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => [f, readFileSync(path.join(desktopDir, f), "utf8")]),
    ),
    manifest: readFileSync(path.join(SITE, "data", "desktop-captures.json"), "utf8"),
    file: (relative) => {
      const file = path.join(SITE, "public", relative);
      if (!existsSync(file)) return null;
      const bytes = readFileSync(file);
      return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
    },
    repository: GITHUB,
  });
  problems.push(...desktop.problems.map((p) => `desktop: ${p}`));
  if (desktop.data) files.set("data/desktop.json", `${JSON.stringify(desktop.data, null, 2)}\n`);
  files.set("public/desktop/updates/preview.json", `${JSON.stringify(desktop.feed, null, 2)}\n`);
  // The videos (lib/media.ts): each bound to a committed release record, every file checked
  // against the manifest the capture script wrote. No manifest yet: no video on any page.
  const mediaManifest = path.join(SITE, "data", "media.json");
  if (existsSync(mediaManifest)) {
    const media = buildMedia({
      manifest: readFileSync(mediaManifest, "utf8"),
      releases: (existsSync(desktopDir) ? readdirSync(desktopDir) : [])
        .filter((f) => f.endsWith(".json"))
        .map(
          (f) =>
            JSON.parse(readFileSync(path.join(desktopDir, f), "utf8")) as {
              version: string;
              tag: string;
              commit: string;
            },
        ),
      file: (relative) => {
        const file = path.join(SITE, "public", relative);
        if (!existsSync(file)) return null;
        const bytes = readFileSync(file);
        return {
          sha256: createHash("sha256").update(bytes).digest("hex"),
          bytes: bytes.byteLength,
          ...(relative.endsWith(".vtt") ? { text: bytes.toString("utf8") } : {}),
        };
      },
    });
    problems.push(...media.problems);
    if (media.data) files.set("data/media.json", `${JSON.stringify(media.data, null, 2)}\n`);
  } else
    files.set(
      "data/media.json",
      `${JSON.stringify({ schema: "comforge-media/v1", media: [] }, null, 2)}\n`,
    );
  files.set("data/claims.json", `${JSON.stringify(claims, null, 2)}\n`);
  if (compare.success) {
    // Comforge's own rows cite this repository: pin them to the commit the site is built from.
    const pinned = {
      ...compare.data,
      tools: compare.data.tools.map((t) =>
        t.id !== "comforge" || !commit
          ? t
          : {
              ...t,
              dimensions: t.dimensions.map((d) => ({
                ...d,
                source: d.source.replace(`${GITHUB}/blob/main/`, `${GITHUB}/blob/${commit}/`),
              })),
            },
      ),
    };
    files.set("data/compare.json", `${JSON.stringify(pinned, null, 2)}\n`);
  }

  const copies: [string, string][] = [
    [path.join(REPO, "docs", "assets"), path.join(SITE, "public", "docs-assets")],
  ];
  const pages = [
    ...STATIC_PAGES,
    ...(compare.success
      ? compare.data.tools
          .filter((t) => t.id !== "comforge")
          .map((t) => ({
            route: `/compare/${t.id}`,
            title: `Comforge and ${t.name}`,
            text: `${t.category}. ${t.relationshipNote}`,
          }))
      : []),
  ];
  files.set("public/search-index.json", JSON.stringify(searchIndex(docs, pages)));
  files.set("public/robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl()}/sitemap.xml\n`);
  files.set(
    "public/sitemap.xml",
    sitemap([...pages.map((p) => p.route), ...docs.map((d) => d.route)]),
  );
  return { files, problems, copies };
}

/**
 * The homepage validation demo (lib/validationDemo.ts): recorded graphs re-evaluated by the pinned
 * published @comforge/validation, and each analyzer language's state. The pin must be the newest
 * recorded release, so "published" on the page always means a release this repository recorded.
 */
export async function generateValidation(): Promise<{
  content: string;
  problems: string[];
}> {
  const problems: string[] = [];
  const pinned = (
    JSON.parse(readFileSync(path.join(SITE, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    }
  ).devDependencies[ENGINE] as string;
  const recorded = [...releasedVersions("validation").keys()].sort(semverCompare).at(-1);
  if (pinned !== recorded)
    problems.push(
      `${ENGINE} is pinned at ${pinned} in apps/website/package.json, but the newest recorded release is ${recorded}: pin the recorded release`,
    );
  const dataDir = path.join(SITE, "data", "validation");
  const cases = [];
  for (const spec of loadCases(dataDir)) {
    const result = await evaluateCase(dataDir, spec);
    problems.push(...caseProblems(result));
    cases.push(result);
  }
  const engine = { package: ENGINE, version: pinned };
  const states = analyzerLanguages(REPO, pinned);
  const content = `${JSON.stringify({ engine, languages: states, cases }, null, 2)}\n`;
  return { content, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { files, problems, copies } = generate();
  const validation = await generateValidation();
  files.set("data/validation.json", validation.content);
  problems.push(...validation.problems);
  if (problems.length > 0) {
    for (const p of problems) console.error(`sync: ${p}`);
    process.exit(1);
  }
  if (CHECK) {
    console.log(
      `sync check passed: ${files.size} generated files, claims and comparison records current`,
    );
  } else {
    rmSync(OUT, { recursive: true, force: true });
    for (const [rel, content] of files) {
      const abs = rel.startsWith("public/") ? path.join(SITE, rel) : path.join(OUT, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
    for (const [from, to] of copies) {
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true });
    }
    console.log(`sync: wrote ${files.size} files to .generated/`);
  }
}
