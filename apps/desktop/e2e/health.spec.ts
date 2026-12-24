import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * Repository Health, manual continuation and the model picker (issue #216) in real browser engines,
 * over synthetic data and under the packaged content security policy: accessible in both schemes,
 * usable from the keyboard, and whole in the smallest window.
 */
const open = async (page: Page, scenario: string, view: string) => {
  await page.goto(`/preview.html?scenario=${scenario}&view=${view}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(450);
};
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { name: string; args: unknown[] }[] }).__calls);
const enter = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
};

const SCREENS = [
  ["health", "health"],
  ["health-running", "health"],
  ["health-failed", "health"],
  ["health-cancelled", "health"],
  ["health-empty", "health"],
  ["handoff-taken", "blocked"],
  ["approval-model", "approval"],
] as const;
for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violation on any audit screen, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const [scenario, view] of SCREENS) {
      await open(page, scenario, view);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect([scenario, results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)]).toEqual([scenario, []]);
    }
  });

test("from the keyboard: choose, run, read a finding, select it, draft it; nothing is published", async ({ page }) => {
  await open(page, "health-empty", "health");
  await enter(page, "Audit repository");
  await expect(page.getByRole("heading", { name: "Audit repository" })).toBeFocused();
  // Validation and documentation stay: fewer checks, so fewer looks to wait for.
  for (const name of ["Architecture", "Security", "Agent readiness", "Maintainability", "Performance"]) {
    await page.getByRole("checkbox", { name }).focus();
    await page.keyboard.press("Space");
  }
  await expect(page.getByText("214 files")).toBeVisible();
  await enter(page, "Run audit");
  await expect(page.getByRole("heading", { name: "Audit in progress" })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __fake: { state: { audit: { frozen?: boolean } } } }).__fake.state.audit.frozen = false;
  });
  await expect(page.getByRole("tab", { name: /^Findings/ })).toBeVisible({ timeout: 40_000 });
  await enter(page, /A focused test hides the others/);
  await expect(page.getByText("Remove .only.")).toBeVisible();
  await page.getByRole("checkbox", { name: /Select: A focused test/ }).focus();
  await page.keyboard.press("Space");
  await enter(page, "Preview remediation");
  await expect(page.getByRole("heading", { name: "Remediation preview" })).toBeFocused();
  await enter(page, "Continue to review and publish");
  await expect(page.locator("h1")).toHaveText(/specification/i);
  const made = await calls(page);
  expect(made.filter((c) => c.name === "auditStart").length).toBe(1);
  expect(made.some((c) => /repositoryApply|^control:/.test(c.name))).toBe(false);
});

test("the tabs follow the ARIA pattern and the smallest window has no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await open(page, "health", "health");
  await page.getByRole("tab", { name: /^Findings/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Checks" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: /^History/ })).toBeFocused();
  for (const [scenario, view] of SCREENS) {
    await open(page, scenario, view);
    const over = await page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect([scenario, over <= 1]).toEqual([scenario, true]);
  }
});
