/**
 * Follow-up after delivery (#198, second revision) over synthetic data, light and dark, normal and
 * smallest window. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/follow-up-capture.spec.ts --project=chromium`.
 */
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");

const SIZES = [
  { name: "normal", width: 1180, height: 780 },
  { name: "small", width: 760, height: 560 },
] as const;
const settle = (page: Page) => page.waitForTimeout(700);

for (const size of SIZES)
  for (const theme of ["light", "dark"] as const)
    test.describe(`${theme} ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });
      const shot = (page: Page, name: string, full = true) => page.screenshot({ path: `${DIR}/${name}-${theme}-${size.name}.png`, fullPage: full });

      test("follow-up: inbox, delivered job, round, approval, permissions", async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto("/preview.html?scenario=follow-up");
        await expect(page.locator("h1")).toBeVisible();
        await settle(page);
        await shot(page, "follow-up-inbox");
        for (const view of ["follow-up", "follow-up-round", "approval"]) {
          await page.goto(`/preview.html?scenario=follow-up&view=${view}`);
          await expect(page.locator("h1")).toBeVisible();
          await settle(page);
          if (view === "approval") {
            await page.getByText("Correct failed CI checks").click();
            await page.getByText("Run revisions that trusted reviews ask for").click();
            await settle(page);
          }
          await shot(page, `${view}-view`);
        }
        await page.goto("/preview.html?scenario=follow-up&view=permissions");
        await page.getByRole("heading", { name: "Follow-up automation" }).scrollIntoViewIfNeeded();
        await settle(page);
        await shot(page, "follow-up-permissions", false);
      });
    });
