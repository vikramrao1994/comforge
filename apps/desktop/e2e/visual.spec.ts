/**
 * Issue #208 in real browser engines, under the packaged window's content security policy:
 * the execution focus, the files and their viewer, the question surface and the overview have no
 * accessibility violation and no CSP refusal in either theme; a hostile HTML mockup loads nothing;
 * the viewer is used from the keyboard and returns focus; the activity log follows new rows only
 * while the person is at its end; the arrival halo is one transition on the tokens and collapses
 * with reduced motion; a narrow window never scrolls sideways.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

/** Focus, then Enter: headless WebKit on some hosts delivers synthetic mouse events at an offset. */
const activate = async (page: Page, control: Locator) => {
  await control.focus();
  await page.keyboard.press("Enter");
};

const open = async (page: Page, query: string) => {
  const refused: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text());
  });
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1").first()).toBeVisible();
  await settle(page);
  return refused;
};
const settle = async (page: Page) => {
  for (let i = 0; i < 2; i += 1) {
    await page.waitForFunction(
      () =>
        !document.querySelector('[class*="-enter-active"], [class*="-leave-active"]') &&
        document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY),
    );
    await page.waitForTimeout(250);
  }
};
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );

for (const scheme of ["light", "dark"] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });
    for (const [name, query, file] of [
      ["files", "scenario=artifacts&view=files", null],
      ["image viewer", "scenario=artifacts&view=files", "inbox-mockup.png"],
      ["html viewer", "scenario=artifacts&view=files", "execution-focus-concept.html"],
      ["refused viewer", "scenario=artifacts&view=files", "lane.jpg"],
      ["question", "scenario=question&view=running", null],
      ["execution", "scenario=inbox&view=running", null],
      ["overview, large", "scenario=large", null],
      ["executions, large", "scenario=large&view=jobs", null],
    ] as const)
      test(`no accessibility violation and no CSP refusal: ${name}`, async ({ page }) => {
        const refused = await open(page, query);
        if (file) {
          await activate(page, page.getByRole("button", { name: `Open ${file}` }));
          await settle(page);
        }
        expect(await axe(page)).toEqual([]);
        expect(refused).toEqual([]);
      });
  });
}

test("a hostile HTML mockup loads nothing and runs nothing: its outline and its source are text", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (!new URL(r.url()).host.startsWith("localhost")) requests.push(r.url());
  });
  let dialogs = 0;
  page.on("dialog", async (d) => {
    dialogs += 1;
    await d.dismiss();
  });
  await open(page, "scenario=artifacts&view=files");
  await activate(page, page.getByRole("button", { name: "Open execution-focus-concept.html" }));
  const viewer = page.locator("dialog.artifact-viewer");
  await expect(viewer.getByText("Execution focus (concept)")).toBeVisible();
  await activate(page, viewer.getByRole("radio", { name: "Source" }));
  await expect(viewer.locator("pre")).toContainText("<script>");
  await page.waitForTimeout(500);
  // Studio's own glyphs are SVG; nothing of the file's becomes an element in the preview.
  const stage = viewer.locator(".viewer-stage");
  expect(await stage.locator('script, iframe, img, link, a[href], form, svg:not([class*="iconify"])').count()).toBe(0);
  expect(requests).toEqual([]);
  expect(dialogs).toBe(0);
});

test("the viewer from the keyboard: open, next, zoom, close, focus back on the row", async ({ page }) => {
  await open(page, "scenario=artifacts&view=files");
  const row = page.getByRole("button", { name: "Open inbox-mockup.png" });
  await row.focus();
  await page.keyboard.press("Enter");
  const viewer = page.locator("dialog.artifact-viewer");
  await expect(viewer.getByRole("img", { name: "inbox-mockup.png" })).toBeVisible();
  await page.keyboard.press("+");
  await expect(viewer.getByRole("radio", { name: "100%" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading", { level: 2 })).not.toHaveText("inbox-mockup.png");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("heading", { level: 2 })).toHaveText("inbox-mockup.png");
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
  await expect(row).toBeFocused();
});

test("the inspector's tabs follow the keyboard pattern and keep the tab per job", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  const activity = page.getByRole("tab", { name: /^Activity/ });
  await activity.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^Checks/ })).toBeFocused();
  await expect(page.getByRole("tab", { name: /^Checks/ })).toHaveAttribute("aria-selected", "true");
  await activate(page, page.getByRole("button", { name: /^Overview/ }).first());
  await expect(page.locator("h1")).toHaveText("Overview");
  await activate(page, page.getByRole("button", { name: /^#41 WIDGET-41/ }));
  await expect(page.getByRole("tab", { name: /^Checks/ })).toHaveAttribute("aria-selected", "true");
});

type FakeWindow = { __fake: { state: { events: unknown[]; jobs: { jobId: string; state: string }[] } } };
test("the activity log follows new rows only while the person is at its end", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  const add = (from: number, count: number) =>
    page.evaluate(
      ([from, count]) => {
        const f = (window as unknown as FakeWindow).__fake;
        const job = f.state.jobs.find((j) => j.state === "running") as { jobId: string };
        for (let i = 0; i < count; i += 1)
          f.state.events.push({
            eventId: `${job.jobId}:${from + i}`,
            jobId: job.jobId,
            sequence: from + i,
            at: new Date(Date.UTC(2026, 11, 18, 11, 0, from + i)).toISOString(),
            type: "transition",
            repository: "example/widgets",
            ticket: "WIDGET-41",
            from: `step-${from + i}`,
            to: `step-${from + i + 1}`,
          });
      },
      [from, count] as const,
    );
  await add(100, 30);
  const scroller = page.locator(".feed-scroll");
  await expect(page.locator(".feed-row")).toHaveCount(35, { timeout: 10_000 });
  const atEnd = () => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 8);
  await expect.poll(atEnd).toBe(true);
  // The person scrolls up (a key in the log): new rows are counted, not scrolled to.
  await scroller.focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(300);
  await add(200, 3);
  await expect(page.getByRole("button", { name: /Jump to latest · 3 new/ })).toBeVisible({ timeout: 10_000 });
  expect(await atEnd()).toBe(false);
  await activate(page, page.getByRole("button", { name: /Jump to latest/ }));
  await expect.poll(atEnd).toBe(true);
  await expect(page.getByRole("button", { name: /Jump to latest/ })).toHaveCount(0);
});

test("a new activity row arrives with one transition on the tokens; reduced motion makes it instant", async ({ page }) => {
  await open(page, "scenario=inbox&view=running");
  const duration = () =>
    page.evaluate(() => {
      // A list that is not quiet (the first read's list is, and arrives without motion).
      const list = document.createElement("ol");
      list.className = "feed-list";
      const probe = document.createElement("li");
      probe.className = "arrive-enter-active";
      list.appendChild(probe);
      document.body.appendChild(list);
      const d = getComputedStyle(probe).transitionDuration;
      list.remove();
      return d;
    });
  expect(await duration()).toMatch(/0\.52s/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await duration()).toMatch(/1e-05s|0\.00001s|0s/);
});

for (const size of [
  { width: 760, height: 560 },
  { width: 620, height: 520 },
])
  test(`no sideways scroll at ${size.width}×${size.height}: files, viewer, question, overview`, async ({ page }) => {
    await page.setViewportSize(size);
    const wide = () => page.evaluate(() => [...document.querySelectorAll("#main, dialog[open]")].some((e) => e.scrollWidth > e.clientWidth + 1));
    await open(page, "scenario=artifacts&view=files");
    expect(await wide()).toBe(false);
    await activate(page, page.getByRole("button", { name: "Open inbox-mockup.png" }));
    await settle(page);
    expect(await wide()).toBe(false);
    await open(page, "scenario=question&view=running");
    expect(await wide()).toBe(false);
    await open(page, "scenario=large");
    expect(await wide()).toBe(false);
  });
