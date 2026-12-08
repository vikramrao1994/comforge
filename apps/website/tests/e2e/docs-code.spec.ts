import { expect, test } from "@playwright/test";

// Interface tabs, filenames, copy and long reproduction scripts on documentation pages.
const GUIDE = "/docs/guides/secure-agent-changes";

test("interface tabs: labelled by interface and file, arrow keys switch, the choice is remembered", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(GUIDE);
  await page.waitForLoadState("networkidle");
  const tabs = page.getByRole("tab", { name: /TypeScript · src\/check\.ts/ });
  await expect(tabs).toBeVisible();
  const cli = page.getByRole("tab", { name: /CLI · terminal/ });
  await expect(tabs).toHaveAttribute("aria-selected", "true");

  // Keyboard: focus the selected tab, ArrowRight selects the CLI tab.
  await tabs.focus();
  await page.keyboard.press("ArrowRight");
  await expect(cli).toHaveAttribute("aria-selected", "true");
  // The CLI panel of this group is now the visible one (the command also appears elsewhere).
  await expect(
    page
      .getByRole("tabpanel")
      .filter({
        hasText: "npx comforge security check --base origin/main --require-trusted-policy",
      })
      .first(),
  ).toBeVisible();

  // The install group on the same page follows the remembered choice.
  await expect(page.getByRole("tab", { name: /^CLI · npm$/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("tab", { name: /CLI · terminal/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("a TypeScript snippet is highlighted as TypeScript, copies verbatim and scrolls instead of wrapping", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(GUIDE);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => localStorage.removeItem("code-group-interface"));
  await page.reload();
  await page.waitForLoadState("networkidle");
  const panel = page.getByRole("tabpanel").filter({ hasText: "runSecurity({" });
  const pre = panel.locator("pre").first();
  await expect(pre).toBeVisible();
  await expect(pre).toHaveClass(/language-ts/);
  expect(await pre.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("pre");
  await pre.hover();
  await panel.getByRole("button").first().click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('from "@comforge/validation"');
  expect(copied).toContain("requireTrustedPolicy: true");
});

test("a standalone snippet shows its filename", async ({ page }) => {
  await page.goto(GUIDE);
  await expect(page.getByText("expected-output.txt", { exact: true })).toBeVisible();
});

test("a long reproduction script is collapsed, expandable, and complete in the page", async ({
  page,
}) => {
  await page.goto("/docs/recipes/12-knowledge-retrieval");
  await page.waitForLoadState("networkidle");
  const expand = page.getByRole("button", { name: /Expand the script/ }).first();
  await expect(expand).toBeVisible();
  // The whole text is in the page (copy and in-page search see it) before expanding.
  await expect(page.locator("pre", { hasText: "EmbeddingProviderError" }).first()).toBeAttached();
  await expand.click();
  await expect(page.getByRole("button", { name: /Collapse the script/ }).first()).toBeVisible();
});

test("the TypeScript section leads recipe 12, before the shell reproduction", async ({ page }) => {
  await page.goto("/docs/recipes/12-knowledge-retrieval");
  const headings = await page.locator(".prose-content h2").allTextContents();
  expect(headings.findIndex((h) => h.includes("In TypeScript"))).toBeLessThan(
    headings.findIndex((h) => h.includes("Commit some engineering documents")),
  );
});

test("package-manager tabs remember their own choice and never switch an interface group", async ({
  page,
}) => {
  await page.goto("/integrations/typescript");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: /^bun · terminal$/ }).click();
  await expect(page.getByText("bun add --exact @comforge/knowledge")).toBeVisible();
  await page.goto(GUIDE);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("tab", { name: /TypeScript · src\/check\.ts/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.goto("/integrations/typescript");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("tab", { name: /^bun · terminal$/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
