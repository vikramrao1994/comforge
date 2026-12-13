import { expect, type Page, test } from "@playwright/test";

const workflow = (page: Page) => page.getByTestId("flagship-workflow");
const stageOf = async (page: Page) => Number(await workflow(page).getAttribute("data-stage"));
const playing = async (page: Page) =>
  (await workflow(page).getAttribute("data-playing")) === "true";
const ready = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("workflow-play")).toBeEnabled();
};
// The homepage workflow sits below the fold: bring it on screen and let its one-shot section
// reveal (--motion-slow) settle, so a measurement or a playback starts from what a reader sees.
// An IntersectionObserver reports only changes it observes between frames.
const onScreen = async (page: Page) => {
  await workflow(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
};

test.describe("progressive enhancement", () => {
  test.use({ javaScriptEnabled: false });
  test("without JavaScript every homepage scene and every doc is readable", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    // The homepage loads the simulation as a chunk; without JavaScript its five stages read in full.
    await expect(page.getByTestId("workflow-fallback").locator("li")).toHaveCount(5);
    await expect(page.getByTestId("workflow-fallback")).toContainText("Governed operation");
    await expect(page.getByTestId("validation-verdicts")).toContainText("exit 4");
    await expect(page.getByTestId("validation-fallback")).toContainText(
      "the same three recorded cases",
    );
    await expect(page.getByTestId("validation-languages")).toContainText("TypeScript / JavaScript");
    await expect(page.getByTestId("ambient-field")).not.toHaveAttribute("data-armed");
    await expect(
      page.getByRole("heading", { name: "Context, governance and evidence." }),
    ).toBeVisible();
    await expect(page.locator(".reveal-armed")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Install command" })).toContainText(
      "npm install --save-dev --save-exact @comforge/cli @comforge/knowledge",
    );
    await expect(page.getByRole("heading", { name: "Measured, not promised." })).toBeVisible();
    await expect(page.getByText("No significance is claimed")).toBeVisible();
    // The showcase renders the same workflow on the server.
    await page.goto("/showcase");
    await expect(page.getByTestId("workflow-status")).toContainText("Ready: five stages");
    for (const name of ["Context retrieval", "Governance", "Artifacts", "Durable ledger"])
      await expect(workflow(page).getByText(name, { exact: true })).toBeVisible();
    await page.goto("/docs/getting-started/quickstart-cli");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible();
  });
});

test("no visible content is hidden after hydration (no flash); unseen sections reveal once", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await ready(page);
  const armedInView = await page.evaluate(
    () =>
      [...document.querySelectorAll(".reveal-armed")].filter(
        (e) => e.getBoundingClientRect().top < window.innerHeight,
      ).length,
  );
  expect(armedInView).toBe(0);
  const capabilities = page.locator("section", {
    has: page.getByRole("heading", { name: "Context, governance and evidence." }),
  });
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
  await page.goto("/");
  await ready(page);
  await expect(page.locator(".reveal-armed")).toHaveCount(0);
  await page.getByTestId("workflow-next").click();
  expect(await stageOf(page)).toBe(0);
});

test("playback: play advances, pause holds, reset returns, a finished run never replays", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-play").click();
  expect(await stageOf(page)).toBe(0);
  await page.clock.runFor(2400);
  expect(await stageOf(page)).toBe(1);
  await expect(page.getByTestId("workflow-status")).toContainText("State 2 of 5: Discovery");
  await page.getByTestId("workflow-play").click(); // pause
  await page.clock.runFor(20_000);
  expect(await stageOf(page)).toBe(1);
  expect(await playing(page)).toBe(false);
  await page.getByTestId("workflow-next").click();
  expect(await stageOf(page)).toBe(2);
  await expect(workflow(page)).toContainText("remote_not_ancestor");
  await page.getByTestId("workflow-reset").click();
  await page.clock.runFor(20_000);
  expect(await stageOf(page)).toBe(-1);
  await page.getByTestId("workflow-play").click();
  await page.clock.runFor(4 * 2400);
  expect(await stageOf(page)).toBe(4);
  expect(await playing(page)).toBe(false);
  await page.clock.runFor(60_000);
  expect(await stageOf(page)).toBe(4);
  await expect(workflow(page)).toContainText("verified");
});

test("playback stops when the scene leaves the viewport or the page is hidden", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => playing(page)).toBe(false);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  expect(await playing(page)).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await playing(page)).toBe(false);
  const held = await stageOf(page);
  await page.clock.runFor(20_000);
  expect(await stageOf(page)).toBe(held);
});

test("leaving the page clears playback timers", async ({ page, isMobile }) => {
  test.skip(isMobile, "the main navigation is in the menu on small screens; covered on desktop");
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-play").click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Benchmarks" })
    .click();
  await expect(page).toHaveURL(/\/benchmarks$/);
  await page.clock.runFor(20_000); // a leaked timer would throw on the unmounted scene
  await expect(page.locator("h1")).toHaveText("Measure what changes.");
});

test("reduced motion at startup settles instead of playing", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await ready(page);
  await expect(page.locator(".reveal-armed")).toHaveCount(0);
  await page.getByTestId("workflow-play").click();
  expect(await stageOf(page)).toBe(4);
  expect(await playing(page)).toBe(false);
  await page.getByTestId("workflow-next").click(); // explicit steps still work
  expect(await stageOf(page)).toBe(0);
});

test("reduced motion switched on while playing stops and settles", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-play").click();
  expect(await playing(page)).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => playing(page)).toBe(false);
  expect(await stageOf(page)).toBe(4);
});

test("the workflow is operable by keyboard alone", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-next").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  expect(await stageOf(page)).toBe(1);
  await expect(page.getByTestId("workflow-next")).toBeFocused();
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
    await page.goto("/showcase");
    await ready(page);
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
    await page.goto("/showcase");
    await ready(page);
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
    await page.goto("/showcase");
    await ready(page);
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
  await ready(page);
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
  await ready(page);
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

test("the workflow controls stay put across every stage", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ready(page);
  await onScreen(page);
  const tops = new Set<number>();
  for (let i = 0; i < 6; i++) {
    const box = await page.getByTestId("workflow-next").boundingBox();
    tops.add(Math.round(box?.y ?? -1));
    await page.getByTestId("workflow-next").click();
    await page.waitForTimeout(300);
  }
  expect([...tops]).toHaveLength(1);
});

test("the play control changes its label without moving the other controls", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await onScreen(page);
  const position = () =>
    page.getByTestId("workflow-next").evaluate((e) => {
      const box = e.getBoundingClientRect(); // in the page, so a scroll on click does not count
      return `${Math.round(box.x + window.scrollX)},${Math.round(box.y + window.scrollY)}`;
    });
  const seen = new Set<string>([await position()]); // Run workflow
  await page.getByTestId("workflow-play").click(); // Pause
  seen.add(await position());
  await page.getByTestId("workflow-play").click(); // Resume
  seen.add(await position());
  await page.getByTestId("workflow-play").click();
  await page.clock.runFor(4 * 2400); // Run again
  await expect(page.getByTestId("workflow-play")).toHaveText(/Run again/);
  seen.add(await position());
  expect([...seen]).toHaveLength(1);
});

test("a status line that wraps does not move the controls (narrow viewport)", async ({ page }) => {
  // At 320 px the ready status takes two lines and a stage status one; CI's fonts wrap it at
  // phone width too. Every status reserves its height, so the controls stay where they are.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  await ready(page);
  const line = page.getByTestId("workflow-status").locator("p[aria-live]");
  const lineHeight = await line.evaluate((e) => Number.parseFloat(getComputedStyle(e).lineHeight));
  expect((await line.boundingBox())?.height ?? 0).toBeGreaterThan(lineHeight * 1.5); // it wraps here
  const top = () =>
    page
      .getByTestId("workflow-next")
      .evaluate((e) => Math.round(e.getBoundingClientRect().y + window.scrollY));
  const seen = new Set<number>([await top()]);
  for (let i = 0; i < 5; i++) {
    await page.getByTestId("workflow-next").click();
    seen.add(await top());
  }
  await page.getByTestId("workflow-reset").click();
  seen.add(await top());
  expect([...seen]).toHaveLength(1);
});

test("the status names the playback state: ready, playing, paused, complete", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  const mode = page.getByTestId("workflow-mode");
  await expect(mode).toHaveText("Ready");
  await page.getByTestId("workflow-play").click();
  await expect(mode).toHaveText("Playing");
  await page.getByTestId("workflow-play").click();
  await expect(mode).toHaveText("Paused");
  await page.getByTestId("workflow-play").click();
  await page.clock.runFor(4 * 2400);
  await expect(mode).toHaveText("Complete");
  await page.getByTestId("workflow-reset").click();
  await expect(mode).toHaveText("Ready");
});

test("a stage lights one route in and one out, and nothing loops while playing", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  const routes = workflow(page).locator(".route.on");
  await expect(routes).toHaveCount(0); // ready: every connector is shown, none is singled out
  await page.getByTestId("workflow-play").click();
  await expect(routes).toHaveCount(2);
  await expect(workflow(page).locator(".plate.on")).toHaveCount(1);
  const endless = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY)
        .length,
  );
  expect(endless).toBe(0);
});

test("resume continues the paused stage with a full dwell; it never skips a stage", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-play").click(); // start: stage 0
  expect(await stageOf(page)).toBe(0);
  await page.clock.runFor(1000);
  await page.getByTestId("workflow-play").click(); // pause mid-dwell
  await page.clock.runFor(10_000);
  expect(await stageOf(page)).toBe(0);
  await expect(page.getByTestId("workflow-play")).toHaveText(/Resume/);
  await page.getByTestId("workflow-play").click(); // resume: still stage 0
  expect(await stageOf(page)).toBe(0);
  await page.clock.runFor(2000); // a full dwell (2400 ms) from the resume, not the remainder
  expect(await stageOf(page)).toBe(0);
  await page.clock.runFor(400);
  expect(await stageOf(page)).toBe(1);
  await page.getByTestId("workflow-next").click(); // Next stops playback and advances once
  expect(await stageOf(page)).toBe(2);
  expect(await playing(page)).toBe(false);
  await page.getByTestId("workflow-play").click(); // resume from a stepped stage
  expect(await stageOf(page)).toBe(2);
  await page.clock.runFor(2 * 2400);
  expect(await stageOf(page)).toBe(4);
  expect(await playing(page)).toBe(false);
  await expect(page.getByTestId("workflow-play")).toHaveText(/Run again/);
  await page.getByTestId("workflow-play").click(); // replay starts from the first stage
  expect(await stageOf(page)).toBe(0);
});

test("assistive technology is told which agent, capability and destination are active", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  await page.getByTestId("workflow-next").click();
  await page.getByTestId("workflow-next").click(); // Discovery
  const current = (await workflow(page).locator('[aria-current="true"]').allTextContents()).map(
    (t) => t.trim(),
  );
  expect(current).toHaveLength(3);
  expect(current[0]).toBe("Claude Code");
  expect(current[1]).toContain("Context retrieval");
  expect(current[2]).toBe("Knowledge");
});
