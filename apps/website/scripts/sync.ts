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
import { type GuidedEvidence, guidedRows } from "../lib/benchmarks";
import { compareRegisterSchema } from "../lib/compare";
import { docRoute, type LinkContext, resolveDocLink } from "../lib/routes";
import { siteUrl } from "../lib/site";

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
export interface DocEntry {
  source: string;
  route: string;
  title: string;
  description: string;
  section: string;
}

const SECTION_TITLES: Record<string, string> = {
  "getting-started": "Getting started",
  concepts: "Concepts",
  guides: "Guides",
  recipes: "Recipes",
  integrations: "Integrations",
  reference: "API reference",
  security: "Security",
  benchmarks: "Benchmarks",
  decisions: "Architecture decisions",
  troubleshooting: "Troubleshooting",
  "case-studies": "Case studies",
  demos: "Recorded demos",
  contributing: "Contributing",
  reports: "Reports",
  "": "Overview",
};
export const SECTION_ORDER = Object.keys(SECTION_TITLES);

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
  // Leave fenced code untouched.
  return md
    .split(/(```[\s\S]*?```)/g)
    .map((chunk, i) =>
      i % 2 === 1
        ? chunk
        : chunk.replace(
            /(!?)\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g,
            (_all, bang, text, href, title) => {
              const target = resolveDocLink(href, ctx, Boolean(bang));
              return `${bang}[${text}](${target}${title ?? ""})`;
            },
          ),
    )
    .join("");
}

/**
 * Interface tabs. In the Markdown (readable as-is on GitHub) equivalent code for different
 * interfaces sits between `<!-- code-group: TypeScript | CLI -->` and `<!-- /code-group -->`,
 * one fenced block per label, in order. The site renders them as Nuxt UI's `::code-group` (tabs
 * with arrow-key navigation, every panel kept in the page): each block's title becomes
 * "<label> · <file>" because a tab hides the block's own filename header. `sync="interface"`
 * remembers the reader's choice across pages, so a group's labels are always in the same order
 * (TypeScript, CLI, MCP), and only interfaces that really do the same thing get a tab.
 */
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
      return `::code-group{sync="interface"}\n${tabs.join("\n\n")}\n::`;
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

function buildDocs(files: Map<string, string>): DocEntry[] {
  const sources = walk("docs", (f) => f.endsWith(".md"));
  const known = new Set(sources);
  const entries: DocEntry[] = [];
  for (const source of sources) {
    const md = read(source);
    const route = docRoute(source);
    const rel = source.slice("docs/".length);
    const section = rel.includes("/") ? rel.split("/")[0] : "";
    const title = firstHeading(md, path.basename(source, ".md"));
    const description = firstParagraph(md);
    entries.push({ source, route, title, description, section });
    const body = codeGroups(
      collapseLongShell(rewriteLinks(md, { source, known, github: GITHUB })),
      source,
    );
    const front = [
      "---",
      `title: ${yamlString(title)}`,
      `description: ${yamlString(description)}`,
      `source: ${yamlString(source)}`,
      `editUrl: ${yamlString(`${GITHUB}/edit/main/${source}`)}`,
      `section: ${yamlString(SECTION_TITLES[section] ?? section)}`,
      "---",
      "",
    ].join("\n");
    // A section index (README.md) becomes <route>/index.md; every other page <route>.md.
    const target = source.endsWith("README.md")
      ? `${route.slice(1)}/index.md`
      : `${route.slice(1)}.md`;
    files.set(path.posix.join("content", target), front + body);
  }
  return entries;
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
    text: "Give agents context. Keep their work accountable. Infrastructure for agents that build software: context, governance, artifacts and a durable ledger.",
  },
  {
    route: "/benchmarks",
    title: "Benchmarks",
    text: "Benchmark explorer: vanilla, passive and guided sessions; tokens, time, cost and quality per task; methodology and limitations.",
  },
  {
    route: "/security",
    title: "Security",
    text: "Security boundaries, deterministic authorization, hooks versus advisory instructions, and the policy explorer.",
  },
  {
    route: "/showcase",
    title: "Showcase",
    text: "Deterministic simulations of the agent workflow, the security policy and the artifact lifecycle.",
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
  return md
    .replace(/^---[\s\S]*?---/, "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchIndex(docs: DocEntry[], pages: { route: string; title: string; text: string }[]) {
  return [
    ...pages.map((p) => ({
      id: p.route,
      title: p.title,
      section: "Site",
      headings: "",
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
        section: SECTION_TITLES[d.section] ?? d.section,
        headings,
        text: plainText(md).slice(0, 2400),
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

  const docs = buildDocs(files);
  const packages = buildPackages();
  const changelog = buildChangelog(packages);
  const quickstart = read("docs/getting-started/quickstart-cli.md");
  const install = {
    readOnly: snippetUnder(quickstart, "### Search what was decided"),
    agents: snippetUnder(quickstart, "### Route tasks and give your agent skills"),
    governed: snippetUnder(quickstart, "## Path 2 — governed changes"),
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
      docs.filter((d) => d.section === "recipes" && !d.source.endsWith("README.md")).length,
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
    docs: docs.map(({ route, title, description, section, source }) => ({
      route,
      title,
      description,
      section,
      source,
    })),
    sectionOrder: SECTION_ORDER,
    sectionTitles: SECTION_TITLES,
  };
  files.set("data/docs.json", `${JSON.stringify(nav)}\n`);
  files.set("data/changelog.json", `${JSON.stringify(changelog, null, 2)}\n`);
  files.set(
    "data/benchmarks.json",
    `${JSON.stringify({ guided: { setup: guided.setup, tasks: guided.tasks, status: guided.status, date: guided.date, provenance: guided.provenance, execution: guided.execution, rows, aggregate, source: "evidence/benchmarks/guided-integration-001/results.json", page: "/docs/benchmarks/guided-integration-001" }, component: { evidence: component, source: "evidence/benchmarks/component-measurements.json" } }, null, 2)}\n`,
  );
  files.set(
    "data/policy.json",
    `${JSON.stringify({ engine: "@comforge/core evaluateLifecycleAction", scenarios: buildPolicy() }, null, 2)}\n`,
  );
  files.set("data/artifact.json", `${JSON.stringify(buildArtifact(), null, 2)}\n`);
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

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { files, problems, copies } = generate();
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
