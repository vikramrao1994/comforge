/**
 * Issue #208: the visual audit, the same file on the baseline (Studio at #207's merge) and on this
 * build, over the same synthetic scenarios and window sizes. Run on demand only, never in CI:
 *
 * - `DESKTOP_CAPTURE=<dir>`: every audited screen, light and dark, standard and narrow window.
 * - `DESKTOP_MEASURE=<file.json>`: per screen, the visible words of the content pane, its scroll
 *   height, the layout shift while it loads and refreshes twice, and the native reads while idle;
 *   per journey, the clicks a person needs and the time to the useful result, and the input
 *   events' durations (Event Timing) for their p50 and p95.
 *
 * It reaches every screen by URL and every control by its accessible name, and where the two
 * builds differ it names both ways (one of them is tried, the click counted once).
 */
import { appendFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
const OUT = process.env.DESKTOP_MEASURE;
test.skip(!DIR && !OUT, "set DESKTOP_CAPTURE=<dir> or DESKTOP_MEASURE=<file> to audit");
test.skip(({ browserName }) => browserName !== "chromium", "audited in Chromium (Event Timing, layout shift)");
test.setTimeout(600_000);

export const SCREENS = [
  { name: "overview", query: "scenario=inbox" },
  { name: "workflows", query: "scenario=inbox&view=workflows" },
  { name: "executions", query: "scenario=inbox&view=jobs" },
  { name: "execution-running", query: "scenario=inbox&view=running" },
  { name: "execution-blocked", query: "scenario=inbox&view=blocked" },
  { name: "question", query: "scenario=question&view=running" },
  { name: "evidence", query: "scenario=settings-mcp&view=follow-up" },
  { name: "artifacts", query: "scenario=artifacts&view=files" },
  { name: "viewer-image", query: "scenario=artifacts&view=files", open: /^Open inbox-mockup\.png/ },
  { name: "viewer-details", query: "scenario=artifacts&view=files", open: /^Open inbox-mockup\.png/, press: "Details and provenance" },
  { name: "viewer-html", query: "scenario=artifacts&view=files", open: /^Open execution-focus-concept\.html/ },
  { name: "viewer-pdf", query: "scenario=artifacts&view=files", open: /^Open release-notes\.pdf/ },
  { name: "viewer-video", query: "scenario=artifacts&view=files", open: /^Open tour\.webm/ },
  { name: "viewer-markdown", query: "scenario=artifacts&view=files", open: /^Open studio-visual-storyboard\.md/ },
  { name: "viewer-refused", query: "scenario=artifacts&view=files", open: /^Open lane\.jpg/ },
  { name: "viewer-progress", query: "scenario=artifacts&view=files", open: /^Open full-walkthrough\.webm/, fake: { partMs: 1500 } },
  { name: "viewer-revoked", query: "scenario=artifacts&view=files", open: /^Open old-mockup\.png/ },
  { name: "readiness", query: "scenario=settings-large&view=repo-readiness" },
  { name: "mcp", query: "scenario=settings-mcp&view=repo-capabilities" },
  { name: "settings", query: "scenario=inbox&view=settings" },
  { name: "large-overview", query: "scenario=large" },
  { name: "large-executions", query: "scenario=large&view=jobs" },
  { name: "large-workflows", query: "scenario=large&view=workflows" },
  { name: "large-execution", query: "scenario=large&view=running" },
] as { name: string; query: string; open?: RegExp; press?: string; fake?: Record<string, unknown> }[];

const SIZES = [
  { name: "standard", width: 1180, height: 780 },
  { name: "narrow", width: 760, height: 560 },
] as const;

const settle = async (page: Page) => {
  for (let i = 0; i < 2; i += 1) {
    await page.waitForFunction(
      () =>
        !document.querySelector('[class*="-enter-active"], [class*="-leave-active"]') &&
        document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY),
    );
    await page.waitForTimeout(250);
  }
};

/** Layout shift and Event Timing, observed from the first byte (a script the page runs first). */
const OBSERVE = () => {
  const w = window as unknown as { __cls: number; __inputs: number[] };
  w.__cls = 0;
  w.__inputs = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__cls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (["click", "keydown", "pointerdown", "pointerup", "keyup"].includes(e.name)) w.__inputs.push(e.duration);
  }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
};

const words = (page: Page) => page.evaluate(() => (document.querySelector("#main") as HTMLElement | null)?.innerText.split(/\s+/).filter(Boolean).length ?? 0);
const height = (page: Page) => page.evaluate(() => (document.querySelector("#main .content-scroll") as HTMLElement | null)?.scrollHeight ?? 0);
const reads = (page: Page) => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length);
const cls = (page: Page) => page.evaluate(() => Number((window as unknown as { __cls: number }).__cls.toFixed(4)));
const inputs = (page: Page) => page.evaluate(() => (window as unknown as { __inputs: number[] }).__inputs);

/** One observer per page, whatever the number of navigations (an init script runs on each). */
const observed = new WeakSet<Page>();
async function open(page: Page, query: string) {
  if (!observed.has(page)) {
    await page.addInitScript(OBSERVE);
    observed.add(page);
  }
  const t0 = Date.now();
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1").first()).toBeVisible();
  const firstHeadingMs = Date.now() - t0;
  await settle(page);
  return firstHeadingMs;
}

/** The first of several ways that is on screen; clicked once. */
async function either(page: Page, ways: Locator[], timeout = 4000): Promise<Locator> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const way of ways)
      if (
        await way
          .first()
          .isVisible()
          .catch(() => false)
      )
        return way.first();
    await page.waitForTimeout(50);
  }
  throw new Error(`none of the ways is visible: ${ways.map(String).join(" | ")}`);
}

if (DIR)
  for (const size of SIZES)
    for (const theme of ["light", "dark"] as const)
      test.describe(`capture ${theme} ${size.name}`, () => {
        test.use({ viewport: { width: size.width, height: size.height }, colorScheme: theme });
        for (const screen of SCREENS)
          test(screen.name, async ({ page }) => {
            await open(page, screen.query);
            if (screen.open) {
              // A build without this control (the baseline has no viewer) has no such screen.
              const control = page.getByRole("button", { name: screen.open });
              test.skip(!(await control.isVisible().catch(() => false)), "this build has no such control");
              if (screen.fake) await page.evaluate((f) => Object.assign((window as unknown as { __fake: { state: object } }).__fake.state, f), screen.fake);
              await control.click();
              if (screen.fake) await page.waitForTimeout(2500);
              if (screen.press) {
                const more = page.getByRole("button", { name: screen.press });
                test.skip(!(await more.isVisible().catch(() => false)), "this build has no such control");
                await more.click();
              }
              await settle(page);
            }
            await page.screenshot({ path: `${DIR}/${screen.name}-${theme}-${size.name}.png` });
          });
      });

if (OUT) {
  test("screens: words, height, layout shift, idle reads", async ({ page }) => {
    for (const size of SIZES) {
      await page.setViewportSize({ width: size.width, height: size.height });
      for (const screen of SCREENS) {
        if (screen.open) continue;
        const firstHeadingMs = await open(page, screen.query);
        const before = await reads(page);
        // Two refreshes of unchanged data (POLL_MS is 4 s).
        await page.waitForTimeout(8_500);
        appendFileSync(
          OUT,
          `${JSON.stringify({
            kind: "screen",
            size: size.name,
            screen: screen.name,
            heading: await page.locator("h1").first().innerText(),
            firstHeadingMs,
            words: await words(page),
            scrollHeight: await height(page),
            cls: await cls(page),
            idleReads: (await reads(page)) - before,
          })}\n`,
        );
      }
    }
  });

  const JOURNEYS: { name: string; query: string; run: (page: Page) => Promise<number> }[] = [
    {
      name: "find-blocker",
      query: "scenario=inbox",
      run: async (page) => {
        (await either(page, [page.getByRole("button", { name: /^Resolve: #18/ })])).click();
        await expect(page.getByText("not permitted by policy").first()).toBeVisible();
        return 1;
      },
    },
    {
      name: "authorize",
      query: "scenario=inbox",
      run: async (page) => {
        (await either(page, [page.getByRole("button", { name: /^Review approval: #42/ })])).click();
        (await either(page, [page.getByRole("button", { name: /Approve 1 launch/ })])).click();
        await expect
          .poll(async () =>
            (await page.evaluate(() => (window as unknown as { __calls: { name: string }[] }).__calls)).some((c) => c.name === "control:authorizeLocal"),
          )
          .toBe(true);
        return 2;
      },
    },
    {
      name: "answer-question",
      query: "scenario=question",
      run: async (page) => {
        (await either(page, [page.getByRole("button", { name: /^Answer: #18/ })])).click();
        await page.getByLabel("Your answer").fill("Version 2");
        (await either(page, [page.getByRole("button", { name: /Send answer/ })])).click();
        await expect
          .poll(async () =>
            (await page.evaluate(() => (window as unknown as { __calls: { name: string }[] }).__calls)).some((c) => c.name === "control:answer"),
          )
          .toBe(true);
        return 2;
      },
    },
    {
      name: "inspect-evidence",
      query: "scenario=settings-mcp&view=follow-up",
      run: async (page) => {
        (await either(page, [page.getByRole("tab", { name: /^Evidence/ }), page.getByText("Tools used", { exact: true })])).click();
        // The useful result: what the tool record is worth (protected, same-user or telemetry).
        await expect(page.getByText(/Protected record|Same-user record|Agent-writable telemetry/).first()).toBeVisible();
        return 1;
      },
    },
    {
      name: "open-artifact",
      query: "scenario=artifacts&view=follow-up",
      run: async (page) => {
        // Studio before #208 has no viewer: file names under the GitHub evidence disclosure, read on
        // request, and no way to open one (the journey ends at the name: `opened: false`).
        (await either(page, [page.getByRole("tab", { name: /^Files/ }), page.getByText("GitHub evidence and advisory reviews", { exact: true })])).click();
        const next = await either(page, [page.getByRole("button", { name: /^Read evidence/ }), page.getByRole("button", { name: /^Open inbox-mockup\.png/ })]);
        if (/Read evidence/.test((await next.textContent()) ?? "")) {
          await next.click();
          await expect(page.getByText("inbox-mockup.png").first()).toBeVisible();
          return 2;
        }
        await next.click();
        await expect(page.getByRole("img", { name: /inbox-mockup\.png/ })).toBeVisible();
        return 2;
      },
    },
  ];

  for (const journey of JOURNEYS)
    test(`journey: ${journey.name}`, async ({ page }) => {
      const samples: { ms: number; clicks: number }[] = [];
      let durations: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        await open(page, journey.query);
        const t0 = Date.now();
        const clicks = await journey.run(page);
        samples.push({ ms: Date.now() - t0, clicks });
        durations = durations.concat(await inputs(page));
      }
      const sorted = [...durations].sort((a, b) => a - b);
      const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
      const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
      appendFileSync(
        OUT,
        `${JSON.stringify({ kind: "journey", journey: journey.name, clicks: samples[0]?.clicks, medianMs: ms[2], inputsOver16ms: sorted.length, inputP50: pct(0.5), inputP95: pct(0.95) })}\n`,
      );
    });
}
