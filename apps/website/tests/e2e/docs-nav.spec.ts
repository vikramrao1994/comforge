import { expect, test } from "@playwright/test";

// The documentation's navigation, driven by docs/pages.json: groups, sub-groups, breadcrumbs,
// previous/next only inside a sequence, search by type and synonym, kept anchors.

test("the sidebar follows the page manifest: groups in order, the current page marked", async ({
  page,
}) => {
  await page.goto("/docs/guides/find-decisions");
  const nav = page.getByRole("navigation", { name: "Documentation", exact: true });
  const groups = await nav.locator("h2").allTextContents();
  expect(groups).toEqual([
    "Get started",
    "Guides",
    "Integrations",
    "Concepts",
    "Reference",
    "Resources",
    "Project",
  ]);
  // The sidebar shows the manifest's short label; the page keeps its full title.
  await expect(nav.locator('[aria-current="page"]')).toHaveText("Search your decisions");
  await expect(page.locator("h1")).toHaveText("Search your repository's decisions");
});

test("sub-groups are native disclosures: closed by default, open where the current page is", async ({
  page,
}) => {
  await page.goto("/docs/guides/find-decisions");
  const nav = page.getByRole("navigation", { name: "Documentation", exact: true });
  const recipes = nav.locator("details", { hasText: "Recipes (CI reproductions)" });
  await expect(recipes).not.toHaveAttribute("open", "");
  await recipes.locator("summary").click();
  await expect(recipes.getByRole("link", { name: /Recipe 12/ })).toBeVisible();

  await page.goto("/docs/recipes/12-knowledge-retrieval");
  const open = page
    .getByRole("navigation", { name: "Documentation", exact: true })
    .locator("details[open]");
  await expect(open).toHaveCount(1);
  await expect(open.locator('[aria-current="page"]')).toBeVisible();
});

test("a breadcrumb names the group and the kind of page", async ({ page }) => {
  await page.goto("/docs/recipes/12-knowledge-retrieval");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs).toContainText("Docs");
  await expect(crumbs).toContainText("Resources");
  await expect(crumbs).toContainText("Recipes (CI reproductions)");
  await expect(crumbs).toContainText("Recipe");
});

test("previous and next appear inside a sequence only", async ({ page }) => {
  await page.goto("/docs/getting-started/overview");
  await expect(page.getByRole("navigation", { name: "Previous and next page" })).toBeVisible();
  await page.goto("/docs/guides/find-decisions");
  await expect(page.getByRole("navigation", { name: "Previous and next page" })).toHaveCount(0);
});

test("search finds a guide by a synonym it never uses, and says what kind of page it is", async ({
  page,
}) => {
  await page.goto("/docs");
  await page.getByTestId("search-open").click();
  await page.getByPlaceholder("Search documentation…").fill("semantic search");
  const first = page.getByRole("option").first();
  await expect(first).toContainText("Add hybrid retrieval");
  await expect(first).toContainText("Guide");
});

test("an old heading anchor still lands on its content", async ({ page }) => {
  await page.goto("/docs/guides/find-decisions#search-and-cite");
  await expect(page.locator("#search-and-cite")).toBeAttached();
  // A link written for GitHub (#2-run-it) reaches the site's id for the same heading.
  await page.goto("/docs/recipes");
  const link = page.locator('a[href^="/docs/guides/secure-agent-changes#"]').first();
  const href = (await link.getAttribute("href")) as string;
  await page.goto(href);
  await expect(page.locator(`[id="${href.split("#")[1]}"]`)).toBeAttached();
});

test("the documentation tree is in the server HTML (readable without JavaScript)", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/docs/guides/find-decisions");
  const nav = page.getByRole("navigation", { name: "Documentation", exact: true });
  await expect(nav.getByRole("link", { name: "Hybrid retrieval" })).toBeVisible();
  await nav.locator("summary", { hasText: "Recorded demos" }).click();
  await expect(nav.getByRole("link", { name: "All demos" })).toBeVisible();
  await context.close();
});
