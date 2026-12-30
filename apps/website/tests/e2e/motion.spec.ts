import { expect, type Page, test } from "@playwright/test";

const playground = (page: Page) => page.getByTestId("workflow-playground");
const stepOf = async (page: Page) => Number(await playground(page).getAttribute("data-step"));
const ready = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("workflow-play")).toBeEnabled();
};
/** The deep dives on /workflows are native disclosures: open one as a reader would. */
const openDeep = async (page: Page, id: string) => {
  await page.locator(`#${id} > summary`).click();
};

test.describe("progressive enhancement", () => {
  test.use({ javaScriptEnabled: false });
  test("without JavaScript every homepage scene and every doc is readable", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    // Every homepage scene reads as rendered on the server; evidence detail is in native
    // disclosures, which open without JavaScript.
    await expect(page.getByTestId("session-frame")).toContainText("pull request #101");
    await page.getByTestId("session-disclosure").locator("summary").click();
    await expect(page.getByTestId("session-frame")).toBeVisible();
    await expect(page.getByTestId("validation-verdicts")).toContainText("exit 4");
    await expect(page.getByTestId("ambient-field")).not.toHaveAttribute("data-armed");
    await expect(page.getByTestId("context-flow")).not.toHaveAttribute("data-armed");
    await expect(page.getByTestId("knowledge-ledger")).toContainText(
      "In the repository and its issues",
    );
    await expect(page.getByTestId("workflow-playground")).toContainText("Step 1 of 6: Specify");
    await expect(page.locator(".reveal-armed")).toHaveCount(0);
    // The install command, verbatim from the quickstart, in the adoption chapter.
    await expect(page.locator("#start")).toContainText(
      "npm install --save-dev --save-exact @comforge/cli @comforge/knowledge",
    );
    await expect(page.getByRole("heading", { name: "Evidence over promises." })).toBeVisible();
    await expect(page.getByTestId("proof-method")).toContainText("No significance is claimed");
    // /workflows: the playground's first stage, and every scenario as text in a disclosure.
    await page.goto("/workflows");
    await expect(page.getByTestId("workflow-status")).toContainText("Step 1 of 6: Specify");
    await page.getByTestId("playground-text").locator("summary").click();
    for (const name of [
      "Feature delivery",
      "Blocked, then repaired",
      "Policy violation",
      "Interrupted delivery",
      "Failing CI",
      "Parallel work",
      "Agent handoff",
    ])
      await expect(
        page.getByTestId("playground-text").getByRole("heading", { name }),
      ).toBeVisible();
    await page.goto("/docs/getting-started/quickstart-cli");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible();
  });
});

test("no visible content is hidden after hydration (no flash); unseen sections reveal once", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const armedInView = await page.evaluate(
    () =>
      [...document.querySelectorAll(".reveal-armed")].filter(
        (e) => e.getBoundingClientRect().top < window.innerHeight,
      ).length,
  );
  expect(armedInView).toBe(0);
  const capabilities = page.locator("#governance");
  if (isMobile) {
    await expect(page.locator(".reveal-armed")).toHaveCount(0); // mobile: no entrance motion
    return;
  }
  await expect(capabilities).toHaveClass(/reveal-armed/);
  await capabilities.scrollIntoViewIfNeeded();
  await expect(capabilities).toHaveClass(/reveal-in/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await capabilities.scrollIntoViewIfNeeded();
  await expect(capabilities).toHaveClass(/reveal-in/); // one-shot: never re-armed
  await expect(capabilities).not.toHaveClass(/reveal-armed/);
});

test("without IntersectionObserver nothing is armed and the workflow still works", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // biome-ignore lint/suspicious/noExplicitAny: removing a global for the test
    delete (window as any).IntersectionObserver;
  });
  await page.goto("/workflows");
  await ready(page);
  await expect(page.locator(".reveal-armed")).toHaveCount(0);
  await page.getByTestId("workflow-next").click();
  expect(await stepOf(page)).toBe(1);
});

test.describe("artifact verification failure paths", () => {
  test("a digest failure is shown and a retry succeeds", async ({ page }) => {
    await page.addInitScript(() => {
      const real = crypto.subtle.digest.bind(crypto.subtle);
      let calls = 0;
      // biome-ignore lint/suspicious/noExplicitAny: test double
      (crypto.subtle as any).digest = (...args: Parameters<typeof real>) =>
        ++calls === 1 ? Promise.reject(new Error("simulated failure")) : real(...args);
    });
    await page.goto("/workflows");
    await ready(page);
    await openDeep(page, "artifacts");
    const a = page.getByTestId("artifact-lifecycle");
    await a.getByTestId("artifact-verify").click();
    await expect(
      a.getByTestId("artifact-result").filter({ hasText: "could not be computed" }),
    ).toBeVisible();
    await expect(a.getByTestId("artifact-verify")).toHaveText(/Retry/);
    await expect(a.getByTestId("artifact-verify")).toBeEnabled();
    await a.getByTestId("artifact-verify").click();
    await expect(
      a.getByTestId("artifact-result").filter({ hasText: "Verified: size" }),
    ).toBeVisible();
    await expect(a.getByTestId("artifact-result")).toHaveCount(1);
  });

  test("an unsupported WebCrypto is reported, not hidden", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window.crypto, "subtle", { value: undefined, configurable: true });
    });
    await page.goto("/workflows");
    await ready(page);
    await openDeep(page, "artifacts");
    const a = page.getByTestId("artifact-lifecycle");
    await a.getByTestId("artifact-verify").click();
    await expect(a.getByTestId("artifact-result")).toContainText("cannot compute SHA-256");
  });

  test("a result for bytes that changed while hashing is discarded", async ({ page }) => {
    await page.addInitScript(() => {
      const real = crypto.subtle.digest.bind(crypto.subtle);
      // biome-ignore lint/suspicious/noExplicitAny: test double
      (crypto.subtle as any).digest = (...args: Parameters<typeof real>) =>
        new Promise((r) => setTimeout(() => r(real(...args)), 800));
    });
    await page.goto("/workflows");
    await ready(page);
    await openDeep(page, "artifacts");
    const a = page.getByTestId("artifact-lifecycle");
    await a.getByTestId("artifact-verify").click();
    await a.getByRole("button", { name: "Tamper one byte" }).click();
    await page.waitForTimeout(1200);
    await expect(a.getByTestId("artifact-result")).toHaveCount(0);
    await expect(a.getByTestId("artifact-verify")).toBeEnabled();
  });
});

test("copy failure is reported", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("copy-button").click();
  await expect(page.getByTestId("copy-button")).toContainText("Copy failed");
});

test("the homepage does not shift while it loads", async ({ page }) => {
  await page.addInitScript(() => {
    const probe = window as unknown as { __cls: number };
    probe.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[])
        if (!e.hadRecentInput) probe.__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(
    0.02,
  );
});

test("small screens get a documentation menu", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the sidebar is visible on large screens");
  await page.goto("/docs/getting-started/overview");
  await page.waitForLoadState("networkidle");
  const menu = page.getByTestId("docs-menu");
  await menu.getByRole("button", { name: "Documentation menu" }).click();
  await menu.getByRole("link", { name: "Quickstart" }).first().click();
  await expect(page).toHaveURL(/quickstart-cli$/);
});

// R5 on #206: the same budget when the font arrives after the first paint, as on a slow runner.
// Before the metric-matched fallback the swap wrapped the hero's actions (CLS 0.078 on Linux).
test("the homepage does not shift when its font arrives late", async ({ page }) => {
  await page.route(/\.woff2?(\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.addInitScript(() => {
    const probe = window as unknown as { __cls: number };
    probe.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[])
        if (!e.hadRecentInput) probe.__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(
    0.02,
  );
});
