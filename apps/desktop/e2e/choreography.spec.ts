import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * Issue #227, in real browser engines, over synthetic data: who acts is drawn as what it is, a change
 * of record moves once and briefly, and a first look, the same record read again, an out-of-date read
 * and reduced motion move nothing while every fact stays.
 */
const open = async (page: Page, query: string) => {
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(450);
};
/** What is moving in the page now. */
const moving = (page: Page, within = "body") =>
  page.evaluate(
    (selector) =>
      document
        .getAnimations()
        .filter((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target;
          return !!target && !!target.closest(selector);
        })
        .map((a) => ({
          property: (a as CSSTransition).transitionProperty ?? "keyframes",
          ms: Number(a.effect?.getComputedTiming().duration ?? 0),
          times: Number(a.effect?.getComputedTiming().iterations ?? 0),
        })),
    within,
  );
const ALLOWED = [
  "opacity",
  "transform",
  "color",
  "background-color",
  "border-color",
  "stroke",
  "fill",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
];
const scene = "#g-actor-scene";
const ACTORS = 'section[aria-labelledby="g-actors"]';
const step = async (page: Page, which: "next" | "previous" | "same" | "stale") => {
  await page.locator(`[data-step="${which}"]`).focus();
  await page.keyboard.press("Enter");
};
/** The gallery's stepper, open for longer than a load settles. */
async function stepper(page: Page) {
  await open(page, "view=gallery");
  await page.locator(scene).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_100);
  // The gallery also shows a busy button, whose spinner is the one motion that repeats: only the actors are looked at.
  await expect.poll(() => moving(page, ACTORS)).toEqual([]);
}

const SCREENS = [
  "view=gallery",
  "scenario=inbox",
  "scenario=inbox&view=running",
  "scenario=inbox&view=blocked",
  "scenario=inbox&view=approval",
  "scenario=inbox&view=workflows",
  "scenario=health&view=health",
  "scenario=health-running&view=health",
  "scenario=workspace&view=rules",
  "scenario=workspace&view=knowledge",
  "scenario=workspace&view=repository",
  "scenario=empty",
];
for (const query of SCREENS)
  test(`with actors on it, nothing moves at rest: ${query}`, async ({ page }) => {
    await open(page, query);
    const within = query === "view=gallery" ? ACTORS : "body";
    await expect.poll(() => moving(page, within), { timeout: 5_000 }).toEqual([]);
    await page.waitForTimeout(1_000);
    expect(await moving(page, within)).toEqual([]);
  });

test("a change of record moves once, for at most 520 ms, in opacity, transform or colour; then rests", async ({ page }) => {
  await stepper(page);
  const seen: { at: string; property: string; ms: number; times: number }[] = [];
  for (let i = 0; i < 7; i += 1) {
    await step(page, "next");
    const at = (await page.locator("[data-step-at]").textContent()) ?? "";
    seen.push(...(await moving(page, scene)).map((m) => ({ at, ...m })));
    // It ends: on a busy machine a transition may start late, so its end is waited for, not timed.
    await expect.poll(async () => [at, await moving(page, scene)], { timeout: 4_000 }).toEqual([at, []]);
  }
  expect(seen.length).toBeGreaterThan(0);
  for (const m of seen) {
    expect([m.at, ALLOWED.includes(m.property), m.property]).toEqual([m.at, true, m.property]);
    expect(m.ms).toBeLessThanOrEqual(520);
    expect(m.times).toBe(1);
  }
  // What the last record says is what is shown: a later attempt, by its own number.
  await expect(page.locator(scene)).toContainText("Claude Code · attempt 2");
  await expect(page.locator(scene)).toContainText("Revising the change, attempt 2");
});

test("the same record read again, and an out-of-date read, move nothing; the facts say which it is", async ({ page }) => {
  await stepper(page);
  await step(page, "next");
  await step(page, "next");
  await page.waitForTimeout(700);
  await expect(page.locator(scene)).toContainText("Implementing the specification");
  for (let i = 0; i < 5; i += 1) {
    await step(page, "same");
    expect(await moving(page, scene)).toEqual([]);
  }
  await step(page, "stale");
  expect(await moving(page, scene)).toEqual([]);
  await expect(page.locator(scene)).toContainText("Last read: implementing the specification");
  await expect(page.locator(`${scene} .agent-avatar`)).not.toHaveAttribute("data-active", /.*/);
  // The first good read after it brings what was already true: it is there, and nothing comes in.
  await step(page, "stale");
  expect(await moving(page, scene)).toEqual([]);
  await expect(page.locator(scene)).toContainText("Implementing the specification");
});

test("a stop is whole in its first frame: the words and the thing held are not faded in", async ({ page }) => {
  await stepper(page);
  for (let i = 0; i < 5; i += 1) {
    await step(page, "next");
    await page.waitForTimeout(650);
  }
  const first = await page.evaluate((selector) => {
    (document.querySelector('[data-step="next"]') as HTMLElement).click();
    return new Promise<{ text: string; opacity: string }>((done) =>
      requestAnimationFrame(() => {
        const el = document.querySelector(selector) as HTMLElement;
        const held = el.querySelector(".actor-object") as HTMLElement | null;
        done({ text: el.textContent ?? "", opacity: held ? getComputedStyle(held).opacity : "1" });
      }),
    );
  }, scene);
  expect(first.text).toContain("The job failed after attempt 1");
  expect(first.opacity).toBe("1");
});

test("with reduced motion every record is there at once, with the same words", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stepper(page);
  const words: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    await step(page, "next");
    for (const m of await moving(page, scene)) expect(m.ms).toBeLessThanOrEqual(1);
    words.push((await page.locator(`${scene} .actor-activity`).textContent()) ?? "");
  }
  expect(words).toEqual([
    "Preparing the checkout and the context",
    "Implementing the specification",
    "Validating the changes",
    "Delivering the pull request",
    "Pull request #57 is open for your review.",
    "The job failed after attempt 1",
    "Revising the change, attempt 2",
  ]);
});

test("a change of record is said once to assistive technology, and not again by a refresh", async ({ page }) => {
  await stepper(page);
  const said = page.locator(`${scene} [role="status"]`);
  await expect(said).toHaveText("");
  await step(page, "next");
  await expect(said).toHaveText("Starting: Preparing the checkout and the context");
  await step(page, "same");
  await expect(said).toHaveText("Starting: Preparing the checkout and the context");
});

test("in the queue, a job that goes on to validation changes who acts, without a reload", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  const meta = page.locator(".job-meta");
  await expect(meta).toContainText("Builder");
  await expect(meta.locator(".agent-avatar")).toHaveCount(1);
  // The record names no runner: the configured one is not put in its place.
  await expect(meta).toContainText("Agent not recorded · attempt 1");
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string; updatedAt: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => (j.state === "running" ? { ...j, state: "verifying", updatedAt: new Date().toISOString() } : j));
  });
  await expect(meta).toContainText("Verifier", { timeout: 15_000 });
  await expect(meta).toContainText("Checks on this computer · not AI");
  // Validation is not an agent: the face is gone, a tile stands for it.
  await expect(meta.locator(".agent-avatar")).toHaveCount(0);
  await expect(meta.locator(".actor-tile")).toHaveCount(1);
  await page.waitForTimeout(700);
  expect(await moving(page, ".job-meta")).toEqual([]);
});

test("before a launch no face is shown, and a quick audit is never an agent", async ({ page }) => {
  await open(page, "scenario=inbox&view=approval");
  await expect(page.locator(".actor-scene").first()).toContainText("Waits for your approval");
  await expect(page.locator(".actor-scene .agent-avatar")).toHaveCount(0);
  await open(page, "scenario=inbox&view=blocked");
  await expect(page.locator(".job-meta")).toContainText("Checks on this computer · not AI");
  await expect(page.locator(".exec-now")).toContainText("no agent was started");
  await expect(page.locator(".job-meta .agent-avatar")).toHaveCount(0);
  // Studio's own guidance is never a face.
  await open(page, "scenario=empty&view=setup");
  await expect(page.locator(".next-step .actor-avatar")).toHaveAttribute("data-kind", "guide");
  await expect(page.locator(".next-step .agent-avatar")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the actors are accessible and fit the smallest window (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 760, height: 560 });
    for (const query of [
      "scenario=inbox&view=running",
      "scenario=inbox&view=approval",
      "scenario=workspace&view=rules",
      "scenario=health-running&view=health",
    ]) {
      await open(page, query);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect([query, results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)]).toEqual([query, []]);
      const over = await page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect([query, over <= 1]).toEqual([query, true]);
    }
    await open(page, "view=gallery");
    const results = await new AxeBuilder({ page }).include('section[aria-labelledby="g-actors"]').withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });

test("a scene is read by keyboard: its source opens with Enter and it takes no focus of its own", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  const source = page.locator(".job-meta details.actor-source > summary");
  await source.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".job-meta details.actor-source")).toHaveAttribute("open", "");
  await expect(page.locator(".job-meta details.actor-source")).toContainText("not another worker");
  await expect(page.locator(".job-meta").locator("button, a, input")).toHaveCount(0);
});

test("a scene never pushes a screen's one action out of a 1280×800 window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [query, name] of [
    ["scenario=inbox&view=approval", /Approve/],
    ["scenario=workspace&view=rules", /Draft a change/],
    ["scenario=inbox&view=blocked", /^Retry/],
    ["scenario=health-running&view=health", /Cancel audit/],
  ] as const) {
    await open(page, query);
    const box = await page.getByRole("button", { name }).first().boundingBox();
    expect([query, (box?.y ?? 0) + (box?.height ?? 0) <= 800]).toEqual([query, true]);
  }
});

test("a resting tile's edge and the role's ring are drawn in a text colour, so the shape is seen", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, "view=gallery");
    const seen = await page.evaluate((scheme) => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = (c: string) => {
        const [r, g, b] = rgb(c).map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        }) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
      // The sheet the window is drawn on (styles.css --desk-sheet); the panels on it differ from it by 4 % at most.
      const sheet = scheme === "dark" ? "rgb(15, 23, 42)" : "rgb(255, 255, 255)";
      // The edges without a tone of their own: the ones a review measured at 1.4:1.
      return [
        ...document.querySelectorAll(
          'section[aria-labelledby="g-actors"] .actor-avatar[data-tone="neutral"] .actor-tile, section[aria-labelledby="g-actors"] .actor-role',
        ),
      ]
        .map((el) => getComputedStyle(el).borderTopColor)
        .filter((c) => c.startsWith("rgb("))
        .map((c) => +ratio(c, sheet).toFixed(2));
    }, colorScheme);
    expect(seen.length).toBeGreaterThan(10);
    expect([colorScheme, Math.min(...seen) >= 4.5, Math.min(...seen)]).toEqual([colorScheme, true, Math.min(...seen)]);
  }
});
