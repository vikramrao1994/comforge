// Homepage measurement for homepage-003: same method before and after.
// usage: SITE=apps/website bun evidence/homepage-003/measure.ts <baseURL> <label> <outDir>
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SITE = process.env.SITE ?? "apps/website";
const { chromium } = require(`${SITE}/node_modules/@playwright/test`);

const [base, label, out] = process.argv.slice(2) as [string, string, string];
mkdirSync(path.join(out, "shots"), { recursive: true });
const WIDTHS = [1440, 1024, 768, 390, 320];
const THEMES = ["light", "dark"] as const;

const counters = () => {
  const w = window as unknown as Record<string, number>;
  w.__mq = 0;
  w.__io = 0;
  w.__vis = 0;
  const add = MediaQueryList.prototype.addEventListener;
  MediaQueryList.prototype.addEventListener = function (...a: Parameters<typeof add>) {
    if (a[0] === "change") w.__mq++;
    return add.apply(this, a);
  };
  const IO = window.IntersectionObserver;
  window.IntersectionObserver = class extends IO {
    constructor(...a: ConstructorParameters<typeof IO>) {
      super(...a);
      w.__io++;
    }
  } as typeof IO;
  const dadd = document.addEventListener;
  document.addEventListener = function (...a: Parameters<typeof dadd>) {
    if (a[0] === "visibilitychange") w.__vis++;
    return dadd.apply(this, a);
  } as typeof dadd;
  w.__cls = 0;
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as unknown as { hadRecentInput: boolean; value: number }[])
      if (!e.hadRecentInput) w.__cls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
  w.__lcp = 0;
  new PerformanceObserver((l) => {
    const e = l.getEntries().at(-1);
    if (e) w.__lcp = e.startTime;
  }).observe({ type: "largest-contentful-paint", buffered: true });
};

const browser = await chromium.launch();
const result: Record<string, unknown> = { label, base, date: new Date().toISOString() };

// Layout and full-page screenshots, every width and theme.
const layout = [];
for (const theme of THEMES)
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(base, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const heroBottom = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="install-copy"]')?.getBoundingClientRect();
      return r ? Math.round(r.bottom) : null;
    });
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.screenshot({ path: path.join(out, "shots", `${theme}-${width}.png`), fullPage: true });
    await page.screenshot({ path: path.join(out, "shots", `${theme}-${width}-fold.png`) });
    layout.push({ theme, width, horizontalOverflowPx: overflow, installCopyBottomPx: heroBottom, pageHeightPx: height });
    await ctx.close();
  }
result.layout = layout;

// Zoom: 200% and 400% approximated by a narrow CSS viewport at the same device width (1280/2, 1280/4).
const zoom = [];
for (const [factor, width] of [[2, 640], [4, 320]] as const) {
  const ctx = await browser.newContext({ viewport: { width, height: 400 }, deviceScaleFactor: factor });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  zoom.push({ zoom: `${factor * 100}%`, cssWidth: width, horizontalOverflowPx: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) });
  await ctx.close();
}
result.zoom = zoom;

// Runtime: three runs, motion allowed, desktop 1440.
const runs = [];
for (let i = 0; i < 3; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
  const page = await ctx.newPage();
  await page.addInitScript(counters);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  const metric = async () => Object.fromEntries(((await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] }).metrics.map((m) => [m.name, m.value]));
  const a = await metric();
  await page.waitForTimeout(2000);
  const b = await metric();
  const r = await page.evaluate(() => {
    const w = window as unknown as Record<string, number>;
    return {
      domElements: document.getElementsByTagName("*").length,
      lcpMs: Math.round(w.__lcp),
      cls: Number(w.__cls.toFixed(4)),
      runningAnimationsAfter3s: document.getAnimations().filter((x) => x.playState === "running").length,
      infiniteAnimations: document.getAnimations().filter((x) => x.effect?.getTiming().iterations === Infinity).length,
      reducedMotionChangeListeners: w.__mq,
      intersectionObservers: w.__io,
      visibilityListeners: w.__vis,
    };
  });
  runs.push({
    ...r,
    idleWindow2s: {
      layouts: b.LayoutCount - a.LayoutCount,
      styleRecalcs: b.RecalcStyleCount - a.RecalcStyleCount,
      scriptMs: Math.round((b.ScriptDuration - a.ScriptDuration) * 1000),
    },
  });
  await ctx.close();
}
result.runs = runs;

// Ambient storyboard: hero frames during the entrance, and the reduced-motion still.
for (const theme of THEMES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: "no-preference" });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-testid=ambient-field][data-armed]");
  const t0 = Date.now();
  for (const at of [0, 300, 600, 900, 1200, 1500, 1800, 2600]) {
    const wait = at - (Date.now() - t0);
    if (wait > 0) await page.waitForTimeout(wait);
    await page.screenshot({ path: path.join(out, "shots", `ambient-${theme}-${String(at).padStart(4, "0")}.png`), clip: { x: 0, y: 0, width: 1440, height: 760 } });
  }
  await ctx.close();
  const still = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
  const sp = await still.newPage();
  await sp.goto(base, { waitUntil: "networkidle" });
  await sp.screenshot({ path: path.join(out, "shots", `ambient-${theme}-reduced.png`), clip: { x: 0, y: 0, width: 1440, height: 760 } });
  await still.close();
}

await browser.close();
writeFileSync(path.join(out, `${label}-metrics.json`), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ layout: result.layout, zoom: result.zoom, runs: result.runs }, null, 1));
