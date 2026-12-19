// Lab measurements of the homepage on a local static build: bytes, largest contentful paint and
// layout shift, desktop and phone, median of five loads each. Usage: bun perf.ts <site dir> <port>
import { spawn } from "node:child_process";
import path from "node:path";

const [site, port] = process.argv.slice(2) as [string, string];
const { chromium } = (await import(path.join(site, "node_modules/@playwright/test/index.js"))) as typeof import("@playwright/test");
const server = spawn("bun", ["scripts/serve.ts", port], { cwd: site, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch();
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
const out: Record<string, unknown> = {};
for (const [name, viewport, mobile] of [
  ["desktop 1440x900", { width: 1440, height: 900 }, false],
  ["phone 390x844, 4x CPU, slow 4G", { width: 390, height: 844 }, true],
] as const) {
  const lcps: number[] = [];
  const clss: number[] = [];
  let bytes = { document: 0, script: 0, image: 0, other: 0, requests: 0 };
  let element = "";
  for (let i = 0; i < 5; i += 1) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 3 : 1 });
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    await client.send("Network.enable");
    if (mobile) {
      await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await client.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    }
    const sizes = { document: 0, script: 0, image: 0, other: 0, requests: 0 };
    const types = new Map<string, string>();
    client.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
    client.on("Network.loadingFinished", (e) => {
      const type = types.get(e.requestId) ?? "Other";
      const key = type === "Document" ? "document" : type === "Script" ? "script" : type === "Image" ? "image" : "other";
      sizes[key] += e.encodedDataLength;
      sizes.requests += 1;
    });
    await page.addInitScript(() => {
      (window as unknown as { __lcp: number; __lcpEl: string; __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        const last = list.getEntries().at(-1) as PerformanceEntry & { element?: Element };
        (window as unknown as { __lcp: number }).__lcp = last.startTime;
        (window as unknown as { __lcpEl: string }).__lcpEl = `${last.element?.tagName.toLowerCase() ?? "?"}${last.element?.id ? `#${last.element.id}` : ""}`;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
          if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const m = await page.evaluate(() => ({ lcp: (window as unknown as { __lcp: number }).__lcp, el: (window as unknown as { __lcpEl: string }).__lcpEl, cls: (window as unknown as { __cls: number }).__cls }));
    lcps.push(m.lcp);
    clss.push(m.cls);
    element = m.el;
    bytes = sizes;
    await context.close();
  }
  out[name] = {
    lcpMs: Math.round(median(lcps)),
    lcpRangeMs: [Math.round(Math.min(...lcps)), Math.round(Math.max(...lcps))],
    lcpElement: element,
    cls: Number(median(clss).toFixed(4)),
    transferredBytes: bytes,
  };
}
await browser.close();
server.kill();
console.log(JSON.stringify(out, null, 1));
