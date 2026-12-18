import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const open = async (page: Page, scenario: string) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  await page.goto(`/preview.html?scenario=${scenario}`);
  await expect(page.locator("h1")).toBeVisible();
  return violations;
};
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { name: string; args: unknown[] }[] }).__calls);
// Controls are activated from the keyboard (focus, then Enter): it is the flow these tests are
// about, and headless WebKit on some macOS hosts delivers synthetic mouse events at an offset.
const activate = async (page: Page, control: Locator) => {
  await control.focus();
  await page.keyboard.press("Enter");
};
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/${test.info().project.name}-${name}.png` });

test("renders styled under the packaged content security policy", async ({ page }) => {
  const violations = await open(page, "inbox");
  await expect(page.locator("h1")).toHaveText("Inbox");
  // Styled, not a bare document: the shell is a two-column grid and the action is a filled button.
  expect(await page.locator(".frame").evaluate((el) => getComputedStyle(el).display)).toBe("grid");
  const action = page.getByRole("button", { name: "Review approval" });
  expect(await action.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await page.locator("svg").count()).toBeGreaterThan(3);
  expect(violations).toEqual([]);
  await shot(page, "inbox");
});

for (const scheme of ["light", "dark"] as const)
  for (const scenario of ["inbox", "empty", "question"])
    test(`no accessibility violation: ${scenario}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, scenario);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      await shot(page, `${scenario}-${scheme}`);
    });

test("the whole approval flow works from the keyboard", async ({ page, browserName }) => {
  await open(page, "inbox");
  // WebKit moves focus to buttons with Tab only when full keyboard access is on; Alt+Tab does.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(page.locator("a.skip")).toBeFocused();
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press(tab);
    if (await page.getByRole("button", { name: "Review approval" }).evaluate((el) => el === document.activeElement)) break;
  }
  await expect(page.getByRole("button", { name: "Review approval" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("Review authorization");
  await expect(page.locator("h1")).toBeFocused();
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press(tab);
    if (await page.getByRole("button", { name: /Approve 1 launch/ }).evaluate((el) => el === document.activeElement)) break;
  }
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).not.toHaveText("Review authorization");
  const sent = (await calls(page)).filter((c) => c.name === "control:authorizeLocal");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.args[0]).toMatchObject({ expectDigest: "a".repeat(64), launches: 1, delivery: "draft" });
});

test("a question is answered from the keyboard, and the agent's text is marked untrusted", async ({ page }) => {
  await open(page, "question");
  await activate(page, page.getByRole("button", { name: "Answer" }));
  await expect(page.getByText("untrusted text")).toBeVisible();
  await expect(page.getByRole("button", { name: /Send answer/ })).toBeDisabled();
  await page.getByLabel("Your answer").fill("Version 2");
  await expect(page.getByRole("button", { name: /Send answer/ })).toBeEnabled();
  await activate(page, page.getByRole("button", { name: /Send answer/ }));
  await expect.poll(async () => (await calls(page)).filter((c) => c.name === "control:answer").length).toBe(1);
  await shot(page, "job-question");
});

test("navigation, setup and a narrow window", async ({ page }) => {
  await open(page, "empty");
  await expect(page.locator("h1")).toHaveText("Set up your dispatcher");
  await expect(page.getByRole("button", { name: /Start listening/ })).toBeDisabled();
  await shot(page, "setup");
  await open(page, "inbox");
  for (const name of ["Jobs", "Repositories", "Settings"]) {
    await activate(page, page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }));
    await expect(page.locator("h1")).toBeFocused();
    await shot(page, name.toLowerCase());
  }
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
