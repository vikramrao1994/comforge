import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The homepage (#162): layout at every width, touch targets, the ambient scene's finite motion and
// its lifecycle, the recorded session, the governance gate, delivery, proof and the setup prompt
// (docs/contributing/website-frontend.md#homepage).

const ambient = (page: Page) => page.getByTestId("ambient-field");
/** Animations of the ambient scene: [name, iterations, playState]. */
const ambientAnimations = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) =>
        (a.effect as KeyframeEffect | null)?.target?.closest?.("[data-testid=ambient-field]"),
      )
      .map((a) => [
        (a as CSSAnimation).animationName,
        a.effect?.getTiming().iterations,
        a.playState,
      ]),
  );

test.describe("layout", () => {
  // 320 is 1280 CSS px at 400% zoom; 640 and 720 are 1280 and 1440 at 200%.
  for (const scheme of ["light", "dark"] as const)
    for (const width of [320, 360, 390, 640, 720, 768, 1024, 1440, 1920])
      test(`no horizontal scroll at ${width} px (${scheme}); code panels scroll inside`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/");
        await page.waitForLoadState("networkidle");
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBe(0);
      });

  test("interactive targets in the page body are at least 44 px tall on a touch screen", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const small = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "main button, main [data-testid=validation-demo] label, main [data-testid=operation-gate] label, main [data-testid=agent-setup] label, main summary, main ul a.inline-flex, main p a.inline-flex, main div > a.inline-flex",
        ),
      ]
        .map(
          (e) =>
            [
              e.textContent?.trim().slice(0, 30),
              Math.round(e.getBoundingClientRect().height),
            ] as const,
        )
        .filter(([, h]) => h > 0 && h < 44),
    );
    expect(small).toEqual([]);
    await context.close();
  });

  test("the hero shows the claim, what no lock-in means, the actions and a capture of the product in the first screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    // The brand headline, kept by the blind comparison; the positioning line directly under it
    // (docs/reports/homepage-006.md#revision-2-positioning).
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /Your agents write code\.\s*Comforge makes the work hold together\./,
    );
    await expect(page.getByTestId("hero-promise")).toHaveText(
      "Your tools. Your agents. No lock-in.",
    );
    await expect(page.getByTestId("hero-promise")).toBeInViewport();
    // The display size: 80–112 px on a desktop.
    const size = await page
      .locator("h1")
      .evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
    expect(size).toBeGreaterThanOrEqual(80);
    expect(size).toBeLessThanOrEqual(112);
    for (const name of ["Get started", "Watch it work"])
      await expect(page.getByRole("link", { name })).toBeInViewport();
    // No lock-in is qualified where it is said.
    const qualifier = page.getByTestId("hero-qualifier");
    await expect(qualifier).toBeInViewport();
    await expect(qualifier).toContainText("one agent or provider");
    await expect(qualifier).toContainText("Not zero migration cost, not universal compatibility");
    // The product's picture takes most of the hero's width: a capture of Comforge Studio's
    // workflow lane, one image per theme, with its dimensions set (no layout shift) and a caption that says
    // what it is. Install and client detail are in adoption.
    const capture = page.locator("[data-hero-capture]");
    const share = await capture.evaluate((n) => {
      const hero = n.closest("section") as HTMLElement;
      return n.getBoundingClientRect().width / hero.getBoundingClientRect().width;
    });
    expect(share).toBeGreaterThan(0.5);
    const image = capture.locator("img:visible");
    await expect(image).toHaveCount(1);
    await expect(image).toBeInViewport();
    expect(await image.getAttribute("alt")).toMatch(/lane of stages/i);
    expect(await image.getAttribute("src")).toMatch(
      /^\/desktop\/captures\/\d+\.\d+\.\d+\/workflows-light\.webp$/,
    );
    // It is fetched when it is about to be seen, not ahead of the headline; on this screen that is at once.
    expect(await image.getAttribute("loading")).toBe("lazy");
    await expect
      .poll(() =>
        image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1000),
      )
      .toBe(true);
    for (const attribute of ["width", "height"])
      expect(Number(await image.getAttribute(attribute))).toBeGreaterThan(500);
    // It is a picture of an optional preview over synthetic data, and says so beside the picture.
    await expect(capture.locator("figcaption")).toContainText(
      "optional and local, a developer preview",
    );
    await expect(capture.locator("figcaption")).toContainText(
      "the released window over synthetic data",
    );
    await expect(page.getByRole("link", { name: "Studio preview" }).first()).toHaveAttribute(
      "href",
      "/desktop",
    );
    await expect(page.locator("section[aria-labelledby=hero-title]")).not.toContainText(
      "npm install",
    );
    // What agents share through the repository opens the connected-agents chapter.
    await expect(page.locator("#connected-agents").getByTestId("shared-repository")).toHaveCount(1);
  });

  test("display sizes follow the scale: 36–48 px on a phone, chapter headings 48–72 px on a desktop", async ({
    page,
  }) => {
    const px = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      const h1 = await px("h1");
      expect(h1).toBeGreaterThanOrEqual(36);
      expect(h1).toBeLessThanOrEqual(48);
      expect(await px("main h2")).toBeGreaterThanOrEqual(36);
    }
    for (const width of [1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const h2 = await px("#session-title");
      expect(h2).toBeGreaterThanOrEqual(48);
      expect(h2).toBeLessThanOrEqual(72);
    }
  });
});

test.describe("ambient scene", () => {
  test("plays its entrance once, then settles: nothing keeps running and nothing loops", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    await expect(ambient(page)).toHaveAttribute("aria-hidden", "true");
    expect(await ambient(page).evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("none");
    const during = await ambientAnimations(page);
    expect(during.length).toBeGreaterThan(0);
    for (const [, iterations] of during) expect(iterations).toBe(1);
    await page.waitForTimeout(2300); // --motion-ambient is 1800 ms
    expect((await ambientAnimations(page)).filter(([, , state]) => state === "running")).toEqual(
      [],
    );
    const loops = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity)
          .length,
    );
    expect(loops).toBe(0);
  });

  test("the ripple starts at the centre and lights rings of a static field, outwards in turn", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    // One owner, four rings, each animated once, each starting later than the one inside it.
    expect(await page.locator("[data-testid=ambient-field]").count()).toBe(1);
    const rings = await page.evaluate(() =>
      [...document.querySelectorAll("[data-testid=ambient-field] .ambient-ring")].map((r) => {
        const a = r.getAnimations()[0];
        return a ? [a.effect?.getTiming().iterations, Number(a.effect?.getTiming().delay)] : null;
      }),
    );
    expect(rings).toHaveLength(4);
    for (const r of rings) expect(r?.[0]).toBe(1);
    const delays = rings.map((r) => r?.[1] ?? -1);
    expect([...delays].sort((x, y) => x - y)).toEqual(delays);
    expect(new Set(delays).size).toBe(4);
  });

  test("hover, focus, a theme change, a resize or a return to the top never replays it", async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    await page.waitForTimeout(2300); // --motion-ambient is 1800 ms
    const running = async () =>
      (await ambientAnimations(page)).filter(([, , state]) => state === "running");
    if (!isMobile) await page.getByRole("link", { name: "Get started" }).hover();
    await page.getByRole("link", { name: "Watch it work" }).focus();
    expect(await running()).toEqual([]);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 800, height: 700 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(ambient(page)).toHaveAttribute("data-paused", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(ambient(page)).not.toHaveAttribute("data-paused");
    expect(await running()).toEqual([]);
  });

  test("without JavaScript the field is drawn and nothing is armed", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("aria-hidden", "true");
    await expect(ambient(page)).not.toHaveAttribute("data-armed");
    expect(
      await page
        .locator("[data-testid=ambient-field] .ambient-stars")
        .first()
        .evaluate((e) => getComputedStyle(e).backgroundImage),
    ).toContain("radial-gradient");
    await context.close();
  });

  test("the page listens for the motion preference once, and observes each moving scene once", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { mq: number; watched: Record<string, Set<unknown>> };
      w.mq = 0;
      w.watched = {
        ambient: new Set(),
        session: new Set(),
        sections: new Set(),
        playground: new Set(),
      };
      const add = MediaQueryList.prototype.addEventListener;
      MediaQueryList.prototype.addEventListener = function (
        this: MediaQueryList,
        ...a: Parameters<typeof add>
      ) {
        if (a[0] === "change" && this.media.includes("reduced-motion")) w.mq++;
        return add.apply(this, a);
      };
      const observe = IntersectionObserver.prototype.observe;
      IntersectionObserver.prototype.observe = function (this: IntersectionObserver, el: Element) {
        const id = el.getAttribute("data-testid");
        if (id === "ambient-field") w.watched.ambient?.add(this);
        else if (id === "session-replay") w.watched.session?.add(this);
        else if (id === "workflow-playground") w.watched.playground?.add(this);
        else if (el.tagName === "SECTION") w.watched.sections?.add(this);
        return observe.call(this, el);
      };
      // Live observers only: Nuxt's one-shot trigger for a component that hydrates when visible
      // disconnects once it has fired.
      const disconnect = IntersectionObserver.prototype.disconnect;
      IntersectionObserver.prototype.disconnect = function (this: IntersectionObserver) {
        w.watched.session?.delete(this);
        return disconnect.call(this);
      };
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await disclose(page, "session-replay");
    await page.getByTestId("session-replay").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("session-replay")).toBeVisible();
    const counts = await page.evaluate(() => {
      const w = window as unknown as { mq: number; watched: Record<string, Set<unknown>> };
      return {
        mq: w.mq,
        ...Object.fromEntries(Object.entries(w.watched).map(([k, v]) => [k, v.size])),
      };
    });
    // One preference listener for the page; one observer per moving scene; one for every reveal.
    // The playground has its own, once it has hydrated (on visible).
    const { playground, ...rest } = counts as Record<string, number>;
    expect(rest).toEqual({ mq: 1, ambient: 1, session: 1, sections: 1 });
    expect(playground).toBeLessThanOrEqual(1);
  });

  test("with reduced motion at startup it is static: not armed, no animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(ambient(page)).not.toHaveAttribute("data-armed");
    expect(await ambientAnimations(page)).toEqual([]);
  });

  test("a preference changed to reduced motion disarms it for good", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(ambient(page)).not.toHaveAttribute("data-armed");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(200);
    await expect(ambient(page)).not.toHaveAttribute("data-armed");
  });

  test("it pauses off screen and while the page is hidden", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(ambient(page)).toHaveAttribute("data-paused", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(ambient(page)).not.toHaveAttribute("data-paused");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(ambient(page)).toHaveAttribute("data-paused", "");
  });

  test("without IntersectionObserver it stays static", async ({ page }) => {
    await page.addInitScript(() => {
      // @ts-expect-error simulate an unsupported browser
      delete window.IntersectionObserver;
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(ambient(page)).not.toHaveAttribute("data-armed");
  });
});

// The six chapters in order (#203), each anchor the page had before still on the page.
test("chapters read in order: the work, connected agents, the workflow, Studio, governance and evidence, start", async ({
  page,
}) => {
  await page.goto("/");
  const ids = [
    "session",
    "connected-agents",
    "artifacts",
    "knowledge",
    "workflow",
    "ledger",
    "studio",
    "policy-review",
    "governance",
    "validation",
    "proof",
    "measured",
    "start",
  ];
  const tops = await page.evaluate(
    (list) =>
      list.map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? Number.NaN),
    ids,
  );
  for (const t of tops) expect(Number.isNaN(t)).toBe(false);
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  await expect(page.locator("main h2")).toHaveText([
    "The work itself, not a promise.",
    "Different agents. One engineering context.",
    "Step through real runs.",
    "An optional window on the same work.",
    "Rules your agents can't talk their way past.",
    "Your repository. Your agents. Your rules.",
  ]);
  await page.getByRole("link", { name: "Watch it work" }).click();
  await expect(page.getByTestId("media-studio-tour")).toBeInViewport();
});

const session = (page: Page) => page.getByTestId("session-replay");
/** Open the native disclosure a visual sits in, if any, as a reader would (#203). */
const disclose = (page: Page, id: string) =>
  page.getByTestId(id).evaluate((el) => {
    const d = el.closest("details");
    if (d) d.open = true;
  });
/**
 * Bring a chapter's interactive visual on screen: it hydrates when visible (hydrate-on-visible),
 * and its controls are disabled until then, as a reader scrolling to it would find them. A visual
 * behind a disclosure is opened first.
 */
const reach = async (page: Page, id: string, control: string) => {
  await disclose(page, id);
  await page.getByTestId(id).scrollIntoViewIfNeeded();
  await expect(page.getByTestId(control)).toBeEnabled();
};

test.describe("recorded session", () => {
  test("scenes are chosen by click or arrow keys; each names its recorded transcript", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "session-replay", "session-play");
    await expect(page.getByTestId("session-tab-context")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("session-frame")).toContainText("comforge knowledge search");
    await page.getByTestId("session-tab-blocked").click();
    await expect(page.getByTestId("session-frame")).toContainText("BLOCK [new] agent/allow-broad");
    await expect(page.getByTestId("session-frame")).toContainText("[exit 1]");
    await expect(
      session(page).getByRole("link", { name: "This scene's full transcript" }),
    ).toHaveAttribute("href", "/docs/demos/security-blocked-regression");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("session-tab-corrected")).toBeFocused();
    await expect(page.getByTestId("session-frame")).toContainText('"status": "PASS"');
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("session-frame")).toContainText("pullRequest: 101");
    await expect(session(page)).toContainText("not a simulation");
  });

  test("nothing plays until asked; play prints line by line, pause holds, the end never replays", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await disclose(page, "session-replay");
    await session(page).scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
    await expect(session(page)).toHaveAttribute("data-playing", "false");
    await page.getByTestId("session-play").click();
    await expect(session(page)).toHaveAttribute("data-playing", "true");
    const lines = () => page.getByTestId("session-frame").locator("pre > span").count();
    const early = await lines();
    await page.waitForTimeout(1500);
    expect(await lines()).toBeGreaterThan(early);
    await page.getByTestId("session-play").click(); // pause
    await expect(session(page)).toHaveAttribute("data-playing", "false");
    const held = await lines();
    await page.waitForTimeout(1200);
    expect(await lines()).toBe(held);
    expect(
      await page.evaluate(
        () =>
          document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity)
            .length,
      ),
    ).toBe(0);
  });

  test("playback stops when the session leaves the viewport", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await disclose(page, "session-replay");
    await session(page).scrollIntoViewIfNeeded();
    await page.getByTestId("session-play").click();
    await expect(session(page)).toHaveAttribute("data-playing", "true");
    await page.getByTestId("proof-figures").scrollIntoViewIfNeeded();
    await expect(session(page)).toHaveAttribute("data-playing", "false");
  });

  test("with reduced motion, play settles on the last scene with every line shown", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "session-replay", "session-play");
    await page.getByTestId("session-play").click();
    await expect(session(page)).toHaveAttribute("data-playing", "false");
    await expect(page.getByTestId("session-tab-delivered")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("session-frame")).toContainText("pullRequest: 101");
  });
});

test.describe("governance gate", () => {
  test("each operation states its verdict, what decides it and where it holds", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("operation-gate").scrollIntoViewIfNeeded();
    await expect(page.getByRole("radio", { name: /Merge its own/ })).toBeEnabled();
    const gate = page.getByTestId("operation-gate");
    await expect(page.getByTestId("gate-verdict")).toHaveText("Blocked");
    await expect(gate).toContainText("deny (git-push), before the command runs");
    await expect(gate).toContainText("does not contain an agent");
    await page.getByTestId("gate-permissions").click();
    await expect(gate).toContainText("3 blocking findings; publish refused (validation-failed)");
    await expect(gate).toContainText("from base");
    await page.getByTestId("gate-publish").click();
    await expect(page.getByTestId("gate-verdict")).toHaveText("Allowed");
    await expect(gate).toContainText("never a merge, release or deploy");
    // Keyboard: the options are one radio group.
    await page.getByRole("radio", { name: /Publish the exact commit/ }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("gate-verdict")).toHaveText("Advisory");
    await expect(gate).toContainText("it never authorizes or blocks");
  });
});

test.describe("delivery, proof and setup", () => {
  test("delivery is one recorded run: the commit verified is the commit the pull request was opened for", async ({
    page,
  }) => {
    // On /workflows since #203; the homepage's playground replays the same run.
    await page.goto("/workflows");
    const trail = page.getByTestId("delivery-trail");
    await expect(trail).toContainText("issue #100");
    await expect(trail).toContainText("verify PASS");
    await expect(trail).toContainText("commit 619c70a");
    // The change is the lines the recorded commit added, not a drawing of a diff.
    await expect(trail).toContainText("+ widget:");
    await expect(trail).toContainText("Makefile · agent/acme-101");
    await expect(trail).toContainText("test exit 0");
    await expect(trail).toContainText("for 619c70a only");
    await expect(trail).toContainText("a person merges");
  });

  test("each oversized figure fits its own column at every width, whatever the font's metrics", async ({
    page,
  }) => {
    for (const width of [360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const spare = await page.getByTestId("proof-figures").evaluate((dl) =>
        [...dl.querySelectorAll("dd.figure")].map((dd) => {
          const range = document.createRange();
          range.selectNodeContents(dd);
          // Room left in the cell, as a share of the text's width: a wider font must still fit.
          return (
            (dd.getBoundingClientRect().width - range.getBoundingClientRect().width) /
            range.getBoundingClientRect().width
          );
        }),
      );
      for (const s of spare) expect(s, `${width} px`).toBeGreaterThan(0.08);
    }
  });

  test("proof states its comparator, sample and status beside the figures, and links the negative result", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("proof-figures").locator("dt")).toHaveText([
      "Tokens",
      "Elapsed time",
      "Cost",
      "Blind quality (1–5)",
    ]);
    const method = page.getByTestId("proof-method");
    await method.locator("summary").click();
    await expect(method).toContainText("against vanilla");
    await expect(method).toContainText("accepted Claude Code");
    await expect(method).toContainText("No significance is claimed");
    await expect(
      page.getByRole("link", { name: "The campaign that found no saving" }),
    ).toHaveAttribute("href", "/docs/benchmarks/e2e-001-diagnosis");
  });

  test("the setup prompt follows the chosen agent, copies, and opens /start with that choice", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-setup", "setup-copy");
    const setup = page.getByTestId("agent-setup");
    await setup.getByText("Codex", { exact: true }).click();
    await page.getByTestId("setup-copy").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Coding agent: Codex");
    expect(copied).toContain("https://comforge.dev/docs/getting-started/onboarding");
    await expect(page.getByTestId("setup-customize")).toHaveAttribute(
      "href",
      /\/start\?.*agent=codex/,
    );
    await page.getByTestId("setup-customize").click();
    await expect(page).toHaveURL(/\/start\?.*agent=codex/);
  });

  test("a remote host is a choice: its prompt names the host's prerequisites, asks for no credential, and travels to /start", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-setup", "setup-copy");
    await page.getByTestId("setup-connection").getByText("Also a remote MCP host").click();
    await page.getByTestId("setup-copy").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(
      "Remote MCP host (chosen by the owner): prepare it, but do not deploy",
    );
    expect(copied).toContain("https://comforge.dev/docs/recipes/17-remote-http-mcp");
    expect(copied).toContain("Start every principal read-only");
    expect(copied).toContain("never pasted into a prompt");
    expect(copied).toContain("Never create, request, paste or store a credential");
    await expect(page.getByTestId("setup-customize")).toHaveAttribute("href", /connection=remote/);
    await page.getByTestId("setup-customize").click();
    await expect(page).toHaveURL(/\/start\?.*connection=remote/);
    await expect(
      page.getByTestId("opt-connection").getByRole("radio", { name: /Also a remote MCP host/ }),
    ).toBeChecked();
  });
});

const relay = (page: Page) => page.getByTestId("agent-relay");
test.describe("connected agents", () => {
  test("what agents share is a map: each record links to the chapter that shows it, and what stays per client is said", async ({
    page,
  }) => {
    await page.goto("/");
    const map = page.getByRole("navigation", { name: "What agents share through your repository" });
    await expect(map.getByRole("link", { name: /^Decisions/ })).toHaveAttribute(
      "href",
      "#knowledge",
    );
    await expect(map.getByRole("link", { name: /^Policies/ })).toHaveAttribute(
      "href",
      "#governance",
    );
    await expect(map.getByRole("link", { name: /^Specifications and files/ })).toHaveAttribute(
      "href",
      "#artifacts",
    );
    await expect(map.getByRole("link", { name: /^Evidence/ })).toHaveAttribute("href", "#workflow");
    // Roles, not runners: three roles, the builders' faces neutral (a map, not activity).
    await expect(map.getByRole("list", { name: "Roles" }).getByRole("listitem")).toHaveCount(3);
    await expect(map.locator(".agent-avatar[data-active]")).toHaveCount(0);
    await expect(map.getByTestId("per-client")).toContainText(
      "Nothing shares a secret or passes an authorization",
    );
    await map.getByRole("link", { name: /^Decisions/ }).click();
    await expect(page.locator("#knowledge")).toBeInViewport();
  });

  test("the chapter says MCP, labels how far each client was verified, and which path each takes", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const chapter = page.locator("#connected-agents");
    await expect(chapter.locator(".eyebrow")).toContainText("MCP");
    await reach(page, "client-paths", "client-chatgpt");
    await expect(page.getByTestId("client-chatgpt")).toContainText("verified: deployed host");
    await expect(page.getByTestId("client-codex")).toContainText("verified: live sessions");
    await expect(page.getByTestId("client-host")).toContainText("verified: SDK client");
    // An untested client is named as untested: writing a configuration is not support.
    await expect(page.getByTestId("client-cursor")).toContainText("verified: untested");
    // ChatGPT: the MCP host only, never the local CLI; its limits named.
    await page.getByTestId("client-chatgpt").click();
    await expect(page.getByTestId("lane-local")).not.toHaveAttribute("data-on");
    await expect(page.getByTestId("lane-local")).toContainText("not used");
    await expect(page.getByTestId("lane-read")).toHaveAttribute("data-on", "");
    await expect(page.getByTestId("lane-write")).toContainText("if granted");
    await expect(page.getByTestId("client-detail")).toContainText(
      "images dropped, links not fetched",
    );
    // Arrow keys move the choice; a coding agent takes the local CLI and hook.
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("client-claude-code")).toBeFocused();
    await expect(page.getByTestId("lane-local")).toHaveAttribute("data-on", "");
    await expect(page.getByTestId("lane-local")).toContainText("Claude Code's path");
    await expect(page.getByTestId("lane-write")).toContainText("not used");
  });

  test("the handoff is one recorded run: a picture first, who acted and how, bound to one commit, evidence on request", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-relay", "relay-play");
    const frame = page.getByTestId("relay-frame");
    const stage = page.getByTestId("relay-stage");
    const evidence = page.getByTestId("relay-evidence");
    await expect(page.getByTestId("relay-status")).toHaveText(""); // nothing announced on load
    // The picture first: the planning client's packet on its own path into the repository.
    await expect(stage).toHaveAttribute("data-link", "a");
    await expect(stage.locator(".parcel")).toHaveText("specification");
    await expect(stage).toContainText("Your repository on GitHub");
    await expect(stage.locator(".packet[data-bound]")).toHaveCount(1);
    await expect(frame).toContainText(
      "planning client · MCP · principal planner · read-only, publisher",
    );
    await expect(page.getByTestId("relay-decision")).toHaveText(
      "Allowed: planner holds publisher.",
    );
    // No nested scrolling in the default story, and the transcript is behind the disclosure.
    expect(await frame.evaluate((n) => getComputedStyle(n).overflowY)).toBe("visible");
    await expect(evidence.locator("section").first()).toBeHidden();
    await page.getByTestId("relay-tab-build").click();
    await expect(stage).toHaveAttribute("data-link", "b");
    await expect(stage).toHaveAttribute("data-dir", "out");
    await expect(frame).toContainText("CLI, local checkout · no principal");
    await expect(page.getByTestId("relay-decision")).toContainText(
      "no host principal can run this",
    );
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("relay-tab-verify")).toBeFocused();
    const commit = (await page.getByTestId("relay-packet").textContent())?.match(
      /[0-9a-f]{12}/,
    )?.[0];
    expect(commit).toBeTruthy();
    await page.keyboard.press("End");
    await expect(page.getByTestId("relay-tab-review")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("relay-packet")).toContainText(commit as string);
    // Every path ends at the repository: the review travels the review client's own link.
    await expect(stage).toHaveAttribute("data-link", "c");
    await expect(stage.locator(".packet[data-bound]")).toHaveCount(4);
    await expect(page.getByTestId("relay-refused")).toContainText(
      "reader → comforge_publish_review: refused",
    );
    await expect(page.getByTestId("relay-status")).toContainText("Stage 5 of 5: Review");
    // The recorded commands and output, the refusal and the fixture's limits: one disclosure,
    // opened from the keyboard.
    await evidence.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(evidence).toContainText("comforge_publish_specification");
    await expect(evidence).toContainText(
      "comforge_publish_review: advisory review of #101: created",
    );
    await expect(evidence.getByRole("link", { name: "The transcript" })).toHaveAttribute(
      "href",
      "/docs/demos/connected-agents",
    );
    await expect(evidence).toContainText("not hosted models");
    // Switching agents mid-task, as recorded, with the trial's contamination stated.
    const switched = page.getByTestId("switched");
    await expect(switched).toContainText("Codex continued from “continue DEMO-001” alone");
    await expect(switched).toContainText("Codex also read a stray local draft");
    // The repository case says what it did not record.
    await expect(page.getByTestId("repository-case")).toContainText(
      "No connected review was recorded",
    );
    await expect(page.getByTestId("repository-case")).toContainText("not the merged");
  });

  test("the promise is stated with its limits: continuity in the proof, portability in adoption", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#proof")).toContainText("another found no saving");
    await expect(page.getByTestId("proof-method")).toContainText("No significance is claimed");
    const portable = page.getByTestId("portable");
    await expect(portable).toContainText("decisions are Markdown in your repository");
    await expect(
      portable.getByRole("link", { name: "Adopt work already under way" }),
    ).toHaveAttribute("href", "/docs/demos/adopt-existing-work");
  });

  test("nothing plays until asked; play advances, pause holds, leaving the screen stops it", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-relay", "relay-play");
    await page.waitForTimeout(1200);
    await expect(relay(page)).toHaveAttribute("data-playing", "false");
    await expect(relay(page)).toHaveAttribute("data-stage", "0");
    await page.getByTestId("relay-play").click();
    await expect(relay(page)).toHaveAttribute("data-playing", "true");
    await expect(relay(page)).toHaveAttribute("data-stage", "1", { timeout: 6000 });
    await page.getByTestId("relay-play").click(); // pause
    await expect(relay(page)).toHaveAttribute("data-playing", "false");
    await page.waitForTimeout(3600);
    await expect(relay(page)).toHaveAttribute("data-stage", "1");
    await page.getByTestId("relay-play").click();
    await expect(relay(page)).toHaveAttribute("data-playing", "true");
    await page.getByTestId("proof-figures").scrollIntoViewIfNeeded();
    await expect(relay(page)).toHaveAttribute("data-playing", "false");
  });

  test("with reduced motion, play settles on the last stage", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-relay", "relay-play");
    await page.getByTestId("relay-play").click();
    await expect(relay(page)).toHaveAttribute("data-playing", "false");
    await expect(page.getByTestId("relay-tab-review")).toHaveAttribute("aria-selected", "true");
  });

  test("the visual grammar carries through the chapters: packets, the grid, and the signal only with words", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    for (const id of ["connected-agents", "knowledge", "governance"])
      expect(await page.locator(`#${id} .packet`).count(), id).toBeGreaterThan(0);
    await expect(page.locator("#connected-agents")).toHaveClass(/grid-band/);
    // The playground's rail: the reached stages carry the signal with a heavier mark, the current
    // one its words.
    await reach(page, "workflow-playground", "workflow-next");
    await page.getByTestId("workflow-next").click();
    await expect(page.getByTestId("playground-rail").locator("[data-reached]")).toHaveCount(2);
    await expect(
      page.getByTestId("playground-rail").locator('[aria-current="step"]'),
    ).toContainText("Start");
    await reach(page, "client-paths", "client-chatgpt");
    // A live lane is never colour alone: it names whose path it is.
    for (const lane of await page.locator("[data-testid^=lane-][data-on]").all())
      await expect(lane).toContainText("'s path");
  });
});

test.describe("validation demo", () => {
  const open = async (page: Page) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("validation-try").click();
    const demo = page.getByTestId("validation-demo");
    await demo.scrollIntoViewIfNeeded();
    return demo;
  };
  test("opens on request and demonstrates every published language, Go like the others", async ({
    page,
  }) => {
    const demo = await open(page);
    await demo.getByRole("radio", { name: /^Go/ }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("pass");
    await demo.getByRole("radio", { name: "Forbidden dependency" }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("fail");
    await expect(demo).toContainText("exit 1");
    await expect(demo).toContainText("example.com/widgets/internal/storage");
    await demo.getByRole("radio", { name: "Incomplete coverage" }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("incomplete");
    await expect(demo).toContainText("exit 4");
  });

  test("keyboard selection shows the finding and the exit status; announced only on change", async ({
    page,
  }) => {
    const demo = await open(page);
    await expect(page.getByTestId("validation-announcement")).toHaveText("");
    await demo.getByRole("radio", { name: "Allowed import" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("validation-outcome")).toHaveText("fail");
    await expect(demo).toContainText("error layer-dependencies:1");
    await expect(page.getByTestId("validation-announcement")).toHaveText(
      "typescript forbidden: fail, exit 1",
    );
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("every chapter reads in full: all four scenes, the verdicts, the trail, the proof", async ({
    page,
  }) => {
    await page.goto("/");
    const frame = page.getByTestId("session-frame");
    for (const text of [
      "comforge knowledge search",
      "BLOCK [new] agent/deny-removed",
      '"status": "PASS"',
      "pullRequest: 101",
    ])
      await expect(frame).toContainText(text);
    await expect(page.getByTestId("context-provenance")).toContainText(
      "docs/decisions/0004-price-cache.md:9–14",
    );
    await expect(page.getByTestId("operation-gate")).toContainText("Merge its own pull request");
    await expect(page.getByTestId("validation-verdicts")).toContainText("exit 4");
    await expect(page.getByTestId("workflow-playground")).toContainText("Step 1 of 6: Specify");
    await expect(page.getByTestId("media-transcript")).toContainText("Approve one launch");
    // The handoff: the first stage drawn and described, and every stage in the evidence.
    await expect(page.getByTestId("relay-stage")).toContainText("Planning client");
    await expect(page.getByTestId("relay-frame")).toContainText("Publish the specification");
    // Without JavaScript: the five stages are named, the repository's records show every bound
    // value, and the evidence keeps the refusal, the fixture's limits and the full transcript's link.
    for (const stage of ["Plan", "Build", "Verify", "Deliver", "Review"])
      await expect(page.getByTestId(`relay-tab-${stage.toLowerCase()}`)).toContainText(stage);
    await expect(page.getByTestId("relay-stage").locator(".packet")).toHaveCount(4);
    const evidence = page.getByTestId("relay-evidence");
    await expect(evidence).toContainText("reader → comforge_publish_review: refused");
    await expect(evidence).toContainText("not hosted models");
    await expect(evidence.locator("a")).toHaveAttribute("href", "/docs/demos/connected-agents");
    await expect(page.getByTestId("client-paths")).toContainText("verified: deployed host");
    await expect(page.getByTestId("repository-case")).toContainText(
      "No connected review was recorded",
    );
    await expect(
      page
        .getByRole("navigation", { name: "What agents share through your repository" })
        .getByRole("link"),
    ).toHaveCount(4);
    await expect(page.getByTestId("proof-method")).toContainText("No significance is claimed");
    await expect(page.locator(".reveal-armed")).toHaveCount(0);
  });
});

test("every chapter passes axe in both themes, after the session and the gate were used", async ({
  page,
}) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "session-replay", "session-play");
    await page.getByTestId("session-tab-blocked").click();
    await page.getByTestId("operation-gate").scrollIntoViewIfNeeded();
    await expect(page.getByRole("radio", { name: /Merge its own/ })).toBeEnabled();
    await page.getByTestId("gate-advisory").click();
    await reach(page, "client-paths", "client-chatgpt");
    await page.getByTestId("client-chatgpt").click();
    await reach(page, "agent-relay", "relay-play");
    await page.getByTestId("relay-tab-review").click();
    await reach(page, "agent-setup", "setup-copy");
    await reach(page, "workflow-playground", "workflow-next");
    await page.getByRole("button", { name: "Policy violation" }).click();
    await page.getByTestId("workflow-next").click();
    await page.getByTestId("media-transcript").locator("summary").click();
    await page.getByTestId("validation-try").click();
    await page.getByTestId("validation-demo").waitFor();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`),
      scheme,
    ).toEqual([]);
  }
});
