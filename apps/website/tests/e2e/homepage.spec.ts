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

  test("the hero shows the claim, the three ways in, what no lock-in means and the scene in the first screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /Your agents\. Your knowledge\.\s*Your software factory\./,
    );
    // Beside its scene the headline is large, not the whole screen: 56–80 px on a desktop.
    const size = await page
      .locator("h1")
      .evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
    expect(size).toBeGreaterThanOrEqual(56);
    expect(size).toBeLessThanOrEqual(80);
    for (const name of ["Get started", "See the factory in action", "CLI", "MCP server"])
      await expect(page.getByRole("link", { name, exact: true }).first()).toBeInViewport();
    await expect(page.getByRole("link", { name: "Studio, optional preview" })).toHaveAttribute(
      "href",
      "/desktop",
    );
    // What enforces, and who merges.
    await expect(page.getByTestId("hero-control")).toHaveText(
      "Build with agents. Verify what ships. You review and merge.",
    );
    await expect(page.getByTestId("hero-control")).toBeInViewport();
    // No lock-in is qualified where it is said.
    const qualifier = page.getByTestId("hero-qualifier");
    await expect(qualifier).toBeInViewport();
    await expect(qualifier).toContainText("one agent or provider");
    await expect(qualifier).toContainText("Not zero migration cost, not universal compatibility");
    // The repository and what it keeps, whole in the first screen, and no picture to wait for.
    const scene = page.getByTestId("context-scene");
    await expect(scene).toBeInViewport({ ratio: 1 });
    for (const kept of ["Decisions", "Policies", "Specifications", "Evidence"])
      await expect(scene.getByRole("link", { name: kept })).toBeVisible();
    expect(await page.locator("section[aria-labelledby=hero-title] img").count()).toBe(0);
    await expect(page.locator("section[aria-labelledby=hero-title]")).not.toContainText(
      "npm install",
    );
    // Each client with how far it was verified: an untested one is said to be untested.
    const clients = page.getByTestId("hero-clients");
    await expect(clients).toContainText("Cursor untested");
    await expect(clients).toContainText("Claude Code registration");
    await expect(page.getByTestId("pillars").getByRole("listitem")).toHaveCount(4);
  });

  test("on the smallest phones the claim, both actions and a whole step are in the first screen", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, height] of [
      [320, 568],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      const scene = page.getByTestId("context-scene");
      await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
      for (const name of ["Get started", "See the factory in action"])
        await expect(page.getByRole("link", { name, exact: true }).first()).toBeInViewport({
          ratio: 1,
        });
      await expect(scene.locator(".stage-box")).toBeInViewport({ ratio: 1 });
      await expect(scene.getByRole("tab", { name: "Blocked" })).toBeEnabled();
      for (const name of ["Build", "Blocked", "Revise"]) {
        await scene.getByRole("tab", { name }).click();
        for (const part of await scene
          .locator(".stage-names > [data-here], .stage-names > b")
          .all())
          await expect(part).toBeInViewport({ ratio: 1 });
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
      for (const tab of await scene.getByRole("tab").all()) {
        const box = await tab.boundingBox();
        expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test("with text at twice its size nothing in the scene is cut, covered or too small to press", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, size] of [
      [320, 150],
      [320, 200],
      [390, 200],
      [768, 200],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const scene = page.getByTestId("context-scene");
      await expect(scene.getByRole("tab", { name: "Blocked" })).toBeEnabled();
      await page.addStyleTag({ content: `html { font-size: ${size}% }` });
      for (const name of ["Blocked", "Verify"]) {
        await scene.getByRole("tab", { name }).click();
        const faults = await scene.evaluate((root) => {
          const card = root.getBoundingClientRect();
          return [
            ...root.querySelectorAll<HTMLElement>(
              "[role=tab], .context-kept, .world-stop, .stage-names > [data-here], .stage-names > b, .stage-text, [data-testid=scene-play]",
            ),
          ].flatMap((e) => {
            const b = e.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(e);
            const words = range.getBoundingClientRect();
            const out: string[] = [];
            if (b.right > card.right + 1 || b.left < card.left - 1) out.push("outside the card");
            if (words.right > b.right + 1 || words.left < b.left - 1)
              out.push("words outside their place");
            if (
              e.matches("[role=tab], [data-testid=scene-play]") &&
              Math.min(b.width, b.height) < 44
            )
              out.push("too small");
            return out.map((o) => `${e.textContent?.trim()}: ${o}`);
          });
        });
        // The names in the drawing's order, whichever way they are laid out.
        const names = await scene
          .locator(".stage-names > [data-here]")
          .evaluateAll((all) =>
            all.map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.left]),
          );
        for (let i = 1; i < names.length; i++) {
          const [top0, left0] = names[i - 1] as [number, number];
          const [top1, left1] = names[i] as [number, number];
          if (size === 200 && width === 320) expect(top1).toBeGreaterThan(top0);
          else if (top1 === top0) expect(left1).toBeGreaterThan(left0);
        }
        expect([width, name, faults]).toEqual([width, name, []]);
        // Where a line holds a word or two, the recorded line is whole rather than cut.
        if (size === 200 && width === 320)
          expect(
            await scene.locator(".scene-line code").evaluate((c) => c.scrollWidth - c.clientWidth),
          ).toBeLessThanOrEqual(0);
      }
    }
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
      const h2 = await px("#connected-title");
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
    await page.getByRole("link", { name: "See the factory in action" }).focus();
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
    // Its own code comes when it is seen: the count is read once its controls are live, because until then
    // the framework's one-shot observer is the one that is counted.
    await expect(page.getByTestId("session-play")).toBeEnabled();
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

// The chapters in order (#203, #227 R3), each anchor the page had before still on the page.
test("chapters read in order: the parts, assurance, adaptability, interoperability, the workflow, governance, evidence, Studio and the work itself, start", async ({
  page,
}) => {
  await page.goto("/");
  const ids = [
    "handoff",
    "factory",
    "capabilities",
    "adaptability",
    "connected-agents",
    "artifacts",
    "knowledge",
    "workflow",
    "ledger",
    "governance",
    "validation",
    "proof",
    "measured",
    "studio",
    "policy-review",
    "session",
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
    "What a factory is made of.",
    "Five questions, five kinds of evidence.",
    "Compose your own factory.",
    "Different agents. One engineering context.",
    "Change the harness. Keep the knowledge.",
    "Step through real runs.",
    "Rules your agents can't talk their way past.",
    "Evidence over promises.",
    "An optional window on the same work.",
    "Your repository. Your agents. Your rules.",
  ]);
  await page.goto("/#session");
  await expect(page.getByTestId("media-studio-tour")).toBeInViewport();
});

// The hero's scene (#227, R3): recorded steps as handoffs, played only by the reader.
test.describe("the handoff scene", () => {
  const scene = (page: Page) => page.getByTestId("context-scene");
  const live = async (page: Page) =>
    expect(scene(page).getByRole("tab", { name: "Build" })).toBeEnabled();
  const stage = (page: Page) => page.getByTestId("stage");
  /** The step chosen, watched for its frames: the pictures drawn, and where the thing was in each. */
  const watch = (page: Page, name: string) =>
    scene(page).evaluate(
      (root, tab) =>
        new Promise<{ pictures: number; places: number[] }>((done) => {
          const drawn = new Set<string>();
          const places: number[] = [];
          const until = performance.now() + 1_900;
          const look = () => {
            drawn.add(root.querySelector(".stage svg")?.innerHTML ?? "");
            places.push(Number(root.querySelector("[data-testid=stage] .i14")?.getAttribute("x")));
            if (performance.now() < until) requestAnimationFrame(look);
            else done({ pictures: drawn.size, places });
          };
          for (const b of root.querySelectorAll<HTMLElement>("[role=tab]"))
            if (b.textContent === tab) b.click();
          requestAnimationFrame(look);
        }),
      name,
    );
  const rest = (page: Page) => expect(stage(page)).not.toHaveAttribute("data-moving");
  /** Left and right edge of the thing, and the left edge of its boundary, in px from the drawing's left. */
  const edges = (page: Page) =>
    stage(page).evaluate((s) => {
      const x = s.getBoundingClientRect();
      const of = (e: Element | null | undefined) => e?.getBoundingClientRect();
      // The token's outline, the bar of a boundary (tall and thin), its label, and what is under them.
      const token = of(s.querySelector(".i14"));
      const bar = of(
        [...s.querySelectorAll("rect")].find((r) => r.getAttribute("height") === "112"),
      );
      const label = of(s.querySelector(".world-stop"));
      return {
        width: x.width,
        left: (token?.left ?? 0) - x.left,
        right: (token?.right ?? 0) - x.left,
        stop: bar ? bar.left - x.left : null,
        stopEnd: label ? label.right - x.left : 0,
        texts: [...s.querySelectorAll(".stage-names > [data-here], .stage-names > b")]
          .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
          .map((e) => {
            const b = e.getBoundingClientRect();
            return [
              b.left - x.left,
              b.right - x.left,
              (e as HTMLElement).scrollWidth <= b.width + 1,
            ];
          }) as [number, number, boolean][],
      };
    });

  test("is a whole step on load, moves nothing, and names its record", async ({ page }) => {
    await page.goto("/");
    await live(page);
    await expect(scene(page)).toHaveAttribute("data-scene", "build");
    await expect(page.getByTestId("scene-origin")).toHaveText("Recorded CLI run: assurance-loop");
    await expect(scene(page).locator("code").first()).toContainText(
      "the digest that was published",
    );
    const still = await stage(page).innerHTML();
    await page.waitForTimeout(700);
    expect(await stage(page).innerHTML()).toBe(still);
    // With its receiver, on the right half.
    const at = await edges(page);
    expect(at.right).toBeGreaterThan(at.width * 0.68);
  });

  test("a commit that fails stops at the checks, and what they found goes back to the same agent", async ({
    page,
  }) => {
    await page.goto("/");
    await live(page);
    const blocked = await watch(page, "Blocked");
    expect(blocked.pictures).toBeGreaterThan(3);
    await rest(page);
    await expect(scene(page).locator(".world-stop")).toHaveText("3 blocking");
    await expect(scene(page).locator(".stage-names [data-here]")).toHaveText([
      "Coding agent",
      "Repository checks",
    ]);
    await expect(scene(page)).toContainText("Comforge refuses to publish it.");
    // The agent that made it is the one that gets it back: the same element, in the same place.
    const agent = await stage(page).locator("[data-part=coder]").elementHandle();
    const back = await watch(page, "Revise");
    expect(await agent?.evaluate((e) => e.isConnected && e.getAttribute("data-part"))).toBe(
      "coder",
    );
    // From the right to the left, and only that way.
    expect(back.places[0]).toBeGreaterThan((back.places.at(-1) as number) + 60);
    expect([...back.places].sort((a, b) => b - a)).toEqual(back.places);
    await scene(page).getByRole("tab", { name: "Deliver" }).click();
    await expect(scene(page)).toContainText("You review and merge. Comforge never merges.");
    // No tick on a pull request that waits.
    await rest(page);
    await expect(stage(page).locator(".i8, .i9")).toHaveCount(0);
    // Nothing is left between the figures: neither a line nor the wake of what passed.
    await expect(stage(page).locator("[data-part=wake]")).toHaveCount(0);
    // The step that is there can be played again.
    expect((await watch(page, "Deliver")).pictures).toBeGreaterThan(3);
  });

  test("what was stopped never touches its boundary, and the repository stays where it is, at every width", async ({
    page,
  }) => {
    // Where things rest: the still pictures, which are what a movement ends in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [320, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await live(page);
      await scene(page).scrollIntoViewIfNeeded();
      const kept = () =>
        scene(page).evaluate(
          (s) =>
            (s.querySelector(".stage-ground")?.getBoundingClientRect().top ?? 0) -
            s.getBoundingClientRect().top,
        );
      const ground = await kept();
      for (const name of ["Plan", "Blocked", "Revise", "Verify", "Deliver", "Build"]) {
        await scene(page).getByRole("tab", { name }).click();
        await rest(page);
        const e = await edges(page);
        expect([width, name, e.left >= 0 && e.right <= e.width]).toEqual([width, name, true]);
        // Names and label: beside each other, none cut.
        for (const [k, t] of e.texts.entries()) {
          expect([width, name, k, t[2], t[0] >= -1 && t[1] <= e.width + 1]).toEqual([
            width,
            name,
            k,
            true,
            true,
          ]);
          if (k > 0) expect(t[0]).toBeGreaterThanOrEqual((e.texts[k - 1]?.[1] ?? 0) - 1);
        }
        if (e.stop !== null) {
          expect(e.right, `${width} ${name}`).toBeLessThan(e.stop);
          expect(e.stopEnd, `${width} ${name}`).toBeLessThanOrEqual(e.width);
        }
        expect(Math.abs((await kept()) - ground), `${width} ${name}`).toBeLessThan(1);
      }
    }
  });

  test("its steps are tabs by keyboard, and a choice is said once", async ({ page }) => {
    await page.goto("/");
    await live(page);
    await scene(page).getByRole("tab", { name: "Build" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(scene(page).getByRole("tab", { name: "Blocked" })).toBeFocused();
    await expect(scene(page).getByRole("status")).toContainText(
      "Blocked. Coding agent to Repository checks: One commit. Stopped there: 3 blocking.",
    );
    await page.keyboard.press("End");
    await expect(scene(page).getByRole("tab", { name: "Deliver" })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(scene(page)).toHaveAttribute("data-scene", "plan");
  });

  test("plays from the hero's action, once, to the last step; a choice or leaving the screen stops it", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await live(page);
    await page.getByRole("link", { name: "See the factory in action" }).click();
    const play = page.getByTestId("scene-play");
    await expect(play).toHaveAttribute("aria-label", "Pause");
    await expect(scene(page)).toHaveAttribute("data-scene", "plan");
    await expect(scene(page)).toHaveAttribute("data-scene", "build", { timeout: 8_000 });
    await scene(page).getByRole("tab", { name: "Verify" }).click();
    await expect(play).toHaveAttribute("aria-label", /^Play/);
    await page.waitForTimeout(3_600);
    await expect(scene(page)).toHaveAttribute("data-scene", "verify");
    // The last step can be stopped too, as long as it moves.
    await scene(page).getByRole("tab", { name: "Plan" }).click();
    // Off screen it stops, and does not catch up on return.
    await play.click();
    await expect(scene(page)).toHaveAttribute("data-scene", "plan");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(play).toHaveAttribute("aria-label", /^Play/);
    await page.waitForTimeout(3_600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(scene(page)).toHaveAttribute("data-scene", "plan");
    await rest(page);
  });

  test("a choice in the middle of a movement ends it where it ends, and only the new one is drawn", async ({
    page,
  }) => {
    await page.goto("/");
    await live(page);
    // It ends on a step whose picture differs in every frame, so a frozen movement would show.
    for (const name of ["Blocked", "Revise", "Deliver", "Plan", "Verify"]) {
      await scene(page).getByRole("tab", { name }).click();
      await page.waitForTimeout(90);
    }
    await rest(page);
    const picture = () =>
      stage(page).evaluate((s) =>
        [...s.querySelectorAll("rect")].map((r) =>
          [...r.attributes]
            .map((a) => `${a.name}=${a.value}`)
            .sort()
            .join(" "),
        ),
      );
    const after = await picture();
    // The same picture as when nothing was interrupted.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await scene(page).getByRole("tab", { name: "Plan" }).click();
    await scene(page).getByRole("tab", { name: "Verify" }).click();
    expect(await picture()).toEqual(after);
  });

  test("Pause holds the pose and goes on from it, Stop lets the step come to rest, and a return plays nothing", async ({
    page,
  }) => {
    await page.goto("/");
    await live(page);
    await scene(page).getByRole("tab", { name: "Plan" }).click();
    await rest(page);
    await page.getByTestId("scene-play").click();
    await expect(stage(page)).toHaveAttribute("data-moving", "true", { timeout: 1_000 });
    // Held in the middle: the same picture for longer than a step is read, and no step follows.
    await page.waitForTimeout(350);
    await page.getByTestId("scene-play").click();
    await expect(page.getByTestId("scene-play")).toHaveAttribute("aria-label", "Go on");
    const held = await stage(page).locator("svg").innerHTML();
    await page.waitForTimeout(3_600);
    await expect(stage(page)).toHaveAttribute("data-moving", "true");
    expect(await stage(page).locator("svg").innerHTML()).toBe(held);
    await page.getByTestId("scene-play").click();
    await expect.poll(() => stage(page).locator("svg").innerHTML()).not.toBe(held);
    // The hero's action goes on from a pause as well.
    await page.getByTestId("scene-play").click();
    await expect(page.getByTestId("scene-play")).toHaveAttribute("aria-label", "Go on");
    await page.getByRole("link", { name: "See the factory in action" }).click();
    await expect(page.getByTestId("scene-play")).toHaveAttribute("aria-label", "Pause");
    // Stopped by keyboard, the step comes to its rest, nothing follows it, and the focus stays in the scene.
    await page.getByTestId("scene-stop").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("scene-play")).toBeFocused();
    await rest(page);
    await page.waitForTimeout(3_600);
    await expect(scene(page)).toHaveAttribute("data-scene", "plan");
    await expect(page.getByTestId("scene-stop")).toHaveCount(0);
    // The hero's action is one press: it is not kept for the next visit.
    await page.getByRole("link", { name: "See the factory in action" }).click();
    await expect(page.getByTestId("scene-play")).toHaveAttribute("aria-label", "Pause");
    await page.locator("header").getByRole("link", { name: "Workflows" }).click();
    await page.waitForURL(/\/workflows/);
    await page.goBack();
    await live(page);
    await page.waitForTimeout(600);
    await expect(page.getByTestId("scene-play")).toHaveAttribute("aria-label", /^Play/);
    await expect(scene(page)).toHaveAttribute("data-scene", "build");
  });

  // WebGPU (R4) is an addition: the counts hold with a device and without one.
  test("WebGPU is neither asked for nor loaded before a step moves, with reduced motion, or where the address says SVG", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { asked: number };
      w.asked = 0;
      Object.defineProperty(Navigator.prototype, "gpu", {
        configurable: true,
        get: () => ({
          requestAdapter: async () => {
            w.asked++;
            return null;
          },
          getPreferredCanvasFormat: () => "bgra8unorm",
        }),
      });
    });
    const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked);
    const code: string[] = [];
    page.on("response", async (r) => {
      if (
        /_nuxt\/.*\.js/.test(r.url()) &&
        (await r.text().catch(() => "")).includes("requestAdapter")
      )
        code.push(r.url());
    });
    await page.goto("/");
    await live(page);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect([await asked(), code.length]).toEqual([0, 0]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await scene(page).getByRole("tab", { name: "Blocked" }).click();
    await page.waitForTimeout(300);
    expect([await asked(), code.length]).toEqual([0, 0]);
    // Switched off in the address: whatever moves, it is not asked for.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/?renderer=svg");
    await live(page);
    await scene(page).getByRole("tab", { name: "Revise" }).click();
    await expect(stage(page)).toHaveAttribute("data-moving", "true");
    await page.waitForTimeout(900);
    expect([await asked(), code.length]).toEqual([0, 0]);
    // With a step that moves it is asked for, once; there is no adapter, and the picture is the page's own.
    await page.goto("/");
    await live(page);
    await page.waitForTimeout(500);
    expect([await asked(), code.length]).toEqual([0, 0]);
    await scene(page).getByRole("tab", { name: "Verify" }).click();
    await expect.poll(asked).toBe(1);
    await expect.poll(() => code.length).toBe(1);
    await expect(page.locator(".stage-canvas")).toHaveCount(0);
    await expect(stage(page)).not.toHaveAttribute("data-lit");
    await expect(stage(page).locator("svg")).toBeVisible();
    await expect(stage(page).locator(".i8")).toHaveCount(2);
  });

  test("with reduced motion a step is there in the first frame, and Play goes to the last", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await live(page);
    expect((await watch(page, "Blocked")).pictures).toBe(1);
    await page.getByTestId("scene-play").click();
    await expect(scene(page)).toHaveAttribute("data-scene", "deliver");
    await expect(scene(page).getByRole("status")).toContainText(
      "Deliver. Comforge to You: Pull request #101. Waits for you.",
    );
    await rest(page);
  });

  test("a press on the hero's action before the scene is live is played once it is", async ({
    page,
  }) => {
    // The scene's own code comes late: the press is kept, not lost.
    await page.route("**/_nuxt/*.js", async (route) => {
      const body = await (await route.fetch()).text();
      if (body.includes("Play, step by step")) await new Promise((d) => setTimeout(d, 1_500));
      await route.fulfill({ body, contentType: "text/javascript" });
    });
    await page.goto("/");
    // The page itself is live (before that, a link can only go to its place), the scene is not.
    await expect(ambient(page)).toHaveAttribute("data-armed", "");
    await page.getByRole("link", { name: "See the factory in action" }).click();
    await expect(scene(page)).toHaveAttribute("data-scene", "plan", { timeout: 10_000 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("nothing in it sends a request", async ({ page }) => {
    await page.goto("/");
    await live(page);
    await page.waitForLoadState("networkidle");
    const sent: string[] = [];
    page.on("request", (r) => {
      if (!/\.(js|css|woff2|json|svg|webp)(\?|$)/.test(r.url())) sent.push(r.url());
    });
    for (const name of ["Plan", "Blocked", "Revise", "Verify", "Deliver"])
      await scene(page).getByRole("tab", { name }).click();
    await page.getByTestId("scene-play").click();
    await page.waitForTimeout(1_000);
    expect(sent).toEqual([]);
  });

  test("without JavaScript the step, all six in words and the capabilities are readable", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(scene(page).locator(".stage-text")).toHaveText(
      "A coding agent builds from that same specification, and only if nobody changed it since.",
    );
    await page.getByTestId("scene-proof").locator("summary").click();
    await expect(page.getByTestId("scene-proof").getByRole("listitem")).toHaveCount(6);
    await expect(page.getByTestId("scene-proof")).toContainText(
      "Coding agent to Repository checks: One commit. Stopped there: 3 blocking.",
    );
    const blocks = page.getByTestId("capabilities");
    await expect(blocks.locator("> li")).toHaveCount(4);
    await expect(page.locator("#capabilities #model")).toContainText("optional, experimental");
    await expect(blocks.locator("[data-capability=architecture]")).toContainText(
      "Schematic, not a run",
    );
    await context.close();
  });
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
    await page.getByTestId("proof-efficiency").evaluate((d) => d.setAttribute("open", ""));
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
    await page.getByTestId("proof-efficiency").locator("> summary").click();
    const method = page.getByTestId("proof-method");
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

  test("without JavaScript the setup leads to the page that has the whole prompt", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByText("Read the prompt first").click();
    await page.getByTestId("agent-setup").getByRole("link", { name: "the setup page" }).click();
    await expect(page.locator("#setup-prompt")).toHaveValue(/comforge onboarding plan --profile/);
    await context.close();
  });

  test("a failed copy is said where everybody sees it, with the prompt open", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: () => Promise.reject(new Error("denied")) },
        configurable: true,
      });
    });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await reach(page, "agent-setup", "setup-copy");
    await page.getByTestId("setup-copy").click();
    await expect(page.getByTestId("setup-failed")).toBeVisible();
    await expect(page.getByTestId("setup-prompt")).toBeVisible();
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
  test("each record that agents share links to the chapter that shows it, and what stays per client is said", async ({
    page,
  }) => {
    await page.goto("/");
    // What the repository keeps is in the hero's scene, each with its chapter (#227, R3).
    const kept = page.getByTestId("context-scene");
    for (const [name, to] of [
      ["Decisions", "#knowledge"],
      ["Policies", "#governance"],
      ["Specifications", "#artifacts"],
      ["Evidence", "#workflow"],
    ] as const)
      await expect(kept.getByRole("link", { name })).toHaveAttribute("href", to);
    await expect(page.getByTestId("knowledge-ledger").getByTestId("per-client")).toContainText(
      "Nothing shares a secret or passes an authorization",
    );
    await kept.getByRole("link", { name: "Decisions" }).click();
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
    await page.getByTestId("proof-efficiency").evaluate((d) => d.setAttribute("open", ""));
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
  test("every chapter reads: the session's scenes with their transcripts, the verdicts, the trail, the proof", async ({
    page,
  }) => {
    await page.goto("/");
    // The session plays only with JavaScript: without it, the runs it was taken from.
    await expect(page.getByTestId("session-transcripts").locator("a")).toHaveText([
      "decision-search",
      "security-blocked-regression",
      "first-workflow",
    ]);
    const model = page.getByTestId("model-example");
    await expect(model).toContainText("Counterexample found: sent-twice");
    await expect(model).toContainText("Proved in all 51 states of the model");
    await expect(model).toContainText("not the code");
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
    // The repository's four kinds of record, each a link that works without JavaScript.
    await expect(
      page.getByTestId("context-scene").locator(".stage-ground").getByRole("link"),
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

// A sign that the page's font does not have is looked for in every font of the reader's system before the page can be
// laid out: two of them, a cross and a tick, took a simulated phone 90 ms (#239, R3). An icon says the same.
test("the homepage's text has no sign that its font lacks, but those it had", async ({ page }) => {
  await page.goto("/");
  const signs = await page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found = new Set<string>();
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (!n.parentElement?.closest("style, script"))
        for (const c of n.textContent ?? "") if ((c.codePointAt(0) ?? 0) > 0x24f) found.add(c);
    return [...found];
  });
  const had = "\u2013\u2014\u201c\u201d\u2019\u2026\u203a\u2192\u2212\u2318";
  expect(signs.filter((c) => !had.includes(c))).toEqual([]);
});
