/**
 * Screens of a repository being set up (issue #241) over synthetic data. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/onboarding-capture.spec.ts --project=chromium`.
 */
import { expect, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");

for (const [size, width, height] of [
  ["normal", 1180, 900],
  ["small", 760, 560],
] as const)
  for (const colorScheme of ["light", "dark"] as const)
    test(`${size} ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      await page.goto("/preview.html?scenario=setup&view=onboarding");
      const go = async (name: string | RegExp) => {
        await page.getByRole("button", { name }).first().focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(700);
      };
      const shot = async (name: string) => {
        await page.locator(".content-scroll").evaluate((el) => el.scrollTo(0, 0));
        await page.screenshot({ path: `${DIR}/onboarding-${name}-${colorScheme}-${size}.png` });
      };
      await expect(page.locator(".setup-stage").first()).toBeVisible();
      await page.waitForTimeout(700);
      await shot("1-discover");
      await go("Choose where to start");
      await shot("2-configure");
      await go("Preview the files");
      await shot("3-plan");
      await go(/^Write \d+ files/);
      await shot("4-verify");
      await go(/^Connect/);
      await shot("5-connect");
    });

test("motion: forward, turned round, and with reduced motion", async ({ browser }) => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const context = await browser.newContext({
      viewport: { width: 1180, height: 780 },
      reducedMotion,
      recordVideo: { dir: `${DIR}/video-${reducedMotion}`, size: { width: 1180, height: 780 } },
    });
    const page = await context.newPage();
    await page.goto("http://localhost:5184/preview.html?scenario=setup&view=onboarding");
    await page.waitForTimeout(900);
    const go = async (name: string | RegExp, wait: number) => {
      await page.getByRole("button", { name }).first().focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(wait);
    };
    await go("Choose where to start", 1200);
    await go("Preview the files", 1500);
    // Turned round before it arrived, twice.
    await go(/^Verify/, 120);
    await go(/^Discover/, 120);
    await go(/^Connect/, 900);
    await go(/^Configure/, 1200);
    await go(/^Write \d+ files/, 1800);
    await context.close();
  }
});
