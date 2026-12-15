// Usage: SITE=<abs apps/website> node motion.mjs <static-root> <port> <out-dir>
// Motion evidence for the connected-agents handoff (issue #165, revision 1): serves <static-root>,
// presses "Play the handoff" and captures the stage while it plays, at 1440 px (dark) and 390 px
// (light): for each of the five stages one frame about 120 ms after the stage changed (the packet
// in transit) and one once it has settled. Then the same with reduced motion (Play settles on the
// last stage, nothing travels). Writes the frames (not committed: attached to the pull request)
// and motion.json: per frame the stage, the packet's path and direction, its offset from rest in
// px (non-zero only in transit) and the animations running.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const require = createRequire(path.join(process.env.SITE, "package.json"));
const { chromium } = require("playwright");
const [root, port, out] = [process.argv[2], Number(process.argv[3]), process.argv[4]];
mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream", "content-encoding": "gzip" });
  res.end(gzipSync(readFileSync(p)));
}).listen(port, "127.0.0.1");

const state = (page) => page.evaluate(() => {
  const relay = document.querySelector("[data-testid=agent-relay]");
  const stage = document.querySelector("[data-testid=relay-stage]");
  const parcel = stage.querySelector(".parcel");
  const m = parcel ? new DOMMatrix(getComputedStyle(parcel).transform) : null;
  return {
    stage: Number(relay.dataset.stage),
    playing: relay.dataset.playing === "true",
    link: stage.dataset.link,
    dir: stage.dataset.dir,
    packet: parcel?.textContent ?? null,
    offsetPx: m ? Math.round(Math.hypot(m.m41, m.m42)) : 0,
    running: document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName ?? "transition"),
    infinite: document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length,
  };
});

const browser = await chromium.launch();
const frames = [];
for (const [name, viewport, scheme] of [["desktop-dark", { width: 1440, height: 900 }, "dark"], ["mobile-light", { width: 390, height: 844 }, "light"]]) {
  for (const reduced of [false, true]) {
    const page = await browser.newPage({ viewport });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    const stage = page.getByTestId("relay-stage");
    await stage.scrollIntoViewIfNeeded();
    await page.getByTestId("relay-play").waitFor({ state: "visible" });
    await page.waitForFunction(() => !document.querySelector("[data-testid=relay-play]").disabled);
    const shot = async (label) => {
      const file = `${name}${reduced ? "-reduced" : ""}-${label}.png`;
      await stage.screenshot({ path: path.join(out, file) });
      frames.push({ file, viewport: name, reducedMotion: reduced, label, ...(await state(page)) });
    };
    await shot("0-before-play");
    await page.getByTestId("relay-play").click();
    if (reduced) {
      await page.waitForTimeout(300);
      await shot("1-after-play");
    } else {
      for (let i = 1; i <= 4; i++) {
        await page.waitForFunction((n) => document.querySelector("[data-testid=agent-relay]").dataset.stage === String(n), i, { timeout: 8000 });
        await page.waitForTimeout(120);
        await shot(`${i}-transit`);
        await page.waitForTimeout(1200);
        await shot(`${i}-settled`);
      }
      await page.waitForTimeout(3600);
      frames.push({ file: null, viewport: name, reducedMotion: false, label: "after-the-end", ...(await state(page)) });
    }
    await page.close();
  }
}
await browser.close();
server.close();
writeFileSync(path.join(out, "motion.json"), `${JSON.stringify({ schema: "comforge-evidence-motion/v1", frames }, null, 2)}\n`);
console.log(JSON.stringify(frames.map((f) => [f.viewport, f.reducedMotion ? "reduced" : "motion", f.label, f.stage, f.link, f.dir, f.offsetPx, f.running.length])));
