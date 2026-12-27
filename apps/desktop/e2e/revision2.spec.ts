import { expect, type Page, test } from "@playwright/test";

/**
 * Issue #223, revision R2, in real browser engines: what moves, for how long, and that nothing waits on
 * it. Over synthetic data; a state changes as the engine's record would and is read by the window.
 */
const open = async (page: Page, query: string) => {
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(450);
};
const enter = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
};
/** Presses something in the page and reports, in the same frame, what is moving there. */
const moving = (page: Page) =>
  page.evaluate(() =>
    document.getAnimations().map((a) => ({
      property: (a as CSSTransition).transitionProperty ?? "keyframes",
      ms: Number(a.effect?.getComputedTiming().duration ?? 0),
      times: Number(a.effect?.getComputedTiming().iterations ?? 0),
    })),
  );

const SCREENS = [
  "scenario=inbox",
  "scenario=large&view=jobs",
  "scenario=inbox&view=running",
  "scenario=workspace&view=health",
  "scenario=workspace&view=rules",
  "scenario=workspace&view=architecture",
  "scenario=workspace&view=repository",
  "scenario=health-running&view=health",
];
for (const query of SCREENS)
  test(`at rest nothing moves: ${query}`, async ({ page }) => {
    await open(page, query);
    // What a load plays ends; whatever still ran after that would run for ever.
    await expect.poll(() => moving(page), { timeout: 5_000 }).toEqual([]);
    await page.waitForTimeout(1_000);
    expect(await moving(page)).toEqual([]);
  });

test("what does move is short, once, and opacity, transform or colour", async ({ page }) => {
  const seen: { property: string; ms: number; times: number }[] = [];
  const act = async (press: () => Promise<unknown>) => {
    await press();
    seen.push(...(await moving(page)));
    await page.waitForTimeout(300);
  };
  await open(page, "scenario=workspace&view=health");
  await act(() => enter(page, "One at a time"));
  await act(() => page.keyboard.press("ArrowRight"));
  await act(() => page.keyboard.press("Escape"));
  await act(() => enter(page, "Repositories"));
  await open(page, "scenario=workspace&view=rules");
  await act(async () => {
    await page.locator("details.fold > summary").first().focus();
    await page.keyboard.press("Enter");
  });
  await open(page, "scenario=workspace&view=architecture");
  await act(async () => {
    await page.locator(".graph-node[tabindex='0']").focus();
    await page.keyboard.press("ArrowDown");
  });
  expect(seen.length).toBeGreaterThan(0);
  for (const m of seen) {
    expect([
      "opacity",
      "transform",
      "color",
      "background-color",
      "border-color",
      "stroke",
      "fill",
      "text-decoration-color",
      "outline-color",
      "border-top-color",
      "border-right-color",
      "border-bottom-color",
      "border-left-color",
    ]).toContain(m.property);
    expect(m.ms).toBeLessThanOrEqual(520);
    expect(m.times).toBe(1);
  }
});

test("a fold has its height and its words, whole, in the frame it opens, and focus stays", async ({ page }) => {
  await open(page, "scenario=workspace&view=rules");
  const fold = page.locator("details.fold", { has: page.locator("#ci-and-pr") });
  const got = await fold.locator("> summary").evaluate((el: HTMLElement) => {
    el.focus();
    const body = el.nextElementSibling as HTMLElement;
    el.click();
    const at = body.getBoundingClientRect().height;
    const opacity = getComputedStyle(body).opacity;
    return { at, opacity, focused: document.activeElement === el };
  });
  await page.waitForTimeout(400);
  const after = await fold.locator(".fold-body").evaluate((el) => el.getBoundingClientRect().height);
  expect(got).toEqual({ at: after, opacity: "1", focused: true });
  expect(await fold.locator(".fold-body").evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
});

test("quick steps through the findings: each is there at once, one on screen, the last one right", async ({ page }) => {
  await open(page, "scenario=workspace&view=health");
  // The steps are what is judged: the page's own entrance has ended first (#227).
  await expect.poll(() => moving(page), { timeout: 5_000 }).toEqual([]);
  await enter(page, "One at a time");
  const total = Number((await page.locator(".focus-place").textContent())?.split(" ").at(-1));
  for (let i = 0; i < total + 2; i += 1) await page.keyboard.press("ArrowRight");
  await expect(page.locator(".focus-item")).toHaveCount(1);
  await expect(page.locator(".focus-place")).toHaveText(`${total} of ${total}`);
  expect((await moving(page)).filter((m) => m.property === "transform")).toEqual([]);
});

for (const by of ["system", "person"] as const)
  test(`reduced motion, by the ${by}: every change is there and nothing moves`, async ({ page }) => {
    if (by === "system") await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "scenario=workspace&view=health");
    // The person chooses it on a screen that is at rest: what the load itself plays has ended (a slow
    // machine may still be in it 450 ms after the heading is there, #227).
    if (by === "person") {
      await expect.poll(() => moving(page), { timeout: 5_000 }).toEqual([]);
      await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
    }
    await enter(page, "One at a time");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".focus-place")).toHaveText(/^2 of/);
    const long = (await moving(page)).filter((m) => m.ms > 1);
    expect(long).toEqual([]);
    expect(await page.locator(".focus-item").evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    // The way back too: whole and in its place in the frame it comes.
    await page.waitForTimeout(400);
    const back = await page.evaluate(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
      await Promise.resolve();
      const at = getComputedStyle(document.querySelector('.focus-item[data-way="previous"]') as Element);
      return [at.opacity, at.transform];
    });
    expect(back[0]).toBe("1");
    expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(back[1]);
  });

test("the first read brings its step and its rows without movement; a later record's come in once", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __ran: seen });
    document.addEventListener("transitionrun", (e) => seen.push((e.target as Element).className), true);
  });
  await open(page, "scenario=inbox");
  await page.waitForTimeout(500);
  const ran = () => page.evaluate(() => (window as unknown as { __ran: string[] }).__ran.filter((c) => /next-step|job-row/.test(String(c))).length);
  expect(await ran()).toBe(0);
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { jobId: string }[] } } }).__fake;
    f.state.jobs = [
      ...f.state.jobs,
      { ...(f.state.jobs[0] as object), jobId: `job-${"9".repeat(32)}`, issue: 99, ticket: "WIDGET-99", updatedAt: new Date().toISOString() } as {
        jobId: string;
      },
    ];
  });
  await expect(page.getByText("#99 WIDGET-99").first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(600);
  const once = await ran();
  expect(once).toBeGreaterThan(0);
  // Refreshes that read the same thing play nothing again.
  await page.waitForTimeout(5_000);
  expect(await ran()).toBe(once);
});

test("a stop is there whole in its first frame, one pill at a time", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  await page.waitForTimeout(1_000);
  const first = await page.evaluate(
    () =>
      new Promise<{ opacity: string; pills: number }>((done) => {
        const head = document.querySelector(".page-head") as HTMLElement;
        new MutationObserver((_all, o) => {
          const blocked = head.querySelector('[data-status="Blocked"]');
          if (!blocked) return;
          o.disconnect();
          requestAnimationFrame(() => done({ opacity: getComputedStyle(blocked).opacity, pills: head.querySelectorAll("[data-status]").length }));
        }).observe(head, { subtree: true, childList: true });
        const f = (window as unknown as { __fake: { state: { jobs: { state: string }[] } } }).__fake;
        f.state.jobs = f.state.jobs.map((j) =>
          j.state === "running" ? { ...j, state: "blocked", reason: "agent-failed", updatedAt: new Date().toISOString() } : j,
        );
      }),
  );
  expect(first).toEqual({ opacity: "1", pills: 1 });
});

test("with less motion the activity sheet is there in its first frame", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "scenario=inbox");
  const opacity = await page.evaluate(async () => {
    (document.querySelector(".bell") as HTMLElement).click();
    await new Promise((r) => requestAnimationFrame(r));
    return getComputedStyle(document.querySelector("dialog.sheet[open]") as Element).opacity;
  });
  expect(opacity).toBe("1");
});
