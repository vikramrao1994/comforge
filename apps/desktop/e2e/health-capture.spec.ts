/**
 * The screens of issue #216 over synthetic data, light and dark, a normal and the smallest window,
 * and one short recording. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/health-capture.spec.ts --project=chromium`.
 */
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");
const open = async (page: Page, scenario: string, view: string) => {
  await page.goto(`/preview.html?scenario=${scenario}&view=${view}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(500);
};
const press = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().click();
  await page.waitForTimeout(500);
};

for (const [size, width, height] of [
  ["normal", 1180, 780],
  ["small", 760, 560],
] as const)
  for (const theme of ["light", "dark"] as const)
    test(`${theme} ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const shot = (name: string) => page.screenshot({ path: `${DIR}/${name}-${theme}-${size}.png` });
      await open(page, "health", "health");
      await shot("01-overview");
      await press(page, /README names an option/);
      await page.getByRole("button", { name: /README names an option/ }).scrollIntoViewIfNeeded();
      await shot("02-evidence");
      await page.getByRole("checkbox", { name: /Select: A focused/ }).click();
      await page.getByRole("checkbox", { name: /Select: Broken link/ }).click();
      await press(page, "Preview remediation");
      await page.locator("#remediation-title").scrollIntoViewIfNeeded();
      await shot("03-remediation");
      await open(page, "health", "health");
      await page.getByRole("tab", { name: "Checks" }).click();
      await page.waitForTimeout(300);
      await page.getByRole("tab", { name: "Checks" }).scrollIntoViewIfNeeded();
      await shot("04-checks");
      await page.getByRole("tab", { name: /^History/ }).click();
      await press(page, /^Compare/);
      await page.locator("#comparison").scrollIntoViewIfNeeded();
      await shot("05-comparison");
      await open(page, "health-empty", "health");
      await shot("06-empty");
      await press(page, "Audit repository");
      await page.getByRole("radio", { name: "Deep" }).click();
      await page.waitForTimeout(400);
      await shot("07-scope");
      for (const [n, s] of [
        ["08", "running"],
        ["09", "failed"],
        ["10", "cancelled"],
        ["11", "old-engine"],
      ] as const) {
        await open(page, `health-${s}`, "health");
        await shot(`${n}-${s}`);
      }
      await open(page, "handoff-offered", "blocked");
      await press(page, "Continue manually…");
      await page.locator("#handoff-title").scrollIntoViewIfNeeded();
      await shot("12-handoff-offered");
      await open(page, "handoff-taken", "blocked");
      await press(page, "Return to the dispatcher…");
      await page.locator("#handoff-title").scrollIntoViewIfNeeded();
      await shot("13-handoff-taken");
      await open(page, "approval-model", "approval");
      await page.locator("#agent-model").scrollIntoViewIfNeeded();
      await shot("14-model");
    });

test("walkthrough", async ({ browser, baseURL }) => {
  const size = { width: 1180, height: 780 };
  const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: `${DIR}/video`, size } });
  const page = await context.newPage();
  await open(page, "health-empty", "repository");
  await press(page, "Audit repository");
  for (const name of ["Architecture", "Security", "Agent readiness"]) await page.getByRole("checkbox", { name }).click();
  await page.waitForTimeout(600);
  await press(page, "Run audit");
  await expect(page.getByRole("tab", { name: /^Findings/ })).toBeVisible({ timeout: 45_000 });
  await press(page, /A focused test hides the others/);
  await page.waitForTimeout(900);
  await page.getByRole("checkbox", { name: /Select: A focused/ }).click();
  await press(page, "Preview remediation");
  await page.waitForTimeout(900);
  await press(page, "Continue to review and publish");
  await page.waitForTimeout(1200);
  await page.close();
  await page.video()?.saveAs(`${DIR}/walkthrough.webm`);
  await context.close();
});
