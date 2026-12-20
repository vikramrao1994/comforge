/**
 * Screens of every route, light and dark, at the default window (1180×780) and the smallest the
 * native window allows (760×560), over synthetic data. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/capture.spec.ts --project=chromium`.
 * The same file runs against an older build: it reaches each route through the navigation, not
 * through preview-only parameters.
 */
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");

const SIZES = [
  { name: "normal", width: 1180, height: 780 },
  { name: "small", width: 760, height: 560 },
] as const;

async function open(page: Page, scenario: string, view?: string) {
  await page.goto(`/preview.html?scenario=${scenario}${view ? `&view=${view}` : ""}`);
  await expect(page.locator("h1")).toBeVisible();
  // Settle: no screenshot mid-transition.
  await page.waitForTimeout(700);
}
async function nav(page: Page, name: string) {
  const item = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: new RegExp(`^${name}`) });
  await item.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
}

const ROUTES: { name: string; go: (page: Page) => Promise<void> }[] = [
  { name: "inbox", go: (p) => open(p, "inbox") },
  { name: "setup", go: (p) => open(p, "empty") },
  {
    name: "jobs",
    go: async (p) => {
      await open(p, "inbox");
      await nav(p, "(Jobs|Executions)");
    },
  },
  {
    name: "approval",
    go: async (p) => {
      await open(p, "inbox");
      const b = p.getByRole("button", { name: /Review approval/ }).first();
      await b.focus();
      await p.keyboard.press("Enter");
      await p.waitForTimeout(700);
    },
  },
  {
    name: "job-question",
    go: async (p) => {
      await open(p, "question");
      const b = p.getByRole("button", { name: /^Answer/ }).first();
      await b.focus();
      await p.keyboard.press("Enter");
      await p.waitForTimeout(700);
    },
  },
  { name: "job-blocked", go: (p) => open(p, "inbox", "blocked") },
  {
    name: "repositories",
    go: async (p) => {
      await open(p, "inbox");
      await nav(p, "Repositories");
    },
  },
  { name: "repository", go: (p) => open(p, "inbox", "repository") },
  { name: "settings", go: (p) => open(p, "inbox", "settings") },
  { name: "updates", go: (p) => open(p, "update", "settings") },
  // Added with #192 (not in builds before it): the smoke situations and the component gallery.
  { name: "smoke-inbox", go: (p) => open(p, "smoke") },
  { name: "smoke-uncertain", go: (p) => open(p, "smoke", "uncertain") },
  { name: "gallery", go: (p) => open(p, "inbox", "gallery") },
];

for (const size of SIZES)
  for (const scheme of ["light", "dark"] as const)
    for (const route of ROUTES)
      test(`${route.name} ${scheme} ${size.name}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        await route.go(page);
        // The gallery is a sheet of every component: the whole page, not one window's height.
        await page.screenshot({ path: `${DIR}/${route.name}-${scheme}-${size.name}.png`, fullPage: route.name === "gallery" });
      });
