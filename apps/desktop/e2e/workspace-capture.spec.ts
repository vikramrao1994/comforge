/**
 * Screens of the workspace (#196) over synthetic data, light and dark, normal and smallest window:
 * the component gallery's workspace section, the activity sheet, the command palette, a new
 * specification (write, review, published), and knowledge. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/workspace-capture.spec.ts --project=chromium`.
 */
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");

const SIZES = [
  { name: "normal", width: 1180, height: 780 },
  { name: "small", width: 760, height: 560 },
] as const;
const settle = (page: Page) => page.waitForTimeout(700);

async function open(page: Page, query: string, theme: "light" | "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1").first()).toBeVisible();
  await settle(page);
}
async function nav(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
  await settle(page);
}

for (const size of SIZES)
  for (const theme of ["light", "dark"] as const) {
    const shot = (page: Page, name: string) => page.screenshot({ path: `${DIR}/${name}-${theme}-${size.name}.png` });
    test.describe(`${theme} ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });

      test("gallery: toasts, activity, palette, markdown", async ({ page }) => {
        await open(page, "view=gallery", theme);
        await page.getByRole("heading", { name: /Workspace/ }).scrollIntoViewIfNeeded();
        await shot(page, "gallery-workspace");
        await page.getByRole("button", { name: /Open activity/ }).click();
        await settle(page);
        await shot(page, "activity-sheet");
      });

      test("command palette over the inbox", async ({ page }) => {
        await open(page, "scenario=inbox", theme);
        await page.keyboard.press("ControlOrMeta+k");
        await settle(page);
        await shot(page, "command-palette");
        await page.keyboard.type("widgets 18");
        await settle(page);
        await shot(page, "command-palette-query");
      });

      test("new specification: write, review, published", async ({ page }) => {
        await open(page, "scenario=inbox", theme);
        await page.getByRole("button", { name: "New spec", exact: true }).click();
        await settle(page);
        await page.locator("#spec-ticket").fill("WIDGET-57");
        await page.locator("#spec-title").fill("Retry the importer once on rate limits");
        await page
          .locator("#spec-body")
          .fill(
            "## Objective\n\nRetry the importer **once** on a `429`, then stop and report.\n\n## Acceptance\n\n- [ ] A test reproduces the rate limit\n- [ ] No second retry\n",
          );
        await page.getByRole("button", { name: /Add files/ }).click();
        await settle(page);
        await shot(page, "spec-write");
        await page.getByRole("button", { name: "Review publication" }).click();
        await settle(page);
        await shot(page, "spec-review");
        await page.getByRole("button", { name: /Publish/ }).click();
        await settle(page);
        await shot(page, "spec-published");
        await page.getByRole("button", { name: "Review attachments" }).click();
        await settle(page);
        await shot(page, "spec-attach-review");
      });

      test("knowledge: results and a section", async ({ page }) => {
        await open(page, "scenario=inbox", theme);
        await nav(page, "Knowledge");
        await page.getByLabel("Search words").fill("native confirmation");
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await settle(page);
        await shot(page, "knowledge-results");
        await page.locator(".result-open").first().click();
        await settle(page);
        await shot(page, "knowledge-reader");
      });
    });
  }
