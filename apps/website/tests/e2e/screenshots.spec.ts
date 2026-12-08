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
