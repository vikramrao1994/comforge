import { mkdirSync } from "node:fs";
import { test } from "@playwright/test";

// Evidence capture, not a test of behaviour: runs only with SCREENSHOTS=<dir>.
const DIR = process.env.SCREENSHOTS;
const ROUTES = [
  "/",
  "/docs",
  "/docs/getting-started/quickstart-cli",
  "/docs/guides/find-decisions",
  "/docs/guides/secure-agent-changes",
  "/docs/recipes/12-knowledge-retrieval",
  "/integrations",
  "/integrations/claude-code",
  "/benchmarks",
  "/security",
  "/showcase",
  "/workflows",
  "/desktop",
  "/architecture",
  "/compare",
  "/compare/serena",
  "/changelog",
];
const SIZES = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
};

test.skip(!DIR, "set SCREENSHOTS=<dir> to capture");
for (const scheme of ["light", "dark"] as const)
  for (const [size, viewport] of Object.entries(SIZES))
    test(`screenshots ${scheme} ${size}`, async ({ page }) => {
      mkdirSync(DIR as string, { recursive: true });
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      for (const route of ROUTES) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        const name = route === "/" ? "home" : route.slice(1).replaceAll("/", "_");
        await page.screenshot({
          path: `${DIR}/${name}.${size}.${scheme}.png`,
          fullPage: size === "desktop",
        });
      }
    });

// The homepage at the widths the visual-language review compares (#123), full page, with the
// position of each section heading: page length and where validation first appears, before and
// after a composition change.
const HOME_WIDTHS = [1440, 1024, 768, 390, 320];
for (const scheme of ["light", "dark"] as const)
  test(`homepage composition ${scheme}`, async ({ page }) => {
    mkdirSync(DIR as string, { recursive: true });
    const metrics: Record<string, unknown> = {};
    for (const width of HOME_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      metrics[width] = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        headings: [...document.querySelectorAll("main h2, h2")].map((h) => ({
          text: h.textContent?.trim().slice(0, 60),
          id: h.id || h.closest("section")?.id || "",
          y: Math.round(h.getBoundingClientRect().top + window.scrollY),
        })),
      }));
      await page.screenshot({ path: `${DIR}/home-${width}.${scheme}.png`, fullPage: true });
    }
    const { writeFileSync } = await import("node:fs");
    writeFileSync(`${DIR}/home-metrics.${scheme}.json`, `${JSON.stringify(metrics, null, 2)}\n`);
  });
