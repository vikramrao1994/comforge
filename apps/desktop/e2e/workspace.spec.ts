import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * A repository's workspace (issue #223) in real browser engines, over synthetic data and under the
 * packaged content security policy: accessible in both schemes, whole in the smallest window, and from
 * the first start to a finding, a rule and a domain with the keyboard alone.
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
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { name: string }[] }).__calls.map((c) => c.name));

const SCREENS = [
  "scenario=workspace-first",
  "scenario=workspace-new",
  "scenario=workspace&view=repository",
  "scenario=workspace&view=rules",
  "scenario=workspace&view=architecture",
  "scenario=workspace-local&view=repositories",
  "scenario=workspace-local&view=knowledge",
  "scenario=workspace-local&view=new",
] as const;
for (const query of SCREENS)
  test(`accessible in both schemes and whole in the smallest window: ${query}`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await open(page, query);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect([colorScheme, results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)]).toEqual([colorScheme, []]);
    }
    const over = await page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
  });

test("from the first start: a folder, a quick audit, a finding, a draft, by keyboard, with nothing sent or started", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, "scenario=workspace-first");
  await enter(page, "Choose a folder");
  await expect(page.locator("h1")).toHaveText("example/api");
  await enter(page, "Run quick audit");
  await expect(page.getByRole("heading", { name: "Audit in progress" })).toBeVisible();
  await expect(page.locator(".finding-inspector")).toBeVisible({ timeout: 45_000 });
  await page.locator(".finding-open[aria-current]").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".finding-open[aria-current]")).toBeFocused();
  await enter(page, "Draft specification");
  await expect(page.getByRole("heading", { name: "Specification draft" })).toBeFocused();
  const made = await calls(page);
  expect(made.filter((c) => c === "auditStart")).toHaveLength(1);
  expect(made.filter((c) => /^control:|runtimeStart|repositoryApply|configSave|github/i.test(c))).toEqual([]);
});

test("rules and domains by arrows: one tab stop each, the choice said beside it", async ({ page }) => {
  await open(page, "scenario=workspace&view=rules");
  await expect(page.locator(".finding-open[tabindex='0']")).toHaveCount(1);
  await page.locator(".finding-open[aria-current]").focus();
  await page.keyboard.press("End");
  await expect(page.locator("#rule-title")).toHaveText("Who may write to GitHub");
  await open(page, "scenario=workspace&view=architecture");
  await expect(page.locator(".graph-node[tabindex='0']")).toHaveCount(1);
  await page.locator(".graph-node[tabindex='0']").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#domain-title")).toHaveText("service");
  await expect(page.locator("#domain-service")).toBeFocused();
});
