import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const open = async (page: Page, scenario: string, view?: string) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  await page.goto(`/preview.html?scenario=${scenario}${view ? `&view=${view}` : ""}`);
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
  await expect(page.getByText("From the agent · untrusted text")).toBeVisible();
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

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violation: repository governance, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "inbox", "repository");
    await expect(page.getByRole("heading", { name: "Policies and configuration" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page
      .locator('[aria-labelledby="policy-editor"]')
      .screenshot({ path: `test-results/screens/${test.info().project.name}-policy-editor-${scheme}.png` });
  });

test("a policy edit is reviewed from the keyboard: the engine's verdict and the exact difference come first", async ({ page }) => {
  const violations = await open(page, "inbox", "repository");
  const editor = page.locator('[aria-labelledby="policy-editor"]');
  await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
  await activate(page, editor.getByRole("button", { name: "Use these commands" }));
  await activate(page, editor.getByRole("button", { name: "Preview changes" }));
  await expect(editor.getByText("Effect unknown", { exact: true })).toBeVisible();
  await expect(editor.getByText("validation command test runs something else")).toBeVisible();
  expect(violations).toEqual([]);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect((await calls(page)).filter((c) => c.name === "repositoryApply")).toEqual([]);
  await activate(page, editor.getByRole("button", { name: "Write file" }));
  await expect.poll(async () => (await calls(page)).filter((c) => c.name === "repositoryApply").map((c) => c.args)).toEqual([["plan-2", "pd2"]]);
  // Checked before any screenshot: Playwright's own screenshot styles are not the application's.
  expect(violations).toEqual([]);
});

test("screenshot: a policy edit under review (synthetic data)", async ({ page }) => {
  await open(page, "inbox", "repository");
  const editor = page.locator('[aria-labelledby="policy-editor"]');
  await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
  await activate(page, editor.getByRole("button", { name: "Use these commands" }));
  await activate(page, editor.getByRole("button", { name: "Preview changes" }));
  await expect(editor.getByText("validation command test runs something else")).toBeVisible();
  await editor.screenshot({ path: `test-results/screens/${test.info().project.name}-policy-review.png` });
});

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violation: settings and remote connections, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "inbox", "settings");
    const panel = page.locator('[aria-labelledby="remote-connections"]');
    await expect(panel).toBeVisible();
    await activate(page, panel.locator("summary", { hasText: "Add an event target" }));
    await expect(page.locator("#target-url")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    expect(violations).toEqual([]);
    await panel.screenshot({ path: `test-results/screens/${test.info().project.name}-remote-connections-${scheme}.png` });
  });

test("GitHub sign-in shows the CLI's one-time code, accessibly, and asks for no credential", async ({ page }) => {
  const violations = await open(page, "signin", "setup");
  await activate(page, page.getByRole("button", { name: "Sign in with GitHub" }));
  await expect(page.getByText("AB12-CD34")).toBeVisible();
  expect(await page.locator('input[type="password"]').count()).toBe(0);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect(violations).toEqual([]);
  await page.screenshot({ path: `test-results/screens/${test.info().project.name}-github-sign-in.png` });
});

for (const scheme of ["light", "dark"] as const)
  test(`a blocked job says why and what to do, with the exact code under details: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "inbox", "blocked");
    await expect(page.getByText("A check before launch failed, so no agent was started.")).toBeVisible();
    await expect(page.getByText("Fix what the findings below name, then retry.")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(violations).toEqual([]);
    await page.screenshot({ path: `test-results/screens/${test.info().project.name}-blocked-${scheme}.png` });
  });

for (const scheme of ["light", "dark"] as const)
  test(`updates: an offer is downloaded and installed from the keyboard, with no accessibility violation: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "update", "settings");
    const panel = page.locator('[aria-labelledby="app-updates"]');
    await expect(panel.getByText("Version 0.1.2 is available")).toBeVisible();
    await expect(panel.locator("pre")).toContainText("Synthetic release notes");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    expect(violations).toEqual([]);
    await panel.screenshot({ path: `test-results/screens/${test.info().project.name}-updates-${scheme}.png` });
    await activate(page, panel.getByRole("button", { name: "Download 0.1.2" }));
    await expect(panel.getByText("Downloaded and verified")).toBeVisible();
    await activate(page, panel.getByRole("button", { name: /Install and restart/ }));
    await expect(panel.getByText("Installed · restart to finish")).toBeVisible();
    // The window asked; it named nothing.
    expect((await calls(page)).filter((c) => c.name.startsWith("update") && c.name !== "updateState").map((c) => [c.name, c.args])).toEqual([
      ["updateDownload", []],
      ["updateInstall", []],
    ]);
  });
