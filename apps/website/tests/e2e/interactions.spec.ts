import { expect, test } from "@playwright/test";

test("search finds a document and navigates to it with the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder("Search documentation…");
  await expect(input).toBeVisible();
  await input.fill("owner grants");
  const first = page.getByRole("option").first();
  await expect(first).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\//);
});

test("search reports no results honestly", async ({ page }) => {
  await page.goto("/docs");
  await page.getByTestId("search-open").click();
  await page.getByPlaceholder("Search documentation…").fill("zzqqxxnotaword");
  await expect(page.getByText("No results for")).toBeVisible();
});

test("theme toggle switches and persists", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/dark/);
  await page.getByTestId("theme-toggle").click();
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
});

test("the skip link is the first focus stop and moves focus to main", async ({ page }) => {
  await page.goto("/benchmarks");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("code copy copies the selected install path", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("tab", { name: "Governed changes" }).click();
  await page.getByTestId("copy-button").click();
  await expect(page.getByTestId("copy-button")).toContainText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "comforge init --governed",
  );
});

test("benchmark explorer switches metric and view, with a table alternative", async ({ page }) => {
  await page.goto("/benchmarks");
  const table = page.getByTestId("benchmark-table");
  await expect(table.locator("caption")).toContainText("Input-equivalent tokens by configuration");
  await page.getByText("Blind quality", { exact: true }).click();
  await page.getByText("Per task", { exact: true }).click();
  await expect(table.locator("caption")).toContainText("Blind quality by task and configuration");
  await expect(table.locator("tbody tr")).toHaveCount(6);
});

test("policy explorer shows the decision the published core returned", async ({ page }) => {
  await page.goto("/showcase");
  const explorer = page.getByTestId("policy-explorer");
  await explorer.getByText("Merge the pull request").click();
  await expect(explorer.getByTestId("policy-decision")).toHaveText("deny");
  await expect(explorer).toContainText("unsupported_action");
  await explorer.getByText("Publish a head whose exact commit passed validation").click();
  await expect(explorer.getByTestId("policy-decision")).toHaveText("allow");
});

test("artifact lifecycle verifies the fixture and detects tampering", async ({ page }) => {
  await page.goto("/showcase");
  const a = page.getByTestId("artifact-lifecycle");
  await a.getByTestId("artifact-verify").click();
  await expect(a.getByTestId("artifact-result")).toContainText("Verified");
  await a.getByRole("button", { name: "Tamper one byte" }).click();
  await a.getByTestId("artifact-verify").click();
  await expect(a.getByTestId("artifact-result")).toContainText("Integrity failure");
});

test("workflow simulator is keyboard operable", async ({ page }) => {
  await page.goto("/showcase");
  const tab = page.getByRole("tab", { name: /01/ });
  await tab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /02/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("workflow-simulator")).toContainText("artifacts pull");
});

test("comparison cells link to primary sources", async ({ page }) => {
  await page.goto("/compare");
  const links = page.getByTestId("comparison-matrix").locator("tbody a[href^='https://']");
  expect(await links.count()).toBe(6 * 8);
});

test("docs pages have edit links, source context and working in-page navigation", async ({
  page,
}) => {
  await page.goto("/docs/getting-started/quickstart-cli");
  await expect(page.getByRole("link", { name: "Edit this page on GitHub" })).toHaveAttribute(
    "href",
    /\/edit\/main\/docs\/getting-started\/quickstart-cli\.md$/,
  );
  await expect(page.getByText("Published releases:")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Documentation" })
    .getByRole("link", { name: "Quickstart" })
    .first()
    .isVisible();
});
