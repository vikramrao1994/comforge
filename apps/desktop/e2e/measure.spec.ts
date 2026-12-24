/**
 * The window's cost in Chromium over synthetic data: time to the first heading, the bundle it
 * loads, a navigation, and the work done while idle (four-second refreshes, nothing changing).
 * Run on demand only, never in CI (timings depend on the machine):
 * `DESKTOP_MEASURE=<file.json> bunx playwright test e2e/measure.spec.ts --project=chromium`.
 * Reaches every screen through the navigation, so the same file measures an older build.
 */
import { appendFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const OUT = process.env.DESKTOP_MEASURE;
test.skip(!OUT, "set DESKTOP_MEASURE=<file> to measure");
test.skip(({ browserName }) => browserName !== "chromium", "CDP metrics are Chromium's");
test.setTimeout(300_000);

const RUNS = 5;

test("startup, bundle, navigation and idle", async ({ page, context }) => {
  for (let run = 0; run < RUNS; run += 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    let bytes = 0;
    const onResponse = async (r: { url(): string; body(): Promise<Buffer> }) => {
      if (/\.(js|css)$/.test(new URL(r.url()).pathname)) bytes += (await r.body().catch(() => Buffer.alloc(0))).length;
    };
    page.on("response", onResponse);
    // The window remembers its screen for the session; every run starts on the first one.
    if (run > 0) await page.evaluate(() => sessionStorage.clear());
    await page.goto("about:blank");
    await page.goto("/preview.html?scenario=inbox", { waitUntil: "commit" });
    await expect(page.locator("h1")).toHaveText(/^(Inbox|Overview)$/);
    const firstHeading = await page.evaluate(() => performance.now());
    page.off("response", onResponse);

    // Navigation: Jobs and back, keyboard-driven, to the new heading.
    const t0 = await page.evaluate(() => performance.now());
    const jobs = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^(Jobs|Executions)/ });
    await jobs.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("h1")).toHaveText(/^(Jobs|Executions)$/);
    const navigation = (await page.evaluate(() => performance.now())) - t0;

    // Idle: 30 s, seven refreshes of unchanged synthetic data.
    const before = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    await page.waitForTimeout(30_000);
    const after = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const d = (k: string) => Number(((after[k] ?? 0) - (before[k] ?? 0)).toFixed(4));
    const row = {
      run,
      firstHeadingMs: Math.round(firstHeading),
      bundleBytes: bytes,
      navigationMs: Math.round(navigation),
      idle30s: {
        taskMs: Math.round(d("TaskDuration") * 1000),
        scriptMs: Math.round(d("ScriptDuration") * 1000),
        layouts: d("LayoutCount"),
        styleRecalcs: d("RecalcStyleCount"),
      },
      jsHeapMiB: Number(((after.JSHeapUsedSize ?? 0) / 1048576).toFixed(1)),
      nodes: after.Nodes,
    };
    appendFileSync(OUT as string, `${JSON.stringify(row)}\n`);
    await cdp.detach();
  }
});
