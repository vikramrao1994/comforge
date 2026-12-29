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
/** Two frames on: a movement that a record started is running by then. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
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
    await frames(page);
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
  await expect(page.locator(scene)).toContainText("Claude Code");
  await expect(page.locator(scene)).toContainText("attempt 2");
  await expect(page.locator(scene)).toContainText("Working on follow-up round 1, attempt 2");
});

test("the same record read again, and an out-of-date read, move nothing; the facts say which it is", async ({ page }) => {
  await stepper(page);
  await step(page, "next");
  await step(page, "next");
  await page.waitForTimeout(700);
  await expect(page.locator(scene)).toContainText("Implementing the specification");
  // The step before may still move on a slow computer; from its end on nothing does.
  await expect.poll(() => moving(page, scene), { timeout: 10_000 }).toEqual([]);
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
  expect(first.text).toContain("Validation failed");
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
    "Validation failed",
    "Working on follow-up round 1, attempt 2",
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
  // The record names no runner (R1): no face is drawn for a state alone, and nothing is lit.
  await expect(meta.locator(".agent-avatar")).toHaveCount(0);
  await expect(meta.locator('.flow-end[data-end="to"] .actor-avatar')).toHaveAttribute("data-unnamed", "true");
  // The record names no runner: the configured one is not put in its place.
  await expect(meta.locator('.flow-end[data-end="to"]')).toHaveText("the agent");
  await expect(meta).toContainText("Claude Code configured");
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string; updatedAt: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => (j.state === "running" ? { ...j, state: "verifying", updatedAt: new Date().toISOString() } : j));
  });
  await expect(meta).toContainText("Verifier", { timeout: 15_000 });
  await expect(meta.locator('.flow-end[data-end="to"]')).toHaveText("Validation");
  // Validation is not an agent: the face is gone, a tile stands for it.
  await expect(meta.locator(".agent-avatar")).toHaveCount(0);
  await expect(meta.locator('.flow-end[data-end="to"] .actor-avatar')).toHaveAttribute("data-kind", "local-engine");
  // What was handed over is drawn: the agent's changes, at validation.
  await expect(meta.locator(".actor-flow")).toHaveAttribute("data-status", "done");
  await expect(meta.locator(".flow-text")).toHaveText("The agent's changes are with validation");
  await expect.poll(() => moving(page, ".job-meta"), { timeout: 5_000 }).toEqual([]);
});

test("before a launch no face is shown, and a quick audit is never an agent", async ({ page }) => {
  await open(page, "scenario=inbox&view=approval");
  await expect(page.locator(".actor-flow").first()).toContainText("The dispatcher asks for your approval");
  await expect(page.locator(".actor-flow").first().locator('.flow-end[data-end="to"]')).toHaveText("You");
  await expect(page.locator(".actor-flow .agent-avatar")).toHaveCount(0);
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

// ── Revision R1: a handoff that is drawn, and what must stay quiet ───────────────────────────────

/**
 * Where the thing passed is, frame by frame, from the press that brought another record, until it is
 * at rest; and how long its travel is set to take. It is looked at for 900 ms at least and for as
 * long as it moves: a headless engine without a graphics card draws a frame in a quarter of a second,
 * and a fixed window of time then ends before the travel has begun (the Linux job, #227 R1).
 */
const travel = (page: Page, selector: string) =>
  page.evaluate(
    (sel) =>
      new Promise<{ xs: number[]; ms: number; lasts: number | null }>((done) => {
        let lasts: number | null = null;
        const ran = (e: Event) => {
          const el = e.target as Element;
          if (!el.matches(sel) || (e as TransitionEvent).propertyName !== "transform") return;
          const timing = el.getAnimations().map((a) => a.effect?.getComputedTiming().endTime);
          lasts = Math.max(lasts ?? 0, ...timing.map((end) => Number(end ?? 0)));
        };
        document.addEventListener("transitionrun", ran, true);
        (document.querySelector('[data-step="next"]') as HTMLElement).click();
        const xs: number[] = [];
        const began = performance.now();
        const tick = () => {
          const el = document.querySelector(sel);
          if (el) xs.push(Math.round(el.getBoundingClientRect().left));
          const at = performance.now() - began;
          const moving = !!el && (/handoff-enter/.test(el.className) || el.getAnimations().length > 0);
          if (at < 900 || (moving && at < 8_000)) return requestAnimationFrame(tick);
          document.removeEventListener("transitionrun", ran, true);
          done({ xs, ms: at, lasts });
        };
        requestAnimationFrame(tick);
      }),
    selector,
  );

test("the thing passed travels the line from its source to its receiver, once, and is whole in its first frame", async ({ page }) => {
  await stepper(page);
  // ready → preparing: the launch is still only planned, and nothing travels.
  const planned = await travel(page, `${scene} .flow-packet`);
  expect(new Set(planned.xs).size).toBe(1);
  await page.waitForTimeout(300);
  // preparing → running: the specification was handed to the agent.
  const handed = await travel(page, `${scene} .flow-packet`);
  const [first, last] = [handed.xs[0] as number, handed.xs.at(-1) as number];
  // It starts at the source's end of the line and ends at the receiver's.
  expect(last - first).toBeGreaterThan(40);
  // It only ever goes on: no step back, no second run.
  for (let i = 1; i < handed.xs.length; i += 1) expect(handed.xs[i] as number).toBeGreaterThanOrEqual((handed.xs[i - 1] as number) - 1);
  // Its travel is set to end within 700 ms, and it stays where it ended.
  expect(handed.lasts).not.toBeNull();
  expect(handed.lasts as number).toBeLessThanOrEqual(700);
  expect(await page.locator(`${scene} .flow-packet`).evaluate((el) => Math.round(el.getBoundingClientRect().left))).toBe(last);
  await expect(page.locator(`${scene} .flow-packet`)).toHaveText("Specification #42 WIDGET-42");
  await expect(page.locator(`${scene} .flow-text`)).toHaveText("The dispatcher started Claude Code with the specification");
  await expect(page.locator(`${scene} .flow-end[data-end="to"]`)).toHaveText("Claude Code");
});

test("with reduced motion the thing passed is at its receiver in the first frame, with the same words", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stepper(page);
  await travel(page, `${scene} .flow-packet`);
  const handed = await travel(page, `${scene} .flow-packet`);
  expect(Math.max(...handed.xs) - Math.min(...handed.xs)).toBeLessThanOrEqual(1);
  await expect(page.locator(`${scene} .flow-text`)).toHaveText("The dispatcher started Claude Code with the specification");
});

test("a stop does not reach its receiver: the thing passed ends before a named boundary", async ({ page }) => {
  await stepper(page);
  for (let i = 0; i < 6; i += 1) {
    await step(page, "next");
    await page.waitForTimeout(650);
  }
  const flow = page.locator(`${scene} .actor-flow`);
  await expect(flow).toHaveAttribute("data-status", "stopped");
  await expect(flow.locator(".flow-boundary")).toHaveText("Failed");
  await expect(flow.locator('.flow-end[data-end="from"]')).toHaveText("Validation");
  await expect(flow.locator(".flow-text")).toContainText("Validation failed: nothing went on to delivery");
  await expect(flow.locator('.flow-end[data-end="to"]')).toContainText("not reached");
  const [packet, boundary, to] = await Promise.all([
    flow.locator(".flow-packet").boundingBox(),
    flow.locator(".flow-boundary").boundingBox(),
    flow.locator('.flow-end[data-end="to"]').boundingBox(),
  ]);
  expect((packet?.x ?? 0) + (packet?.width ?? 0)).toBeLessThanOrEqual((boundary?.x ?? 0) + 1);
  expect((boundary?.x ?? 0) + (boundary?.width ?? 0)).toBeLessThan(to?.x ?? 0);
  // The failed checks went back to a next attempt: the same line, marked as a return.
  await step(page, "next");
  await expect(flow).toHaveAttribute("data-way", "back");
  await expect(flow.locator(".flow-text")).toHaveText("Failed checks went back to Claude Code as follow-up round 1");
});

test("the stage a job is at comes in from the stage before, and is simply there on a first look", async ({ page }) => {
  await stepper(page);
  const lane = "#g-actor-lane";
  expect(await moving(page, lane)).toEqual([]);
  await expect(page.locator(`${lane} .lane-item[data-at] .lane-name`)).toHaveText("Approval");
  await step(page, "next");
  await expect(page.locator(`${lane} .lane-item[data-at] .lane-name`)).toHaveText("Agent");
  await frames(page);
  const seen = await moving(page, lane);
  expect(seen.some((m) => m.property === "transform")).toBe(true);
  for (const m of seen) expect(m.ms).toBeLessThanOrEqual(520);
  await expect.poll(() => moving(page, lane), { timeout: 4_000 }).toEqual([]);
  // The same stage read again does not come in again.
  await step(page, "next");
  await expect(page.locator(`${lane} .lane-item[data-at] .lane-name`)).toHaveText("Agent");
  await frames(page);
  expect((await moving(page, lane)).filter((m) => m.property === "transform")).toEqual([]);
});

/** Hides or shows the page as the window's visibility would. */
const visibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test("a window that was away plays nothing while hidden, nothing of what happened meanwhile on its return, and the next change once", async ({ page }) => {
  await stepper(page);
  await step(page, "next");
  await expect.poll(() => moving(page, ACTORS), { timeout: 4_000 }).toEqual([]);
  await visibility(page, "hidden");
  await step(page, "next");
  await frames(page);
  expect(await moving(page, ACTORS)).toEqual([]);
  await expect(page.locator(scene)).toContainText("Implementing the specification");
  await visibility(page, "visible");
  expect(await moving(page, ACTORS)).toEqual([]);
  // The first change after the return is what happened meanwhile: the latest state, without a movement.
  await step(page, "next");
  await frames(page);
  expect(await moving(page, ACTORS)).toEqual([]);
  await expect(page.locator(scene)).toContainText("Validating the changes");
  await expect(page.locator(`${scene} .flow-packet`)).toHaveText("Changes");
  // The one after it is news of now.
  await step(page, "next");
  await frames(page);
  expect((await moving(page, ACTORS)).length).toBeGreaterThan(0);
  await expect(page.locator(scene)).toContainText("Delivering the pull request");
});

test("the quiet time leaves what the person's own hand moves alone: a control keeps its transition", async ({ page }) => {
  await stepper(page);
  const own = () =>
    page.evaluate(
      () =>
        // A stage's node is a button too, but its colour is the stage's state: the record's, and quiet.
        [...document.querySelectorAll(":is(button, [role='tab'], summary):not(.lane-node)")]
          .map((el) => getComputedStyle(el).transitionDuration)
          .filter((d) => d.split(",").some((part) => Number.parseFloat(part) > 0)).length,
    );
  const before = await own();
  expect(before).toBeGreaterThan(0);
  await visibility(page, "hidden");
  await visibility(page, "visible");
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-quiet"))).toBe(true);
  expect(await own()).toBe(before);
});

test("hidden in the middle of a movement: it ends there, and nothing is left to play on return", async ({ page }) => {
  await stepper(page);
  await step(page, "next");
  await page.waitForTimeout(300);
  await page.evaluate(() => (document.querySelector('[data-step="next"]') as HTMLElement).click());
  await frames(page);
  expect((await moving(page, ACTORS)).length).toBeGreaterThan(0);
  await visibility(page, "hidden");
  await frames(page);
  expect(await moving(page, ACTORS)).toEqual([]);
  await visibility(page, "visible");
  await page.waitForTimeout(100);
  expect(await moving(page, ACTORS)).toEqual([]);
});

test("rapid records end on the last one, with at most one movement left", async ({ page }) => {
  await stepper(page);
  await page.evaluate(() => {
    const next = document.querySelector('[data-step="next"]') as HTMLElement;
    for (let i = 0; i < 7; i += 1) next.click();
  });
  await expect(page.locator(scene)).toContainText("Working on follow-up round 1, attempt 2");
  await expect(page.locator(`${scene} .flow-packet`)).toHaveCount(1);
  for (const m of await moving(page, ACTORS)) expect(m.ms).toBeLessThanOrEqual(520);
  await expect.poll(() => moving(page, ACTORS), { timeout: 4_000 }).toEqual([]);
});

test("from a read that failed, the page head, the lane and the scene say 'out of date' together; nothing jumps, and the read that works again moves nothing anywhere", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page, "scenario=inbox&view=running");
  const head = page.locator(".page-head");
  const heading = page.locator("#execution");
  await expect(head.locator(".pill").first()).toHaveText("Running");
  const before = (await heading.boundingBox())?.y;
  // Whatever moves from now on, anywhere in the window, is caught as it starts.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __moved: string[] }).__moved = seen;
    for (const type of ["transitionrun", "animationstart"])
      document.addEventListener(type, (e) => seen.push(`${type}:${(e.target as Element).className}`), true);
  });
  const movedSince = () => page.evaluate(() => (window as unknown as { __moved: string[] }).__moved.splice(0));
  await page.evaluate(() => {
    (window as unknown as { __fake: { state: { fail: Record<string, unknown> } } }).__fake.state.fail["read:status"] = {
      code: "engine-lost",
      message: "the engine stopped",
      detail: {},
    };
  });
  await expect(head.locator(".pill").first()).toHaveText("Out of date", { timeout: 20_000 });
  await expect(page.locator(".exec-now .headline").first()).toContainText("Last read at");
  // The dispatcher's own state came with the same read: it is as last read, and not drawn as fine.
  await expect(page.locator(".strip .pill").first()).toContainText("as last read");
  await expect(page.locator("#main")).not.toContainText("The agent is working.");
  // The last handoff stays where it was, marked as last read: the page does not jump under the person.
  await expect(page.locator(".job-meta .actor-flow")).toHaveAttribute("data-last-read", "true");
  await expect(page.locator(".job-meta .flow-text")).toContainText("As last read:");
  await expect(page.locator(".job-meta .agent-avatar[data-active]")).toHaveCount(0);
  expect((await heading.boundingBox())?.y).toBe(before);
  await page.waitForTimeout(600);
  await movedSince();
  // The job went on while the queue could not be read. The read that works again brings that back.
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { fail: Record<string, unknown>; jobs: { state: string; updatedAt: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => (j.state === "running" ? { ...j, state: "verifying", updatedAt: new Date().toISOString() } : j));
    f.state.fail["read:status"] = undefined;
  });
  await expect(head.locator(".pill").first()).toHaveText("Verifying", { timeout: 20_000 });
  await frames(page);
  expect(await moving(page)).toEqual([]);
  await page.waitForTimeout(700);
  // Not the pill, not the lane's words or colours, not the stage's bar, not the panel, not the thing passed.
  expect(await movedSince()).toEqual([]);
  expect((await heading.boundingBox())?.y).toBe(before);
  await expect(page.locator(".job-meta .actor-flow")).not.toHaveAttribute("data-last-read", "true");
  // The next change is news again, and moves once.
  await page.waitForTimeout(4_500);
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { state: string; updatedAt: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => (j.state === "verifying" ? { ...j, state: "delivering", updatedAt: new Date().toISOString() } : j));
  });
  await expect(head.locator(".pill").first()).toHaveText("Delivering", { timeout: 20_000 });
  await page.waitForTimeout(200);
  expect((await movedSince()).length).toBeGreaterThan(0);
});

test("the window comes back from being hidden: the first read moves nothing anywhere, also not the older parts", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, "scenario=inbox&view=running");
  await page.waitForTimeout(1_200);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __moved: string[] }).__moved = seen;
    for (const type of ["transitionrun", "animationstart"])
      document.addEventListener(type, (e) => seen.push(`${type}:${(e.target as Element).className}`), true);
  });
  const movedSince = () => page.evaluate(() => (window as unknown as { __moved: string[] }).__moved.splice(0));
  await visibility(page, "hidden");
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { state: string; updatedAt: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => (j.state === "running" ? { ...j, state: "delivering", updatedAt: new Date().toISOString() } : j));
  });
  await visibility(page, "visible");
  await expect(page.locator(".page-head .pill").first()).toHaveText("Delivering", { timeout: 20_000 });
  await page.waitForTimeout(700);
  expect(await movedSince()).toEqual([]);
  await expect(page.locator(".job-meta .flow-text")).toHaveText("Validation handed its result to the dispatcher for delivery");
});

// ── Revision R2: what is proven, and gestures that differ by more than their words ────────────────

test("the capture that contradicted itself: a state and a counter leave the specification with the dispatcher, and its start moves it once", async ({
  page,
}) => {
  await open(page, "scenario=unproven&view=running");
  const meta = page.locator(".job-meta");
  const box = async (sel: string) => (await meta.locator(sel).boundingBox()) as { x: number; width: number };
  await expect(page.locator(".page-head .pill").first()).toHaveText("Start not confirmed");
  await expect(meta.locator(".actor-flow")).toHaveAttribute("data-status", "unproven");
  await expect(meta.locator(".flow-text")).toHaveText("The specification is still with the dispatcher: that the agent started is not confirmed");
  await expect(page.locator(".lane-item[data-at] .lane-status")).toContainText("Unconfirmed");
  // Where it lies: at the source's end of the line, by its place and not by a class.
  const track = await box(".flow-track");
  const before = await box(".flow-packet");
  expect(before.x - track.x).toBeLessThan(8);
  await page.waitForTimeout(1_100);
  await page.evaluate(() => {
    const f = (window as unknown as { __fake: { state: { jobs: { state: string }[] } } }).__fake;
    f.state.jobs = f.state.jobs.map((j) => ({ ...j, checkpoint: "process-recorded", updatedAt: new Date().toISOString() }));
  });
  await expect(meta.locator(".actor-flow")).toHaveAttribute("data-status", "done", { timeout: 15_000 });
  await expect(page.locator(".page-head .pill").first()).toHaveText("Running");
  // Its place is waited for, not a time: an engine without a graphics card draws its first frame late.
  await expect.poll(async () => (await box(".flow-packet")).x - before.x, { timeout: 8_000 }).toBeGreaterThan(100);
  await expect.poll(() => moving(page, ".job-meta"), { timeout: 4_000 }).toEqual([]);
});

/** Where each gesture's thing starts and rests, measured on its own drawing: from the first frame after the press to rest. */
const gestures = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, { dx: number; dy: number; w: number; first: string; frames: number }>>((done) => {
        const rows = [...document.querySelectorAll<HTMLElement>("[data-gesture]")];
        const path: Record<string, { x: number; y: number; w: number }[]> = {};
        (document.querySelector('[data-gestures="play"]') as HTMLElement).click();
        const began = performance.now();
        const words: Record<string, string> = {};
        const tick = () => {
          let moves = false;
          for (const r of rows) {
            const id = r.dataset.gesture as string;
            const el = r.querySelector<HTMLElement>(".flow-packet");
            if (!el) continue;
            const chip = (el.querySelector(".flow-chip") as HTMLElement).getBoundingClientRect();
            const track = (r.querySelector(".flow-track") as HTMLElement).getBoundingClientRect();
            path[id] = [...(path[id] ?? []), { x: chip.x - track.x, y: chip.y - track.y, w: chip.width }];
            words[id] ??= el.textContent?.trim() ?? "";
            moves ||= /handoff-enter/.test(el.className) || el.getAnimations({ subtree: true }).length > 0;
          }
          const at = performance.now() - began;
          if (at < 900 || (moves && at < 8_000)) return requestAnimationFrame(tick);
          done(
            Object.fromEntries(
              Object.entries(path).map(([id, p]) => {
                const [a, b] = [p[0], p.at(-1)] as [{ x: number; y: number; w: number }, { x: number; y: number; w: number }];
                return [
                  id,
                  { dx: Math.round(b.x - a.x), dy: Math.round(b.y - a.y), w: Math.round((100 * a.w) / b.w) / 100, first: words[id] ?? "", frames: p.length },
                ];
              }),
            ),
          );
        };
        requestAnimationFrame(tick);
      }),
  );

test("the gestures are different movements, not different labels on one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "view=gallery");
  await page.locator('[data-gestures="play"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_100);
  const g = await gestures(page);
  const of = (id: string) => g[id] as (typeof g)[string];
  // start: all along the line. result and deliver: from half of it. return: the other way.
  expect(of("start").dx).toBeGreaterThan(60);
  expect(of("return").dx).toBeLessThan(-60);
  expect(of("result").dx).toBeGreaterThan(20);
  expect(of("deliver").dx).toBeGreaterThan(20);
  // ask: grows out of who asks, rising. take: comes down. find: rises in place.
  expect(of("ask").w).toBeLessThan(0.6);
  expect(of("ask").dy).toBeLessThan(-6);
  expect(of("take").dy).toBeGreaterThan(20);
  expect(Math.abs(of("take").dx)).toBeLessThan(4);
  expect(of("find").dy).toBeLessThan(-6);
  // deliver: opens like a card, from narrow to its width.
  expect(of("deliver").w).toBeLessThan(0.5);
  // hold: nothing is proven, so nothing moves.
  expect([of("hold").dx, of("hold").dy, of("hold").w]).toEqual([0, 0, 1]);
  await expect.poll(() => moving(page, '[aria-labelledby="g-gestures"]'), { timeout: 4_000 }).toEqual([]);
});

test("without their words and without colour the resting gestures are still told apart", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "view=gallery");
  await page.locator('[data-gestures="play"]').click();
  const shapes = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-gesture]")].map((r) => {
      const [flow, chip, packet] = [".actor-flow", ".flow-chip", ".flow-packet"].map((s) => r.querySelector<HTMLElement>(s) as HTMLElement) as [
        HTMLElement,
        HTMLElement,
        HTMLElement,
      ];
      const css = getComputedStyle(chip);
      const pose = (side: string) => (r.querySelector(`[data-end="${side}"]`) as HTMLElement).dataset.pose;
      return JSON.stringify([
        css.borderRadius,
        css.borderLeftWidth,
        css.borderBottomWidth,
        getComputedStyle(packet).transform,
        getComputedStyle(packet, "::before").content,
        r.querySelectorAll(".flow-mark, .flow-sheet").length,
        pose("from"),
        pose("to"),
        flow.dataset.status,
      ]);
    }),
  );
  expect(new Set(shapes).size).toBe(shapes.length);
  // And with reduced motion all of it is there in the first frame.
  expect(await moving(page, '[aria-labelledby="g-gestures"]')).toEqual([]);
});

test("one job round the loop: each record leaves its own drawing, and a recorded launch alone moves nothing", async ({ page }) => {
  // Nine records, each played and then at rest: over 20 s on a CI machine.
  test.setTimeout(90_000);
  await open(page, "view=gallery");
  const loop = page.locator("#g-loop-scene");
  await loop.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_100);
  const verbs: (string | null)[] = [];
  for (let i = 0; i < 9; i += 1) {
    await page.locator('[data-loop="next"]').click();
    await frames(page);
    const verb = await loop.locator(".actor-flow").getAttribute("data-verb");
    verbs.push(verb);
    if (verb === "hold") expect(await moving(page, "#g-loop-scene .flow-track")).toEqual([]);
    await expect.poll(() => moving(page, "#g-loop-scene"), { timeout: 4_000 }).toEqual([]);
  }
  expect(verbs).toEqual(["hold", "start", "ask", "answer", "start", "check", "result", "deliver", "return"]);
});

test("a rule's line, its stop and its action are in the first view at 1280×800; the architecture's graph is not covered", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "scenario=workspace&view=rules");
  for (const el of [
    page.locator(".finding-inspector .flow-boundary"),
    page.locator(".finding-inspector .flow-text"),
    page.getByRole("button", { name: /Draft a change/ }),
  ]) {
    const box = await el.boundingBox();
    expect((box?.y ?? 900) + (box?.height ?? 0)).toBeLessThanOrEqual(700);
  }
  await open(page, "scenario=workspace&view=architecture");
  await page.locator(".graph-node").first().click();
  const [node, panel] = [await page.locator('.graph-node[aria-pressed="true"]').boundingBox(), await page.locator(".graph-inspector").boundingBox()];
  expect((node?.y ?? 0) + (node?.height ?? 0)).toBeLessThan(panel?.y ?? 0);
  await expect(page.locator(".graph-dir[data-on]")).not.toHaveCount(0);
});
