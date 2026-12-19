import { expect, test } from "@playwright/test";

test("the main navigation is reachable on every viewport", async ({ page, isMobile }) => {
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Benchmarks" }).click();
  } else {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Benchmarks" })
      .click();
  }
  await expect(page).toHaveURL(/\/benchmarks$/);
});

test("no page scrolls horizontally", async ({ page }) => {
  for (const route of [
    "/",
    "/docs/api/cli",
    "/benchmarks",
    "/compare",
    "/showcase",
    "/security",
    "/workflows",
    "/desktop",
  ]) {
    await page.goto(route);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, route).toBeLessThanOrEqual(0);
  }
});
