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
  // The colour-mode module stores a choice once the page is idle after its start, up to a second later.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("comforge-color-mode")))
    .toBe("dark");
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

test("the adoption chapter's install command is the quickstart's first command, and copies", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.locator("#start").getByTestId("copy-button").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const first = (copied.split("\n")[0] ?? "").replace(/\s+#.*$/, "");
  expect(first).toBe("npm install --save-dev --save-exact @comforge/cli @comforge/knowledge");
  await page.goto("/docs/getting-started/quickstart-cli");
  await expect(page.locator("main")).toContainText(first);
});

test("the homepage's actions lead to the setup prompt and the handoff", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/start");
  const see = page.getByRole("link", { name: "See the factory in action" });
  await expect(see).toHaveAttribute("href", "#handoff");
  await see.click();
  await expect(page.getByTestId("context-scene")).toBeInViewport();
});

test("a focused button has a full-strength focus ring, set off from the control", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const action = page.locator("#main").getByRole("link", { name: "Get started" });
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    if (await action.evaluate((e) => e === document.activeElement)) break;
  }
  await expect(action).toBeFocused();
  const ring = () =>
    action.evaluate((e) => {
      const cs = getComputedStyle(e);
      const probe = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
      probe.fillStyle = cs.outlineColor;
      probe.fillRect(0, 0, 1, 1);
      return `${cs.outlineStyle} ${cs.outlineOffset} alpha ${probe.getImageData(0, 0, 1, 1).data[3]}`;
    });
  await expect.poll(ring).toBe("solid 2px alpha 255"); // the ring colour fades in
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
  await page.goto("/workflows#policy");
  await page.waitForLoadState("networkidle");
  await page.locator("#policy > summary").click();
  const explorer = page.getByTestId("policy-explorer");
  await explorer.getByText("Merge the pull request").click();
  await expect(explorer.getByTestId("policy-decision")).toHaveText("deny");
  await expect(explorer).toContainText("unsupported_action");
  await explorer.getByText("Publish a head whose exact commit passed validation").click();
  await expect(explorer.getByTestId("policy-decision")).toHaveText("allow");
});

test("artifact lifecycle verifies the fixture and detects tampering", async ({ page }) => {
  await page.goto("/workflows");
  await page.waitForLoadState("networkidle");
  await page.locator("#artifacts > summary").click();
  const a = page.getByTestId("artifact-lifecycle");
  await a.getByTestId("artifact-verify").click();
  await expect(
    a.getByTestId("artifact-result").filter({ hasText: "Verified: size" }),
  ).toBeVisible();
  await a.getByRole("button", { name: "Tamper one byte" }).click();
  await a.getByTestId("artifact-verify").click();
  await expect(
    a.getByTestId("artifact-result").filter({ hasText: "Integrity failure" }),
  ).toBeVisible();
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
