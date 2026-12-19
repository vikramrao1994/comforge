import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ROUTES = [
  "/",
  "/docs",
  "/docs/getting-started/quickstart-cli",
  // Interface tabs, filenames, copy buttons and a collapsed reproduction script.
  "/docs/guides/secure-agent-changes",
  "/docs/recipes/12-knowledge-retrieval",
  // Mermaid diagrams: images, their descriptions, the scrolling frame and the source disclosure.
  "/docs/concepts/architecture",
  "/docs/concepts/artifact-exchange",
  "/integrations",
  "/benchmarks",
  "/security",
  "/showcase",
  "/workflows",
  "/desktop",
  "/architecture",
  "/compare",
  "/compare/github-mcp-server",
  "/changelog",
  "/start",
];

for (const scheme of ["light", "dark"] as const) {
  for (const route of ROUTES) {
    test(`${route} has no WCAG 2.2 A/AA violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const summary = results.violations.map(
        (v) =>
          `${v.id} (${v.impact}): ${v.nodes.length} × ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
      );
      expect(summary).toEqual([]);
    });
  }
}
