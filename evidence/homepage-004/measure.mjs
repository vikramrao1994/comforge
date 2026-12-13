// Usage: node measure.mjs <static-root> <port> <runs> <out.json>
// Serves <static-root> (directory -> index.html) and measures the homepage in Chromium:
// LCP, CLS, DOM elements, page height, transferred HTML/JS bytes, third-party requests,
// and long tasks / layout shifts in a 3 s idle window after load.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const require = createRequire(path.join(process.env.SITE, "package.json"));
const { chromium } = require("playwright");
const [root, port, runs, out] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4]), process.argv[5]];
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const server = createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  const body = gzipSync(readFileSync(p));
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream", "content-encoding": "gzip" });
  res.end(body);
}).listen(port, "127.0.0.1");

const browser = await chromium.launch();
const results = [];
for (const width of [1440, 390]) for (let r = 0; r < runs; r++) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  const bytes = { html: 0, js: 0, css: 0, other: 0 }; const thirdParty = [];
  page.on("response", async (resp) => {
    const u = new URL(resp.url());
    if (u.hostname !== "127.0.0.1") { thirdParty.push(resp.url()); return; }
    const size = Number((await resp.headerValue("content-length")) ?? 0) || (await resp.body().catch(() => Buffer.alloc(0))).length;
    const t = resp.headers()["content-type"] ?? "";
    if (t.includes("html")) bytes.html += size; else if (t.includes("javascript")) bytes.js += size; else if (t.includes("css")) bytes.css += size; else bytes.other += size;
  });
  await page.addInitScript(() => {
    window.__m = { lcp: 0, cls: 0, longTasks: 0, idleShifts: 0, idle: false };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__m.cls += e.value; if (window.__m.idle) window.__m.idleShifts++; } }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => { if (window.__m.idle) window.__m.longTasks += l.getEntries().length; }).observe({ type: "longtask", buffered: true });
  });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2500); // the 1800 ms ambient ripple settles
  await page.evaluate(() => { window.__m.idle = true; window.__frames = 0; const f = () => { window.__frames++; if (window.__m.idle) requestAnimationFrame(f); }; });
  await page.waitForTimeout(3000);
  const m = await page.evaluate(() => ({
    ...window.__m,
    dom: document.getElementsByTagName("*").length,
    height: document.documentElement.scrollHeight,
    runningAnimations: document.getAnimations().filter((a) => a.playState === "running").length,
  }));
  results.push({ width, run: r + 1, ...m, transfer: bytes, thirdParty });
  await ctx.close();
}
await browser.close(); server.close();
const summary = {};
for (const w of [1440, 390]) {
  const rs = results.filter((x) => x.width === w);
  const med = (k) => { const v = rs.map(k).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  summary[w] = { runs: rs.length, lcpMedianMs: Math.round(med((x) => x.lcp)), clsMax: Math.max(...rs.map((x) => x.cls)), dom: med((x) => x.dom), height: med((x) => x.height), htmlBytes: med((x) => x.transfer.html), jsBytes: med((x) => x.transfer.js), cssBytes: med((x) => x.transfer.css), idleLongTasks: Math.max(...rs.map((x) => x.longTasks)), idleLayoutShifts: Math.max(...rs.map((x) => x.idleShifts)), runningAnimationsAfterSettle: Math.max(...rs.map((x) => x.runningAnimations)), thirdPartyRequests: rs.reduce((n, x) => n + x.thirdParty.length, 0) };
}
writeFileSync(out, JSON.stringify({ root, summary, results }, null, 2));
console.log(JSON.stringify(summary, null, 2));
