/**
 * `bun evidence/docs-skill-001/measure.ts <baseURL> <label> <out.json>` — the runtime and output
 * measurements of docs/reports/docs-skill-001.md, taken the same way on the baseline and the head
 * against `bun scripts/serve.ts` on a generated site (apps/website; run `bun run generate` first,
 * and pass the checkout's apps/website as the working directory). Uses the website's Playwright.
 *
 * Per route, in a fresh context (cold cache), desktop 1440 px, light, motion allowed:
 * transferred bytes by resource type (gzip size of each body, as a compressing host serves it),
 * the JavaScript requested before `load`, DOM elements, local LCP and CLS, and the animations
 * still running 4 s after load (idle motion). The search index is measured when search opens.
 * From .output: every JS chunk, the largest, the search index, the homepage document and each
 * Mermaid SVG. Local numbers on one machine: compare a baseline and a head, not other machines.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "../../apps/website/node_modules/playwright-core";

const [base, label, out] = process.argv.slice(2) as [string, string, string];
const ROUTES = [
  "/",
  "/docs/concepts/architecture",
  "/docs/security/authorization-and-trust",
  "/docs/getting-started/quickstart-cli",
];
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

const output = path.resolve(".output/public");
const js = walk(path.join(output, "_nuxt")).filter((f) => f.endsWith(".js"));
const jsGz = js.map((f) => gz(readFileSync(f)));
const svgs = walk(path.join(output, "docs-assets/mermaid")).filter((f) => f.endsWith(".svg"));
const svgBytes = svgs.map((f) => statSync(f).size);
const files = {
  jsChunks: js.length,
  totalJsGzip: jsGz.reduce((a, b) => a + b, 0),
  largestChunkGzip: Math.max(...jsGz),
  searchIndexGzip: gz(readFileSync(path.join(output, "search-index.json"))),
  homeDocumentGzip: gz(readFileSync(path.join(output, "index.html"))),
  diagrams: svgs.length,
  largestSvgBytes: Math.max(...svgBytes),
  allSvgBytes: svgBytes.reduce((a, b) => a + b, 0),
};

const browser = await chromium.launch();
const routes: Record<string, unknown> = {};
for (const route of ROUTES) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const bytes: Record<string, number> = {};
  const scriptsBeforeLoad: string[] = [];
  let loaded = false;
  page.on("load", () => {
    loaded = true;
  });
  page.on("response", async (r) => {
    const type = r.request().resourceType();
    try {
      const body = await r.body();
      bytes[type] = (bytes[type] ?? 0) + gz(body);
      if (type === "script" && !loaded) scriptsBeforeLoad.push(String(gz(body)));
    } catch {}
  });
  await page.addInitScript(() => {
    (window as unknown as { __m: { lcp: number; cls: number } }).__m = { lcp: 0, cls: 0 };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        (window as unknown as { __m: { lcp: number } }).__m.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
        if (!e.hadRecentInput) (window as unknown as { __m: { cls: number } }).__m.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  const start = Date.now();
  await page.goto(base + route, { waitUntil: "load" });
  const loadMs = Date.now() - start;
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(4000);
  const m = await page.evaluate(() => ({
    dom: document.getElementsByTagName("*").length,
    running: document.getAnimations().filter((a) => a.playState === "running").length,
    ...(window as unknown as { __m: { lcp: number; cls: number } }).__m,
  }));
  routes[route] = {
    loadMs,
    transferGzip: bytes,
    initialJsGzip: scriptsBeforeLoad.map(Number).reduce((a, b) => a + b, 0),
    domElements: m.dom,
    lcpMs: Math.round(m.lcp),
    cls: Number(m.cls.toFixed(4)),
    runningAnimationsAfterIdle: m.running,
  };
  await context.close();
}

// The search index is fetched only when search opens.
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
await page.goto(`${base}/docs`, { waitUntil: "networkidle" });
const indexFetch = page.waitForResponse((r) => r.url().includes("search-index.json"), { timeout: 15000 });
await page.keyboard.press("Meta+K");
await page.keyboard.press("Control+K");
const searchFetch = await indexFetch.then(async (r) => gz(await r.body())).catch(() => null);
await browser.close();

writeFileSync(out, `${JSON.stringify({ label, files, routes, searchFetchGzip: searchFetch }, null, 2)}\n`);
console.log(`measured ${label}: ${out}`);
