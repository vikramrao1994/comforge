// Usage: CHROME_PATH=<chromium> LIGHTHOUSE=<lighthouse bin> node lighthouse.mjs <static-root> <port> <runs> <out.json>
// Serves <static-root> with gzip and runs Lighthouse on the homepage: the mobile default
// (simulated slow 4G, 4x CPU slowdown) and the desktop preset, <runs> times each. Records the
// medians of the category scores, LCP, CLS, TBT and FCP. Lighthouse is run from a scratch install
// (`bun add lighthouse@12`), not a dependency of the site.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const [root, port, runs, out] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4]), process.argv[5]];
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream", "content-encoding": "gzip" });
  res.end(gzipSync(readFileSync(p)));
}).listen(port, "127.0.0.1");

const med = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const results = {};
for (const form of ["mobile", "desktop"]) {
  const rs = [];
  for (let r = 0; r < runs; r++) {
    const args = [`http://127.0.0.1:${port}/`, "--output=json", "--quiet", "--chrome-flags=--headless=new", "--only-categories=performance,accessibility,best-practices,seo"];
    if (form === "desktop") args.push("--preset=desktop");
    // Asynchronous: the server above runs in this process and must keep answering.
    const { stdout } = await promisify(execFile)(process.env.LIGHTHOUSE, args, { maxBuffer: 1 << 28 });
    const json = JSON.parse(stdout);
    const a = json.audits;
    rs.push({
      performance: json.categories.performance.score * 100,
      accessibility: json.categories.accessibility.score * 100,
      bestPractices: json.categories["best-practices"].score * 100,
      seo: json.categories.seo.score * 100,
      lcpMs: Math.round(a["largest-contentful-paint"].numericValue),
      fcpMs: Math.round(a["first-contentful-paint"].numericValue),
      tbtMs: Math.round(a["total-blocking-time"].numericValue),
      cls: Number(a["cumulative-layout-shift"].numericValue.toFixed(4)),
      lcpElement: a["largest-contentful-paint-element"]?.details?.items?.[0]?.items?.[0]?.node?.snippet ?? null,
    });
  }
  results[form] = { runs: rs, median: Object.fromEntries(["performance", "accessibility", "bestPractices", "seo", "lcpMs", "fcpMs", "tbtMs", "cls"].map((k) => [k, med(rs.map((x) => x[k]))])) };
}
server.close();
const version = execFileSync(process.env.LIGHTHOUSE, ["--version"]).toString().trim();
writeFileSync(out, `${JSON.stringify({ lighthouse: version, conditions: "local static server with gzip on 127.0.0.1; mobile = Lighthouse default (simulated throttling: 150 ms RTT, 1.6 Mbps, 4x CPU); desktop = --preset=desktop", results }, null, 2)}\n`);
console.log(JSON.stringify({ mobile: results.mobile.median, desktop: results.desktop.median }, null, 2));
