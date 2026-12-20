import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const nav = JSON.parse(
  readFileSync(new URL("../../.generated/data/docs.json", import.meta.url), "utf8"),
) as { docs: { route: string }[] };

const MAIN_ROUTES = [
  "/",
  "/docs",
  "/docs/getting-started/quickstart-cli",
  "/docs/concepts/architecture",
  "/docs/guides",
  "/docs/api",
  "/integrations",
  "/benchmarks",
  "/security",
  "/workflows",
  "/desktop",
  "/architecture",
  "/compare",
  "/compare/serena",
  "/changelog",
  "/start",
];

for (const route of MAIN_ROUTES) {
  test(`${route} renders with one h1, a title and no console errors or third-party requests`, async ({
    page,
    baseURL,
  }) => {
    const ownOrigin = new URL(baseURL ?? "http://127.0.0.1").origin;
    const errors: string[] = [];
    const external: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.origin !== ownOrigin) external.push(r.url());
    });
    const res = await page.goto(route);
    expect(res?.status()).toBe(200);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page).toHaveTitle(/Comforge/);
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });
}

test("every documentation page is generated", async ({ request }) => {
  for (const d of nav.docs) {
    const res = await request.get(d.route);
    expect(res.status(), d.route).toBe(200);
  }
});

test("an unknown route returns 404", async ({ request }) => {
  expect((await request.get("/no-such-page")).status()).toBe(404);
});

test("sitemap and search index are served", async ({ request }) => {
  expect(await (await request.get("/sitemap.xml")).text()).toContain("<urlset");
  expect(
    ((await (await request.get("/search-index.json")).json()) as unknown[]).length,
  ).toBeGreaterThan(100);
});

test("the Cloudflare headers apply: a strict content policy, no framing, immutable build assets", async ({
  request,
  page,
}) => {
  const res = await request.get("/");
  const csp = res.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  await page.goto("/");
  const script = await page.evaluate(
    () => [...document.scripts].map((s) => s.src).find((s) => s.includes("/_nuxt/")) ?? "",
  );
  expect((await request.get(new URL(script).pathname)).headers()["cache-control"]).toContain(
    "immutable",
  );
});

test("/showcase forwards to /workflows and keeps the section a link names", async ({ page }) => {
  await page.goto("/showcase#policy");
  await expect(page).toHaveURL(/\/workflows#policy$/);
  await expect(page.locator("#policy")).toHaveCount(1);
  await page.goto("/showcase");
  await expect(page).toHaveURL(/\/workflows#playground$/);
});

test.describe("/showcase without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("says where everything went, links each section, and is not indexed", async ({ page }) => {
    await page.goto("/showcase");
    await expect(page.getByTestId("showcase-moved").getByRole("link")).toHaveCount(4);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.locator('meta[http-equiv="refresh"]')).toHaveAttribute(
      "content",
      "3; url=/workflows",
    );
  });
});
