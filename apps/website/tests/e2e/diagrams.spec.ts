import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { findDiagrams } from "../../lib/diagrams";
import { docRoute } from "../../lib/routes";

// Mermaid diagrams in the docs: static images from docs/assets/mermaid (lib/diagrams.ts), one per
// theme, visible without JavaScript, the source behind a native disclosure.
// Every page with a Mermaid fence, and its diagrams' accessible titles in order: read from docs/
// with the site's own parser, so a diagram added to the docs is tested without editing this list.
const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../docs");
const PAGES: Record<string, string[]> = {};
for (const f of (readdirSync(DOCS, { recursive: true }) as string[])
  .filter((x) => x.endsWith(".md"))
  .sort())
  for (const d of findDiagrams(readFileSync(path.join(DOCS, f), "utf8"), `docs/${f}`)) {
    const route = docRoute(d.source);
    PAGES[route] = [...(PAGES[route] ?? []), d.title];
  }
const EXCHANGE = "/docs/concepts/artifact-exchange";

/** The diagram images a reader sees: loaded, with a width, and not hidden. */
async function visibleDiagrams(page: Page) {
  return page.locator("figure.docs-diagram img").evaluateAll((imgs) =>
    (imgs as HTMLImageElement[])
      .filter((i) => i.checkVisibility())
      .map((i) => ({
        alt: i.alt,
        src: i.getAttribute("src") ?? "",
        loaded: i.complete && i.naturalWidth > 0,
      })),
  );
}

async function loadAll(page: Page) {
  // Lazy images load when they come near the viewport.
  for (const img of await page.locator("figure.docs-diagram img:visible").all())
    await img.scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle");
}

for (const scheme of ["light", "dark"] as const) {
  test(`every diagram renders as its ${scheme} image, never as code`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const [route, titles] of Object.entries(PAGES)) {
      await page.goto(route);
      await loadAll(page);
      const shown = await visibleDiagrams(page);
      expect(
        shown.map((s) => s.alt),
        route,
      ).toEqual(titles);
      for (const s of shown) {
        expect(s.src, route).toMatch(
          new RegExp(`^/docs-assets/mermaid/[0-9a-f]{16}-${scheme}\\.svg$`),
        );
        expect(s.loaded, `${route}: ${s.src}`).toBe(true);
      }
      await expect(page.locator("pre.language-mermaid")).toHaveCount(0);
      // The description is announced with the image.
      const first = page.locator("figure.docs-diagram img:visible").first();
      const described = await first.evaluate(
        (img) =>
          document.getElementById(img.getAttribute("aria-describedby") ?? "")?.textContent ?? "",
      );
      expect(described.length, route).toBeGreaterThan(40);
    }
  });
}

test("the theme toggle switches diagrams with the page", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(EXCHANGE);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("docs-diagram-light")).toBeVisible();
  await expect(page.getByTestId("docs-diagram-dark")).toBeHidden();
  await page.getByTestId("theme-toggle").click();
  await expect(page.getByTestId("docs-diagram-dark")).toBeVisible();
  await expect(page.getByTestId("docs-diagram-light")).toBeHidden();
  await loadAll(page);
  expect((await visibleDiagrams(page))[0]?.loaded).toBe(true);
});

test("diagrams are visible without JavaScript, and their source opens natively", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  for (const [route, titles] of Object.entries(PAGES)) {
    await page.goto(route);
    await loadAll(page);
    const shown = await visibleDiagrams(page);
    expect(
      shown.map((s) => s.alt),
      route,
    ).toEqual(titles);
    expect(
      shown.every((s) => s.loaded),
      route,
    ).toBe(true);
  }
  await page.goto(EXCHANGE);
  const figure = page.locator("figure.docs-diagram").first();
  await figure.locator("summary", { hasText: "Diagram source" }).click();
  await expect(figure.locator("details pre")).toContainText("flowchart LR");
  await context.close();
});

test("keyboard: the diagram frame and its source disclosure are reachable", async ({ page }) => {
  await page.goto(EXCHANGE);
  await page.waitForLoadState("networkidle");
  const figure = page.locator("figure.docs-diagram").first();
  const frame = figure.getByRole("region", { name: /^Diagram: How artifacts move/ });
  await frame.focus();
  await expect(frame).toBeFocused();
  // A wide diagram scrolls inside its frame with the arrow keys.
  const before = await frame.evaluate((el) => el.scrollLeft);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => frame.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
  const summary = figure.locator("summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(figure.locator("details")).toHaveAttribute("open", "");
  await expect(figure.locator("details pre")).toBeVisible();
  // The frame says it scrolls (overlay scrollbars hide it); a diagram that fits says nothing.
  await expect(figure.getByTestId("docs-diagram-hint")).toHaveText("Scroll sideways for the rest");
  // The existing copy control works on the source.
  await expect(figure.getByRole("button", { name: "Copy code to clipboard" })).toBeVisible();
});

// One test per page: the page list comes from docs/ and grows with it, so a single loop over every
// page would outgrow the per-test timeout (it did on CI at six pages, docs-skill-001).
for (const route of Object.keys(PAGES))
  test(`${route} does not overflow at any width or zoom`, async ({ page }) => {
    // 320 CSS px wide is also 1280 px at 400% zoom; 640 is 1280 px at 200%.
    for (const width of [320, 390, 640, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${route} at ${width}px`).toBeLessThanOrEqual(0);
        // Labels stay legible: an image is never drawn below three quarters of its size.
        const scales = await page
          .locator("figure.docs-diagram img:visible")
          .evaluateAll((imgs) =>
            (imgs as HTMLImageElement[]).map(
              (i) => i.getBoundingClientRect().width / Number(i.getAttribute("width")),
            ),
          );
        for (const s of scales) expect(s, `${route} at ${width}px`).toBeGreaterThanOrEqual(0.74);
      }
    }
  });

test("diagram pages make no request to another origin", async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const foreign: string[] = [];
  page.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith(origin) && !url.startsWith("data:")) foreign.push(url);
  });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const route of Object.keys(PAGES)) {
      await page.goto(route);
      await loadAll(page);
    }
  }
  expect(foreign).toEqual([]);
});
