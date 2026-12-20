/**
 * The Permissions screen (#198) over synthetic data, light and dark, normal and smallest window.
 * Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/permissions-capture.spec.ts --project=chromium`.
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

      test("permissions: current engine and next engine", async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        for (const scenario of ["permissions", "permissions-next"]) {
          await page.goto(`/preview.html?scenario=${scenario}&view=permissions`);
          await expect(page.getByRole("heading", { name: "Environment" })).toBeVisible();
          await settle(page);
          await shot(page, scenario);
        }
        // Select, import, allow research: the review lists the widening first.
        await page.getByRole("button", { name: /Select all eligible/ }).click();
        await settle(page);
        await shot(page, "permissions-selected");
        await page.getByRole("button", { name: /Import 3 selected/ }).click();
        await page.getByRole("checkbox", { name: "Web search" }).click();
        await settle(page);
        await page.getByRole("heading", { name: "Review and save" }).scrollIntoViewIfNeeded();
        await settle(page);
        await shot(page, "permissions-review", false);
      });
    });
