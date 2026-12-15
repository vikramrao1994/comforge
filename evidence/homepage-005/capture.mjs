// Usage: SITE=<abs apps/website> node capture.mjs <static-root> <port> <out-dir> [--no-screens]
// Serves <static-root> and captures the homepage at the widths issue #162 names, in both themes:
// full-page screenshots (not committed: attached to the pull request), and per width the page
// height, horizontal overflow and section headings in order. Once, at 1440 px, after scrolling
// through the page: the visible words of <main> (the word-count baseline), and the page text and
// links the blind readers see.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const require = createRequire(path.join(process.env.SITE, "package.json"));
const { chromium } = require("playwright");
const [root, port, out] = [process.argv[2], Number(process.argv[3]), process.argv[4]];
const screens = !process.argv.includes("--no-screens");
mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream", "content-encoding": "gzip" });
  res.end(gzipSync(readFileSync(p)));
}).listen(port, "127.0.0.1");

const WIDTHS = [360, 390, 768, 1024, 1440, 1920];
const browser = await chromium.launch();
const metrics = {};
for (const scheme of ["light", "dark"]) {
  metrics[scheme] = {};
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    metrics[scheme][width] = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      headings: [...document.querySelectorAll("main h1, main h2")].map((h) => ({
        text: h.textContent?.trim().replace(/\s+/g, " ").slice(0, 80),
        size: getComputedStyle(h).fontSize,
        y: Math.round(h.getBoundingClientRect().top + window.scrollY),
      })),
    }));
    if (screens) await page.screenshot({ path: `${out}/home-${width}.${scheme}.png`, fullPage: true });
    await page.close();
  }
}
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
// Read the page as a reader does: scrolled through once, so everything that loads or hydrates on
// the way (a lazy chunk, a component that hydrates when visible) is in the state a reader sees.
for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 600) {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await page.waitForTimeout(150);
}
await page.waitForLoadState("networkidle");
await page.evaluate(() => window.scrollTo(0, 0));
const text = await page.evaluate(() => (document.querySelector("main") ?? document.body).innerText);
const links = await page.evaluate(() => [...(document.querySelector("main") ?? document.body).querySelectorAll("a")].map((a) => `${a.innerText.trim().replace(/\s+/g, " ")} -> ${a.getAttribute("href")}`));
const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
writeFileSync(`${out}/page-text.txt`, `${text}\n\n--- Links on the page ---\n${[...new Set(links)].join("\n")}\n`);
writeFileSync(`${out}/composition.json`, `${JSON.stringify({ words, metrics }, null, 2)}\n`);
console.log(JSON.stringify({ words, heights: Object.fromEntries(WIDTHS.map((w) => [w, metrics.light[w].height])), overflow: WIDTHS.filter((w) => metrics.light[w].overflowX || metrics.dark[w].overflowX) }));
await browser.close();
server.close();
