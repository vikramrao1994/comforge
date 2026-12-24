/**
 * The window's cost in Chromium over synthetic data: time to the first heading, the bundle it
 * loads, a navigation, and the work done while idle (four-second refreshes, nothing changing).
 * Run on demand only, never in CI (timings depend on the machine):
 * `DESKTOP_MEASURE=<file.json> bunx playwright test e2e/measure.spec.ts --project=chromium`.
 * Reaches every screen through the navigation, so the same file measures an older build.
 * The first previews of files are timed in WebKit too (`--project=webkit`).
 */
import { appendFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const OUT = process.env.DESKTOP_MEASURE;
test.skip(!OUT, "set DESKTOP_MEASURE=<file> to measure");
test.setTimeout(300_000);

const RUNS = 5;

test("startup, bundle, navigation and idle", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "CDP metrics are Chromium's");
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

// From the press that opens a file to the second frame after its preview is drawn: the fetch from
// the synthetic bridge, the check against the manifest and the drawing. Small files only; no recording, whose decoder
// is not in every browser.
test("a file's first preview", async ({ page, browserName }) => {
  const files = [
    ["inbox-mockup.png", ".viewer-canvas img"],
    ["execution-focus-concept.html", ".viewer-canvas img"],
    ["studio-visual-storyboard.md", ".viewer-page"],
    ["release-notes.pdf", "canvas"],
  ] as const;
  for (const [name, drawn] of files)
    for (let run = 0; run < 20; run += 1) {
      // A new page each time: the window keeps the bytes of a small file it has checked.
      await page.goto("/preview.html?scenario=artifacts&view=files");
      await expect(page.getByRole("button", { name: new RegExp(`^Open ${name}`) }).first()).toBeVisible();
      const ms = await page.evaluate(
        ([name, drawn]) =>
          new Promise<number>((done, fail) => {
            const began = performance.now();
            const ready = () => {
              const e = document.querySelector(`dialog.artifact-viewer[open] ${drawn}`);
              if (e instanceof HTMLImageElement) return e.complete && e.naturalWidth > 0;
              // A page of a PDF is drawn when something is on its canvas.
              if (e instanceof HTMLCanvasElement)
                return (
                  e.width > 0 &&
                  (e
                    .getContext("2d")
                    ?.getImageData(0, 0, e.width, e.height)
                    .data.some((v) => v !== 0) ??
                    false)
                );
              return Boolean(e?.textContent?.trim());
            };
            const look = () => {
              if (ready()) return requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - began)));
              if (performance.now() - began > 10_000) return fail(new Error(`${name} was not drawn`));
              requestAnimationFrame(look);
            };
            const button = [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? "").startsWith(`Open ${name}`));
            if (!button) return fail(new Error(`no button opens ${name}`));
            button.click();
            look();
          }),
        [name, drawn] as const,
      );
      appendFileSync(OUT as string, `${JSON.stringify({ preview: name, browserName, run, ms: Math.round(ms) })}\n`);
    }
});
