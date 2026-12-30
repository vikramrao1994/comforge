// Compares two builds of the homepage in Chromium: `node measure.mjs OLD_URL NEW_URL OUT.csv [loads] [steps]`, from apps/website.
// Cold loads alternate between the builds. A step's frames are read from the page; "submitted" are frames given to the GPU.
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const { chromium } = createRequire(path.resolve("package.json"))("@playwright/test");
const [, , OLD, NEW, OUT, LOADS = "9", STEPS = "56"] = process.argv;
const csv = createWriteStream(OUT);
csv.write("build,profile,renderer,metric,sample,value\n");
const all = new Map();
const put = (build, profile, renderer, metric, v) => {
  const k = `${metric}|${profile}|${renderer}|${build}`;
  if (!all.has(k)) all.set(k, []);
  all.get(k).push(v);
  csv.write(`${build},${profile},${renderer},${metric},${all.get(k).length},${Number(v).toFixed(4)}\n`);
};
const PROFILES = {
  desktop: { viewport: { width: 1440, height: 900 }, net: [10e6, 40], cpu: 1 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, net: [1.6e6, 150], cpu: 4 },
};
const browser = await chromium.launch({ channel: "chromium", args: ["--enable-unsafe-webgpu", "--enable-webgpu-developer-features"] });
const open = async (p, { slow }) => {
  const { net, cpu, ...ctx } = PROFILES[p];
  const c = await browser.newContext(ctx);
  const page = await c.newPage();
  const cdp = await c.newCDPSession(page);
  await cdp.send("Network.enable");
  if (slow) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: net[1], downloadThroughput: net[0] / 8, uploadThroughput: net[0] / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  return { c, page, cdp };
};
const BUILDS = [["old", OLD], ["new", NEW]];
for (let i = 0; i < Number(LOADS); i++)
  for (const p of Object.keys(PROFILES))
    for (const [b, url] of i % 2 ? [...BUILDS].reverse() : BUILDS) {
      const { c, page, cdp } = await open(p, { slow: true });
      const sizes = { js: 0, css: 0, all: 0 };
      const kind = new Map();
      cdp.on("Network.responseReceived", (e) => kind.set(e.requestId, e.type));
      cdp.on("Network.loadingFinished", (e) => {
        const t = kind.get(e.requestId);
        if (t === "Script") sizes.js += e.encodedDataLength;
        if (t === "Stylesheet") sizes.css += e.encodedDataLength;
        sizes.all += e.encodedDataLength;
      });
      await page.addInitScript(() => {
        window.M = { lcp: 0, cls: 0, adapter: 0 };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) M.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) M.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
        if (window.GPU) { const f = GPU.prototype.requestAdapter; GPU.prototype.requestAdapter = function (...a) { M.adapter++; return f.apply(this, a); }; }
      });
      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const m = await page.evaluate(() => window.M);
      put(b, p, "-", "lcp_ms", m.lcp);
      put(b, p, "-", "cls", m.cls);
      put(b, p, "-", "js_kB", sizes.js / 1000);
      put(b, p, "-", "css_kB", sizes.css / 1000);
      put(b, p, "-", "all_kB", sizes.all / 1000);
      put(b, p, "-", "adapter_on_load", m.adapter);
      await c.close();
    }
const NAMES = ["Blocked", "Revise", "Verify", "Deliver", "Plan", "Build"];
for (const p of Object.keys(PROFILES))
  // "timed": the same as "gpu" with timestamp queries added to the page's own pass; only its GPU times are kept.
  for (const r of ["svg", "gpu", "timed"])
    for (const [b, url] of BUILDS) {
      const { c, page } = await open(p, { slow: false });
      await page.addInitScript(() => {
        window.S = { submits: [], long: [], gpu: [] };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) S.long.push([e.startTime, e.duration]); }).observe({ type: "longtask" });
        if (window.GPUQueue) { const f = GPUQueue.prototype.submit; GPUQueue.prototype.submit = function (x) { S.submits.push(performance.now()); return f.call(this, x); }; }
      });
      if (r === "timed")
        await page.addInitScript(() => {
          const ask = GPUAdapter.prototype.requestDevice;
          GPUAdapter.prototype.requestDevice = async function (d = {}) {
            return ask.call(this, { ...d, requiredFeatures: [...(d.requiredFeatures ?? []), "timestamp-query"] });
          };
          const make = GPUDevice.prototype.createCommandEncoder;
          GPUDevice.prototype.createCommandEncoder = function (...a) { const e = make.apply(this, a); e.dev = this; return e; };
          const pass = GPUCommandEncoder.prototype.beginRenderPass;
          GPUCommandEncoder.prototype.beginRenderPass = function (d) {
            this.q = this.dev.createQuerySet({ type: "timestamp", count: 2 });
            return pass.call(this, { ...d, timestampWrites: { querySet: this.q, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
          };
          const finish = GPUCommandEncoder.prototype.finish;
          GPUCommandEncoder.prototype.finish = function (...a) {
            if (!this.q) return finish.apply(this, a);
            const from = this.dev.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
            const to = this.dev.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
            this.resolveQuerySet(this.q, 0, 2, from, 0);
            this.copyBufferToBuffer(from, 0, to, 0, 16);
            const c = finish.apply(this, a);
            setTimeout(() => to.mapAsync(GPUMapMode.READ).then(() => { const [x, y] = new BigUint64Array(to.getMappedRange()); S.gpu.push(Number(y - x) / 1e6); }).catch(() => {}), 0);
            return c;
          };
        });
      await page.goto(`${url}${r === "svg" ? "?renderer=svg" : ""}`, { waitUntil: "networkidle" });
      await page.getByTestId("context-scene").getByRole("tab", { name: "Build" }).and(page.locator(":enabled")).waitFor();
      const step = (name, quiet) => page.evaluate(([n, q]) => new Promise((done) => {
        const root = document.querySelector("[data-testid=context-scene]");
        const tab = [...root.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim() === n);
        const t0 = performance.now(); const s0 = S.submits.length; const g0 = S.gpu.length; const l0 = S.long.length; let changed = 0; let ended = 0;
        const stage = root.querySelector("[data-testid=stage]");
        tab.click();
        const look = () => {
          const now = performance.now();
          if (!changed && tab.getAttribute("aria-selected") === "true") changed = now - t0;
          if (!stage.dataset.moving && now - t0 > 200 && !ended) ended = now;
          if (ended && now - ended > q) done({ changed, frames: S.submits.slice(s0), long: S.long.slice(l0).map((x) => x[1]), gpu: S.gpu.slice(g0), idle: S.submits.filter((x) => x > ended + 150).length });
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }), [name, quiet]);
      await step("Plan", 300);
      for (let i = 0; i < Number(STEPS); i++) {
        const s = await step(NAMES[i % NAMES.length], 250);
        if (r === "timed") {
          for (const x of s.gpu) put(b, p, r, "gpu_pass_ms", x);
          put(b, p, r, "gpu_ms_per_step", s.gpu.reduce((n, x) => n + x, 0));
          continue;
        }
        put(b, p, r, "press_to_changed_ms", s.changed);
        put(b, p, r, "long_tasks_per_step", s.long.filter((x) => x > 50).length);
        put(b, p, r, "submits_at_rest", s.idle);
        if (r === "gpu") {
          put(b, p, r, "submits_per_step", s.frames.length);
          for (let k = 1; k < s.frames.length; k++) put(b, p, r, "submitted_interval_ms", s.frames[k] - s.frames[k - 1]);
        }
      }
      await c.close();
    }
await browser.close();
const q = (v, x) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(x * v.length))];
for (const k of [...all.keys()].filter((x) => x.endsWith("|old")).map((x) => x.slice(0, -4)))
  console.log(k.padEnd(44), ...["old", "new"].map((b) => { const v = all.get(`${k}|${b}`) ?? []; return `${b} n=${v.length} p50=${q(v, 0.5)?.toFixed(3)} p95=${q(v, 0.95)?.toFixed(3)}`.padEnd(46); }));
const slow = (b, p) => { const v = all.get(`submitted_interval_ms|${p}|gpu|${b}`) ?? []; return `${((100 * v.filter((x) => x > 25).length) / v.length).toFixed(2)}%`; };
for (const p of Object.keys(PROFILES)) console.log("over 25 ms", p, "old", slow("old", p), "new", slow("new", p));
csv.end();
