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
      ["mockup viewer", "scenario=artifacts&view=files", "execution-focus-concept.html"],
      ["pdf viewer", "scenario=artifacts&view=files", "release-notes.pdf"],
      ["video viewer", "scenario=artifacts&view=files", "tour.webm"],
      ["refused viewer", "scenario=artifacts&view=files", "lane.jpg"],
      ["withheld viewer", "scenario=artifacts&view=files", "old-mockup.png"],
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
          // The drawer too: everything about the file is in it.
          await activate(page, page.getByRole("button", { name: "Details and provenance" }));
          await settle(page);
        }
        expect(await axe(page)).toEqual([]);
        expect(refused).toEqual([]);
      });
  });
}

/** Requests to anywhere but the preview server, and dialogs a file managed to open. */
const watchOutside = (page: Page) => {
  const seen = { requests: [] as string[], dialogs: 0 };
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (!["data:", "blob:"].includes(url.protocol) && !url.host.startsWith("localhost")) seen.requests.push(r.url());
  });
  page.on("dialog", async (d) => {
    seen.dialogs += 1;
    await d.dismiss();
  });
  return seen;
};
const viewerOf = (page: Page) => page.locator("dialog.artifact-viewer");
const openFile = async (page: Page, name: string) => {
  await activate(page, page.getByRole("button", { name: `Open ${name}` }));
  await expect(viewerOf(page).locator(".viewer-stage")).toHaveAttribute("aria-busy", "false", { timeout: 20_000 });
  return viewerOf(page);
};

test("a hostile HTML mockup is drawn as a picture that runs and loads nothing; its outline and source are text", async ({ page }) => {
  const seen = watchOutside(page);
  const refused = await open(page, "scenario=artifacts&view=files");
  const viewer = await openFile(page, "execution-focus-concept.html");
  const picture = viewer.getByRole("img", { name: /drawn as a picture/ });
  await expect(picture).toBeVisible();
  // It really was drawn: the engine decoded it at the size asked for.
  await expect.poll(() => picture.evaluate((el) => [(el as HTMLImageElement).complete, (el as HTMLImageElement).naturalWidth])).toEqual([true, 1280]);
  await activate(page, viewer.getByRole("button", { name: "Zoom in" }));
  expect(await picture.evaluate((el) => (el as HTMLImageElement).width)).toBe(1280);
  await activate(page, viewer.getByRole("button", { name: "Fit to the window" }));
  await activate(page, viewer.getByRole("radio", { name: "Phone" }));
  await expect.poll(() => picture.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(390);
  const stage = viewer.locator(".viewer-stage");
  for (const mode of ["Outline", "Source"]) {
    await activate(page, viewer.getByRole("radio", { name: mode }));
    expect(await stage.locator('script, iframe, img, link, a[href], form, svg:not([class*="iconify"])').count()).toBe(0);
  }
  await expect(stage.locator("pre")).toContainText("<script>");
  await page.waitForTimeout(500);
  expect(seen).toEqual({ requests: [], dialogs: 0 });
  expect(refused).toEqual([]);
});

test("even unsanitized, a page inside an SVG image cannot run, load or reach the window (the platform's guarantee)", async ({ page }) => {
  const seen = watchOutside(page);
  await open(page, "scenario=artifacts&view=files");
  const outcome = await page.evaluate(async () => {
    const w = window as unknown as { __reached?: boolean };
    const markup = `<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="https://example.invalid/a.css"/></head><body onload="parent.__reached=true;top.__reached=true"><script>window.__reached=true;parent.__reached=true;fetch("https://example.invalid/b");alert(1)</script><img src="https://example.invalid/c.png" onerror="parent.__reached=true"/><iframe src="https://example.invalid/d"></iframe><p style="background:url(https://example.invalid/e.png)">x</p></body></html>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" onload="parent.__reached=true"><script>parent.__reached=true</script><image href="https://example.invalid/f.png" width="10" height="10"/><foreignObject width="400" height="300">${markup}</foreignObject></svg>`;
    const img = new Image();
    const drawn = new Promise((ok) => {
      img.onload = () => ok("drawn");
      img.onerror = () => ok("refused");
    });
    img.src = `data:image/svg+xml;base64,${btoa(svg)}`;
    document.body.append(img);
    const how = await drawn;
    await new Promise((r) => setTimeout(r, 1200));
    return { how, reached: w.__reached ?? false };
  });
  expect(outcome.reached).toBe(false);
  expect(seen).toEqual({ requests: [], dialogs: 0 });
});

test("the worker that reads a PDF ends with its viewer, however often one is opened (#211)", async ({ page }) => {
  await open(page, "scenario=artifacts&view=files");
  for (let i = 0; i < 5; i += 1) {
    const viewer = await openFile(page, "release-notes.pdf");
    await expect(viewer.getByText("Page 1 of 2")).toBeVisible({ timeout: 20_000 });
    expect(page.workers()).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(viewerOf(page)).toBeHidden();
    await expect.poll(() => page.workers().length).toBe(0);
  }
});

test("a PDF is drawn page by page; its link and its open action do nothing", async ({ page }) => {
  const seen = watchOutside(page);
  const refused = await open(page, "scenario=artifacts&view=files");
  const viewer = await openFile(page, "release-notes.pdf");
  await expect(viewer.getByText("Page 1 of 2")).toBeVisible({ timeout: 20_000 });
  const inked = () =>
    viewer.locator("canvas").evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data ?? new Uint8ClampedArray();
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if ((d[i] ?? 255) < 200) n += 1;
      return n;
    });
  await expect.poll(inked).toBeGreaterThan(500);
  await expect(viewer.locator(".pdf .sr-only")).toContainText("Release notes");
  await page.keyboard.press("PageDown");
  await expect(viewer.getByText("Page 2 of 2")).toBeVisible();
  await expect(viewer.locator(".pdf .sr-only")).toContainText("Page two");
  expect(await viewer.locator(".viewer-stage a, .viewer-stage input, .viewer-stage iframe").count()).toBe(0);
  expect(seen).toEqual({ requests: [], dialogs: 0 });
  expect(refused).toEqual([]);
});

test("a recording over 5 MB is read with progress, can be cancelled, and plays from memory", async ({ page }) => {
  const refused = await open(page, "scenario=artifacts&view=files");
  const pace = (partMs: number) =>
    page.evaluate((ms) => Object.assign((window as unknown as { __fake: { state: object } }).__fake.state, { partMs: ms }), partMs);
  await pace(400);
  await activate(page, page.getByRole("button", { name: "Open full-walkthrough.webm" }));
  const viewer = viewerOf(page);
  await expect(viewer.getByRole("progressbar", { name: "Read" })).toBeVisible();
  await expect(viewer.getByText(/of 8\.0 MB/)).toBeVisible();
  await activate(page, viewer.getByRole("button", { name: "Cancel" }));
  await expect(viewer.getByText("nothing was kept")).toBeVisible();
  await pace(0);
  await activate(page, viewer.getByRole("button", { name: "Read it" }));
  const video = viewer.locator("video");
  await expect(video).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await video.evaluate(async (v) => {
    (v as HTMLVideoElement).muted = true;
    await (v as HTMLVideoElement).play();
  });
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  expect(refused).toEqual([]);
});

test("the viewer from the keyboard: open, zoom, next, details, close, focus back on the row", async ({ page }) => {
  await open(page, "scenario=artifacts&view=files");
  const viewer = await openFile(page, "inbox-mockup.png");
  await expect(viewer.getByRole("img", { name: "inbox-mockup.png" })).toBeVisible();
  // Fit fills the room there is; the picture is the largest thing in the dialog.
  const share = await viewer.evaluate((d) => {
    const c = d.querySelector(".viewer-canvas")?.getBoundingClientRect();
    const all = d.getBoundingClientRect();
    return c ? (c.width * c.height) / (all.width * all.height) : 0;
  });
  expect(share).toBeGreaterThan(0.6);
  await page.keyboard.press("+");
  await expect(viewer.getByRole("button", { name: "Fit to the window" })).toHaveText("100%");
  await page.keyboard.press("0");
  await expect(viewer.getByRole("button", { name: "Fit to the window" })).toHaveText("Fit");
  await page.keyboard.press("i");
  await expect(viewer.getByRole("complementary", { name: "Details and provenance" })).toBeVisible();
  await page.keyboard.press("i");
  await expect(viewer.getByRole("complementary", { name: "Details and provenance" })).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading", { level: 2 })).not.toHaveText("inbox-mockup.png");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("heading", { level: 2 })).toHaveText("inbox-mockup.png");
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Open inbox-mockup.png" })).toBeFocused();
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
    const wide = () =>
      page.evaluate(() => [...document.querySelectorAll("#main .content-scroll, dialog[open]")].some((e) => e.scrollWidth > e.clientWidth + 1));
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
