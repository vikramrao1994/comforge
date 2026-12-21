import { expect, type Page, test } from "@playwright/test";

/**
 * The workflow playground (#203): one component on the homepage and on /workflows. Playback is the
 * reader's; the link is the state on /workflows; nothing reaches a server.
 */
const playground = (page: Page) => page.getByTestId("workflow-playground");
const stepOf = async (page: Page) => Number(await playground(page).getAttribute("data-step"));
const scenarioOf = (page: Page) => playground(page).getAttribute("data-scenario");
const playing = async (page: Page) =>
  (await playground(page).getAttribute("data-playing")) !== null;
const ready = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("workflow-play")).toBeEnabled();
};
const onScreen = async (page: Page) => {
  await playground(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
};
/** Reading time per stage (WorkflowPlayground's DWELL_MS). */
const DWELL = 3200;

test("steps forward and back, stops at the last stage, and shows each stage's recorded evidence", async ({
  page,
}) => {
  await page.goto("/workflows");
  await ready(page);
  await expect(page.getByTestId("playground-kind")).toHaveText("Recorded run, replayed");
  await expect(page.getByTestId("playground-evidence")).toContainText("comforge spec publish");
  await expect(page.getByTestId("playground-evidence")).toContainText("Recorded output · exit 0");
  await expect(page.getByTestId("workflow-back")).toBeDisabled();
  for (let i = 1; i < 6; i++) await page.getByTestId("workflow-next").click();
  expect(await stepOf(page)).toBe(5);
  await expect(page.getByTestId("workflow-next")).toBeDisabled();
  await expect(page.getByTestId("workflow-status")).toHaveText("Step 6 of 6: Merge");
  await page.getByTestId("workflow-back").click();
  expect(await stepOf(page)).toBe(4);
  await page.getByTestId("workflow-reset").click();
  expect(await stepOf(page)).toBe(0);
});

test("a refusal is recorded as one: the policy scenario's blocked stage, with its exit status", async ({
  page,
}) => {
  await page.goto("/workflows");
  await ready(page);
  await page.getByRole("button", { name: "Policy violation" }).click();
  await expect(page.getByRole("button", { name: "Policy violation" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("workflow-next").click();
  await page.getByTestId("workflow-next").click();
  await expect(page.getByTestId("playground-evidence")).toContainText("3 blocking");
  await expect(page.getByTestId("playground-evidence")).toContainText("exit 1");
  await expect(page.getByTestId("playground-inspector")).toContainText("Refused");
});

test("the documented scenario is labelled as released behaviour over synthetic data, never a recording", async ({
  page,
}) => {
  await page.goto("/workflows");
  await ready(page);
  await page.getByRole("button", { name: "Failing CI" }).click();
  await expect(page.getByTestId("playground-kind")).toHaveText(
    "Documented behaviour, synthetic data",
  );
  await expect(page.getByTestId("playground-evidence")).toContainText("Not a recording.");
});

test("playback: play advances, pause holds, a finished run never replays by itself", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/workflows");
  await ready(page);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  expect(await playing(page)).toBe(true);
  await page.clock.runFor(DWELL);
  expect(await stepOf(page)).toBe(1);
  await page.getByTestId("workflow-play").click(); // pause
  await page.clock.runFor(20_000);
  expect(await stepOf(page)).toBe(1);
  await expect(page.getByTestId("workflow-mode")).toHaveText("Paused");
  await page.getByTestId("workflow-play").click();
  await page.clock.runFor(10 * DWELL);
  expect(await stepOf(page)).toBe(5);
  expect(await playing(page)).toBe(false);
  await expect(page.getByTestId("workflow-mode")).toHaveText("Complete");
  await page.clock.runFor(60_000);
  expect(await stepOf(page)).toBe(5);
});

test("playback stops when the scene leaves the viewport, the page is hidden, or a control is used", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/workflows");
  await ready(page);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => playing(page)).toBe(false);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await playing(page)).toBe(false);
  const held = await stepOf(page);
  await page.clock.runFor(20_000);
  expect(await stepOf(page)).toBe(held);
});

test("leaving the page clears playback timers", async ({ page, isMobile }) => {
  test.skip(isMobile, "the main navigation is in the menu on small screens; covered on desktop");
  await page.clock.install();
  await page.goto("/workflows");
  await ready(page);
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Benchmarks" })
    .click();
  await expect(page).toHaveURL(/\/benchmarks$/);
  await page.clock.runFor(20_000); // a leaked timer would throw on the unmounted scene
  await expect(page.locator("h1")).toHaveText("Measure what changes.");
});

test("reduced motion: Play settles on the last stage; switching it on while playing stops and settles", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/workflows");
  await ready(page);
  await page.getByTestId("workflow-play").click();
  expect(await stepOf(page)).toBe(5);
  expect(await playing(page)).toBe(false);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.getByTestId("workflow-reset").click();
  await onScreen(page);
  await page.getByTestId("workflow-play").click();
  expect(await playing(page)).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => playing(page)).toBe(false);
  expect(await stepOf(page)).toBe(5);
});

test("the rail is one tab stop; arrows, Home and End move between stages", async ({ page }) => {
  await page.goto("/workflows");
  await ready(page);
  const rail = page.getByTestId("playground-rail");
  await rail.locator('[aria-current="step"]').focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await stepOf(page)).toBe(2);
  await expect(rail.locator('[aria-current="step"]')).toBeFocused();
  await page.keyboard.press("End");
  expect(await stepOf(page)).toBe(5);
  await page.keyboard.press("Home");
  expect(await stepOf(page)).toBe(0);
  await expect(rail.locator('button[tabindex="0"]')).toHaveCount(1);
});

test("the link is the state: it loads, survives a reload, and back returns to the scenario before", async ({
  page,
}) => {
  await page.goto("/workflows?scenario=handoff&step=5#playground");
  await ready(page);
  expect(await scenarioOf(page)).toBe("handoff");
  expect(await stepOf(page)).toBe(4);
  await expect(page.getByTestId("playground-evidence")).toContainText("advisory review of #101");
  await page.reload();
  await ready(page);
  expect(await stepOf(page)).toBe(4);
  await page.getByRole("button", { name: "Parallel work" }).click();
  await expect(page).toHaveURL(/scenario=parallel&step=1/);
  await page.getByTestId("workflow-next").click();
  await expect(page).toHaveURL(/scenario=parallel&step=2/);
  await page.goBack();
  await expect(page).toHaveURL(/scenario=handoff&step=5/);
  await expect.poll(() => scenarioOf(page)).toBe("handoff");
  expect(await stepOf(page)).toBe(4);
});

test("an unknown link falls back to the first stage and carries nothing from the URL into the page", async ({
  page,
}) => {
  await page.goto("/workflows?scenario=%3Cscript%3Ealert(1)%3C%2Fscript%3E&step=abc");
  await ready(page);
  expect(await scenarioOf(page)).toBe("delivery");
  expect(await stepOf(page)).toBe(0);
  await expect(page.locator("body")).not.toContainText("alert(1)");
});

test("Copy link copies the canonical link of the state, with feedback", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByTestId("workflow-playground").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("workflow-play")).toBeEnabled();
  await page.getByRole("button", { name: "Agent handoff" }).click();
  await page.getByTestId("workflow-next").click();
  await page.getByTestId("playground-copy").click();
  await expect(page.getByTestId("playground-copied")).toHaveText("Link copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(copied).pathname + new URL(copied).search + new URL(copied).hash).toBe(
    "/workflows?scenario=handoff&step=2#playground",
  );
  // The homepage keeps its own address: only /workflows carries the state.
  expect(new URL(page.url()).search).toBe("");
});

test("the playground makes no request of its own: a replay, never an execution", async ({
  page,
}) => {
  await page.goto("/workflows");
  await ready(page);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(`${r.method()} ${r.url()}`));
  for (const name of [
    "Feature delivery",
    "Policy violation",
    "Interrupted delivery",
    "Failing CI",
    "Parallel work",
    "Agent handoff",
  ]) {
    await page.getByRole("button", { name }).click();
    await page.getByTestId("workflow-next").click();
  }
  expect(
    requests.filter((r) => !r.startsWith("GET ") || !r.includes(new URL(page.url()).host)),
  ).toEqual([]);
});
