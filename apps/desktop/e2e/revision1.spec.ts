import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * Issue #223, revision R1, over synthetic data: every kind of screen recommends at most one action, and
 * what is looked at one at a time is accessible, whole in the smallest window and used by keyboard.
 */
const open = async (page: Page, query: string) => {
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(450);
};
const enter = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
};
/** The solid buttons a person can see in the screen itself, by what they are drawn with. */
const solid = (page: Page) =>
  page.evaluate(() => {
    const paint = (el: Element) => getComputedStyle(el).backgroundColor;
    const probe = document.createElement("span");
    probe.style.background = "var(--ui-primary)";
    document.body.append(probe);
    const primary = [paint(probe), paint(document.querySelector(".top-actions button:last-child") as Element)];
    probe.remove();
    return [...document.querySelectorAll<HTMLButtonElement>("#main button")]
      .filter((b) => b.checkVisibility({ visibilityProperty: true }) && b.getBoundingClientRect().width > 0)
      .filter((b) => primary.includes(paint(b)) && b.textContent?.trim() && !b.closest("[role=radiogroup], .chips"))
      .map((b) => b.textContent?.trim());
  });

const ROUTES = [
  "scenario=inbox",
  "scenario=large",
  "scenario=workspace-first",
  "scenario=workspace-new",
  "scenario=workspace-local&view=inbox",
  "scenario=question",
  "scenario=smoke",
  "scenario=inbox&view=workflows",
  "scenario=large&view=jobs",
  "scenario=inbox&view=running",
  "scenario=inbox&view=blocked",
  "scenario=question&view=running",
  "scenario=smoke&view=uncertain",
  "scenario=follow-up&view=follow-up",
  "scenario=handoff-taken&view=blocked",
  "scenario=approval-model&view=approval",
  "scenario=workspace-local&view=repositories",
  "scenario=workspace&view=repository",
  "scenario=workspace&view=rules",
  "scenario=workspace&view=architecture",
  "scenario=settings-current&view=repo-readiness",
  "scenario=settings-mcp&view=repo-environment",
  "scenario=settings-mcp&view=repo-capabilities",
  "scenario=workspace&view=repo-automation",
  "scenario=workspace&view=health",
  "scenario=health-empty&view=health",
  "scenario=health-running&view=health",
  "scenario=health-failed&view=health",
  "scenario=workspace&view=knowledge",
  "scenario=workspace&view=new",
  "scenario=artifacts&view=files",
  "scenario=inbox&view=settings",
  "scenario=inbox&view=notifications",
  "scenario=update&view=updates",
  "scenario=inbox&view=advanced",
  "scenario=inbox&view=dispatcher",
] as const;
for (const query of ROUTES)
  test(`recommends at most one action: ${query}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, query);
    expect((await solid(page)).length, String(await solid(page))).toBeLessThanOrEqual(1);
  });

for (const query of ["scenario=large", "scenario=workspace&view=health"])
  test(`one at a time: accessible in both schemes, whole in the smallest window, by keyboard: ${query}`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await open(page, query);
      await enter(page, "One at a time");
      await expect(page.locator(".focus-frame")).toBeFocused();
      const place = page.locator(".focus-place");
      await expect(place).toHaveText(/^1 of \d+$/);
      await page.keyboard.press("ArrowRight");
      await expect(place).toHaveText(/^2 of \d+$/);
      expect((await solid(page)).length).toBeLessThanOrEqual(1);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect([colorScheme, results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)]).toEqual([colorScheme, []]);
      const over = await page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(over).toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect(page.locator(".focus-frame")).toHaveCount(0);
      await expect(page.locator("[data-open]:focus, .finding-open:focus")).toHaveCount(1);
      // What was chosen is kept across the reload; the next scheme starts anew.
      await page.evaluate(() => sessionStorage.clear());
    }
  });

test("governance's folded parts open by keyboard and are accessible when open", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "scenario=workspace&view=rules");
  const folds = page.locator("details.fold");
  for (let i = 0; i < (await folds.count()); i++) {
    await folds.nth(i).locator("> summary").focus();
    await page.keyboard.press("Enter");
    await expect(folds.nth(i)).toHaveAttribute("open", "");
  }
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("a reload while one finding is looked at comes back to it", async ({ page }) => {
  await open(page, "scenario=workspace&view=health");
  await enter(page, "One at a time");
  await page.keyboard.press("ArrowRight");
  const title = await page.locator("#finding-inspector-title").textContent();
  const kept = await page.evaluate(() => sessionStorage.getItem("comforge.studio.audits.v1"));
  expect(kept).toContain('"focus":true');
  await page.reload();
  await expect(page.locator("#finding-inspector-title")).toHaveText(title ?? "");
});
