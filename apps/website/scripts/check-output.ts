/**
 * `bun scripts/check-output.ts` — checks the generated static site (.output/public) before it can
 * be previewed or deployed:
 *
 * - secrets: no file contains a credential-shaped string (GitHub, npm, cloud keys, private keys);
 * - static only: no server bundle is referenced, and no source map ships;
 * - links: every internal href and src in every HTML page resolves to a generated file, and a
 *   link with a #fragment into a page lands on an id that page has;
 * - anchors: every heading anchor frozen in tests/docs/fixtures/doc-anchors.json is an id on its
 *   page's route, in the site's id form (lib/routes.ts siteAnchor): old links keep working;
 * - diagrams: no page shows a Mermaid fence as code (`language-mermaid`), and every diagram
 *   block has its light and dark images with an accessible name (their files are links above);
 * - budgets: the entry script, total client JavaScript, the search index and the homepage
 *   document stay within the recorded budgets.
 *
 * It writes reports/output-check.json and exits 1 on any problem.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { docRoute, siteAnchor } from "../lib/routes";

// Not Bun's import.meta.dir: the unit tests (Node) import diagramProblems from here.
const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(SITE, ".output", "public");
const ANCHORS = path.resolve(SITE, "../../tests/docs/fixtures/doc-anchors.json");

/** The ids of every element in a page. */
export function htmlIds(html: string): Set<string> {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] as string));
}

function pageFile(route: string): string {
  return path.join(ROOT, route.replace(/^\//, ""), "index.html");
}

/**
 * Budgets, gzip bytes: maximums, not targets. Baseline at introduction (Nuxt 4.7.1, Nuxt UI
 * 4.13.1): largest client chunk 183 KB (the framework entry), all client JavaScript 543 KB across
 * every route, of which the content SQLite worker (loaded only for a client-side content query) is
 * about 63 KB; the search index is fetched only when search opens.
 *
 * Raised by the owner's amendment on issue #145 (docs-skill-001), for visual documentation and a
 * full-text search index, from 210 000 / 625 000 / 105 000 / 14 400. Measured on the reviewed
 * head 1737a32 before the change: largest chunk 182 799, all JavaScript 603 681, search index
 * 96 046, homepage document 14 326 (level-9 gzip; this check's default level reads a little
 * higher). The homepage no longer has to fit the first round trip (about 14.6 KB): a first visit
 * may pay one more round trip, accepted for server-rendered visuals that read without JavaScript.
 * Raising one again is a reviewed change to this file.
 */
export const BUDGETS = {
  largestChunkGzip: 250_000,
  totalJsGzip: 900_000,
  /**
   * Raised from 90 000 by the owner (PR #111) and from 100 000 (PR #128), then to 250 000 by the
   * #145 amendment, so the index can carry every page's full text instead of an excerpt. Raised to
   * 260 000 by the owner on issue #227 (PR #228): `main` at 3a4e0461 measured 249 960, and one more
   * report page with a guide's new section brought it to 250 884. Raised to 270 000 by the owner on
   * issue #236: a guide, a reference page, a decision and a report brought it to 262 250.
   */
  searchIndexGzip: 270_000,
  /** The homepage document (was 14 400, the first-round-trip budget; see above). */
  homeDocumentGzip: 35_000,
  /** What the homepage loads for WebGPU, shader included, once a reader sets a step in motion: 75 KiB, by the owner's decision (#227, R6; it was 50). */
  gpuIslandGzip: 76_800,
};

/** Every budget a build exceeds: at the limit passes, one byte over fails. */
export function budgetProblems(m: {
  largestChunkGzip: number;
  totalJsGzip: number;
  searchIndexGzip: number;
  homeDocumentGzip: number;
  gpuIslandGzip: number;
}): string[] {
  const problems: string[] = [];
  if (m.largestChunkGzip > BUDGETS.largestChunkGzip)
    problems.push(`largest chunk ${m.largestChunkGzip} B gzip exceeds ${BUDGETS.largestChunkGzip}`);
  if (m.totalJsGzip > BUDGETS.totalJsGzip)
    problems.push(`client JavaScript ${m.totalJsGzip} B gzip exceeds ${BUDGETS.totalJsGzip}`);
  if (m.homeDocumentGzip > BUDGETS.homeDocumentGzip)
    problems.push(
      `homepage document ${m.homeDocumentGzip} B gzip exceeds ${BUDGETS.homeDocumentGzip}`,
    );
  if (m.searchIndexGzip > BUDGETS.searchIndexGzip)
    problems.push(`search index ${m.searchIndexGzip} B gzip exceeds ${BUDGETS.searchIndexGzip}`);
  if (m.gpuIslandGzip > BUDGETS.gpuIslandGzip)
    problems.push(`WebGPU island ${m.gpuIslandGzip} B gzip exceeds ${BUDGETS.gpuIslandGzip}`);
  return problems;
}

export const SECRET_PATTERNS: { id: string; pattern: RegExp }[] = [
  {
    id: "github-token",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/,
  },
  { id: "npm-token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: "aws-key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { id: "openai-key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/ },
  { id: "slack-token", pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/ },
  { id: "private-key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH |ED25519 )?PRIVATE KEY-----/ },
];

/**
 * A page's diagram problems: a fence the build did not turn into a diagram (raw Mermaid shown as
 * code), or a diagram block without both themes' images or an accessible name.
 */
export function diagramProblems(html: string): { count: number; problems: string[] } {
  const problems: string[] = [];
  // An element's class, not text that mentions it (text is escaped: `class=&quot;`).
  if (/\sclass="[^"]*\blanguage-mermaid\b/.test(html))
    problems.push("shows raw Mermaid source as code");
  const figures = html.split('<figure class="docs-diagram"').slice(1);
  for (const [i, f] of figures.entries()) {
    const body = f.slice(0, f.indexOf("</figure>"));
    const imgs = [...body.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    const theme = (t: string) =>
      imgs.find(
        (im) =>
          im.includes(`docs-diagram__${t}`) &&
          /src="\/docs-assets\/mermaid\/[0-9a-f]{16}-/.test(im),
      );
    for (const t of ["light", "dark"])
      if (!theme(t)) problems.push(`diagram ${i + 1} has no ${t} image from docs-assets/mermaid`);
    if (imgs.some((im) => !/\salt="[^"]+"/.test(im)))
      problems.push(`diagram ${i + 1} has an image without an accessible name`);
  }
  return { count: figures.length, problems };
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

export function scanText(text: string): string[] {
  return SECRET_PATTERNS.filter((r) => r.pattern.test(text)).map((r) => r.id);
}

function resolves(href: string): boolean {
  const clean = decodeURIComponent(href.split(/[?#]/)[0] ?? "");
  if (clean === "" || clean === "/") return existsSync(path.join(ROOT, "index.html"));
  const p = path.join(ROOT, clean);
  return (
    (existsSync(p) && statSync(p).isFile()) ||
    existsSync(path.join(p, "index.html")) ||
    existsSync(`${p.replace(/\/$/, "")}.html`)
  );
}

if (import.meta.main) {
  if (!existsSync(ROOT)) {
    console.error("check-output: .output/public is missing; run `bun run generate` first");
    process.exit(1);
  }
  const problems: string[] = [];
  const all = files(ROOT);
  const text = all.filter((f) => /\.(html|js|json|txt|xml|css|svg|mjs)$/.test(f));
  for (const f of text) {
    const found = scanText(readFileSync(f, "utf8"));
    for (const id of found)
      problems.push(`secret-shaped string (${id}) in ${path.relative(ROOT, f)}`);
  }
  for (const f of all)
    if (f.endsWith(".map")) problems.push(`source map shipped: ${path.relative(ROOT, f)}`);

  let checkedLinks = 0;
  let checkedFragments = 0;
  const idCache = new Map<string, Set<string> | null>();
  const idsOf = (route: string) => {
    if (!idCache.has(route)) {
      const file = pageFile(route);
      idCache.set(route, existsSync(file) ? htmlIds(readFileSync(file, "utf8")) : null);
    }
    return idCache.get(route);
  };
  let diagrams = 0;
  for (const f of all.filter((x) => x.endsWith(".html"))) {
    const html = readFileSync(f, "utf8");
    const pageDiagrams = diagramProblems(html);
    diagrams += pageDiagrams.count;
    for (const p of pageDiagrams.problems) problems.push(`${path.relative(ROOT, f)} ${p}`);
    for (const m of html.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) {
      const href = m[1] as string;
      if (href.startsWith("//")) continue;
      checkedLinks += 1;
      if (!resolves(href))
        problems.push(`broken internal link ${href} in ${path.relative(ROOT, f)}`);
      const [route, fragment] = href.split("#", 2) as [string, string | undefined];
      if (fragment && /^\/(docs|integrations)\b/.test(route)) {
        checkedFragments += 1;
        const ids = idsOf(route.replace(/\/$/, "") || "/");
        if (ids && !ids.has(decodeURIComponent(fragment)))
          problems.push(
            `link ${href} in ${path.relative(ROOT, f)}: no id "${fragment}" on ${route}`,
          );
      }
    }
  }

  // Every anchor that ever existed (frozen at the base of the docs restructuring) still exists.
  let checkedAnchors = 0;
  if (existsSync(ANCHORS)) {
    const frozen = JSON.parse(readFileSync(ANCHORS, "utf8")) as {
      anchors: Record<string, string[]>;
    };
    for (const [source, list] of Object.entries(frozen.anchors)) {
      const route = docRoute(source);
      const ids = idsOf(route);
      if (!ids) {
        problems.push(`anchors: ${route} (${source}) is not generated`);
        continue;
      }
      for (const a of list) {
        checkedAnchors += 1;
        if (!ids.has(siteAnchor(a)))
          problems.push(`anchors: ${route}#${siteAnchor(a)} is gone (${source}#${a})`);
      }
    }
  }

  const js = all.filter((f) => f.endsWith(".js"));
  const sizes = js
    .map((f) => ({ file: path.relative(ROOT, f), gzip: gzipSync(readFileSync(f)).length }))
    .sort((a, b) => b.gzip - a.gzip);
  const totalJs = sizes.reduce((s, x) => s + x.gzip, 0);
  const largest = sizes[0]?.gzip ?? 0;
  const searchIndex = gzipSync(readFileSync(path.join(ROOT, "search-index.json"))).length;
  // The one chunk that asks for an adapter; no page may name it, or it would load before it is asked for.
  const island = js.filter((f) => readFileSync(f, "utf8").includes("requestAdapter"));
  if (island.length !== 1)
    problems.push(`WebGPU island: ${island.length} chunks ask for an adapter, not one`);
  const gpuIsland = island.reduce((s, f) => s + gzipSync(readFileSync(f)).length, 0);
  const home = readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const f of island)
    if (home.includes(path.basename(f)))
      problems.push(`WebGPU island: the homepage names ${path.basename(f)} before it is asked for`);
  const homeDocument = gzipSync(readFileSync(path.join(ROOT, "index.html"))).length;
  problems.push(
    ...budgetProblems({
      largestChunkGzip: largest,
      totalJsGzip: totalJs,
      searchIndexGzip: searchIndex,
      homeDocumentGzip: homeDocument,
      gpuIslandGzip: gpuIsland,
    }),
  );

  const report = {
    schema: "comforge-website-output-check/v1",
    files: all.length,
    htmlPages: all.filter((f) => f.endsWith(".html")).length,
    internalLinksChecked: checkedLinks,
    fragmentLinksChecked: checkedFragments,
    frozenAnchorsChecked: checkedAnchors,
    diagrams,
    javascript: { files: js.length, totalGzip: totalJs, largest: sizes.slice(0, 5) },
    searchIndexGzip: searchIndex,
    homeDocumentGzip: homeDocument,
    gpuIslandGzip: gpuIsland,
    budgets: BUDGETS,
    secretPatterns: SECRET_PATTERNS.map((p) => p.id),
    problems,
  };
  mkdirSync(path.join(SITE, "reports"), { recursive: true });
  writeFileSync(
    path.join(SITE, "reports", "output-check.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  if (problems.length > 0) {
    for (const p of problems.slice(0, 50)) console.error(`check-output: ${p}`);
    process.exit(1);
  }
  console.log(
    `check-output passed: ${report.htmlPages} pages, ${checkedLinks} internal links (${checkedFragments} with a fragment), ${checkedAnchors} frozen anchors, ${diagrams} diagrams, JS ${totalJs} B gzip (largest ${largest} B), homepage document ${homeDocument} B gzip, no secret-shaped strings`,
  );
}
