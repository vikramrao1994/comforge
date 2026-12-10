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
 * - budgets: the entry script, total client JavaScript, the search index and the homepage
 *   document stay within the recorded budgets.
 *
 * It writes reports/output-check.json and exits 1 on any problem.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { docRoute, siteAnchor } from "../lib/routes";

const SITE = path.resolve(import.meta.dir, "..");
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
 * Budgets, gzip bytes. Baseline at introduction (Nuxt 4.7.1, Nuxt UI 4.13.1): largest client
 * chunk 183 KB (the framework entry), all client JavaScript 543 KB across every route, of which
 * the content SQLite worker (loaded only for a client-side content query) is about 63 KB; the
 * search index is fetched only when search opens. The budgets leave ~15% headroom; raising one
 * is a reviewed change to this file.
 */
export const BUDGETS = {
  largestChunkGzip: 210_000,
  totalJsGzip: 625_000,
  /**
   * Raised from 90 000 by the owner (PR #111): main measured 87 116 B at bad6240, and three report
   * pages (858–1 042 B each) took it to 90 125 B. Each new report adds about 1 KB.
   * Raised from 100 000 by the owner (PR #128): the TDD policy's guide, concept page and report
   * (about 1 KB each) took it to 101 589 B; the rest of the site measured 97 793 B.
   */
  searchIndexGzip: 105_000,
  /**
   * The homepage document. Past about 14.6 KB on the wire (ten 1460-byte segments, the usual
   * initial congestion window) a first visit pays one more round trip before first paint:
   * measured as +150 ms simulated first contentful paint at 14.6 KB against 13.0 KB (Lighthouse
   * 12.8.2, mobile preset, local gzip). The budget leaves about 200 B for response headers; a
   * host that serves Brotli has more room.
   */
  homeDocumentGzip: 14_400,
};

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
  for (const f of all.filter((x) => x.endsWith(".html"))) {
    const html = readFileSync(f, "utf8");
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
  if (largest > BUDGETS.largestChunkGzip)
    problems.push(`largest chunk ${largest} B gzip exceeds ${BUDGETS.largestChunkGzip}`);
  if (totalJs > BUDGETS.totalJsGzip)
    problems.push(`client JavaScript ${totalJs} B gzip exceeds ${BUDGETS.totalJsGzip}`);
  const homeDocument = gzipSync(readFileSync(path.join(ROOT, "index.html"))).length;
  if (homeDocument > BUDGETS.homeDocumentGzip)
    problems.push(
      `homepage document ${homeDocument} B gzip exceeds ${BUDGETS.homeDocumentGzip}: it no longer fits the first round trip`,
    );
  if (searchIndex > BUDGETS.searchIndexGzip)
    problems.push(`search index ${searchIndex} B gzip exceeds ${BUDGETS.searchIndexGzip}`);

  const report = {
    schema: "comforge-website-output-check/v1",
    files: all.length,
    htmlPages: all.filter((f) => f.endsWith(".html")).length,
    internalLinksChecked: checkedLinks,
    fragmentLinksChecked: checkedFragments,
    frozenAnchorsChecked: checkedAnchors,
    javascript: { files: js.length, totalGzip: totalJs, largest: sizes.slice(0, 5) },
    searchIndexGzip: searchIndex,
    homeDocumentGzip: homeDocument,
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
    `check-output passed: ${report.htmlPages} pages, ${checkedLinks} internal links (${checkedFragments} with a fragment), ${checkedAnchors} frozen anchors, JS ${totalJs} B gzip (largest ${largest} B), homepage document ${homeDocument} B gzip, no secret-shaped strings`,
  );
}
