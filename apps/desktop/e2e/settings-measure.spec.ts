/**
 * Issue #206: what the repository settings cost a person and the window, over the same synthetic
 * repository (`permissions` scenario), measured the same way on 0.1.5 and on this build: visible
 * words, scroll height, time to the settings panel, and native reads while it sits idle. Opened
 * through the 0.1.5 Permissions route, which this build maps to Capabilities; this build's other
 * settings tabs are measured too, so a total can be compared with 0.1.5's single page.
 * Run on demand only (numbers depend on the machine):
 * `DESKTOP_MEASURE=<file.json> bunx playwright test e2e/settings-measure.spec.ts --project=chromium`.
 */
import { appendFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const OUT = process.env.DESKTOP_MEASURE;
test.skip(!OUT, "set DESKTOP_MEASURE=<file> to measure");
test.skip(({ browserName }) => browserName !== "chromium", "measured in Chromium");
test.setTimeout(300_000);

const words = (page: Page) =>
  page.evaluate(() => (document.querySelector('[role="tabpanel"]') as HTMLElement | null)?.innerText.split(/\s+/).filter(Boolean).length ?? 0);
/** The tallest scrolling area: the window's own content pane scrolls, not the document. */
const height = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll("*")].map((e) =>
        getComputedStyle(e).overflowY === "auto" || getComputedStyle(e).overflowY === "scroll" ? e.scrollHeight : 0,
      ),
      document.documentElement.scrollHeight,
    ),
  );
const reads = (page: Page) => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length);

async function measure(page: Page, view: string) {
  const t0 = Date.now();
  await page.goto(`/preview.html?scenario=permissions&view=${view}`);
  await expect(page.locator('[role="tabpanel"]')).toBeVisible();
  await page.waitForTimeout(800);
  const ms = Date.now() - t0;
  const before = await reads(page);
  await page.waitForTimeout(10_000);
  return { view, words: await words(page), scrollHeight: await height(page), openMs: ms, idleCalls: (await reads(page)) - before };
}

test("repository settings: words, height, time, idle reads", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 780 });
  const rows = [await measure(page, "permissions")];
  for (const view of ["repo-environment", "repo-automation"]) {
    // 0.1.5 has no such view: it stays on the overview of jobs, with no repository tab.
    await page.goto(`/preview.html?scenario=permissions&view=${view}`);
    await page.waitForTimeout(800);
    const tab = page.locator('[role="tab"][aria-selected="true"]');
    if ((await tab.count()) > 0 && (await tab.innerText()) !== "Overview") rows.push(await measure(page, view));
  }
  appendFileSync(OUT as string, `${JSON.stringify({ at: new Date().toISOString(), rows })}\n`);
});
