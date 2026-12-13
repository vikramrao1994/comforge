import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { CAPABILITIES } from "../../app/utils/capabilities";

// The homepage: layout at every width, touch targets, the ambient scene's
// finite motion and its lifecycle, and the validation demo (docs/contributing/website-frontend.md).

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
  for (const scheme of ["light", "dark"] as const)
    for (const width of [320, 360, 390, 768, 1024, 1440])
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
          "main button, main [data-testid=validation-demo] label, main ul a.inline-flex, main p a.inline-flex",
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

  test("the hero shows the outcome, both actions and the install command in the first screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /Give agents context\.\s*Give their work boundaries\./,
    );
    for (const name of ["Generate setup prompt", "Read the quickstart", "Explore the workflow"])
      await expect(page.getByRole("link", { name })).toBeInViewport();
    await expect(page.getByRole("group", { name: "Install command" })).toBeInViewport();
    // The evidence band starts within the first two screens.
    const top = await page
      .getByRole("heading", { name: "Measured, not promised." })
      .evaluate((e) => e.getBoundingClientRect().top);
    expect(top).toBeLessThan(1800);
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
    if (!isMobile) await page.getByRole("link", { name: "Generate setup prompt" }).hover();
    await page.getByRole("link", { name: "Explore the workflow" }).focus();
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
      w.watched = { ambient: new Set(), workflow: new Set(), sections: new Set() };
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
        else if (id === "flagship-workflow") w.watched.workflow?.add(this);
        else if (el.tagName === "SECTION") w.watched.sections?.add(this);
        return observe.call(this, el);
      };
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("flagship-workflow").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("flagship-workflow")).toBeVisible();
    const counts = await page.evaluate(() => {
      const w = window as unknown as { mq: number; watched: Record<string, Set<unknown>> };
      return {
        mq: w.mq,
        ...Object.fromEntries(Object.entries(w.watched).map(([k, v]) => [k, v.size])),
      };
    });
    // One preference listener for the page; one observer per moving scene; one for every reveal.
    expect(counts).toEqual({ mq: 1, ambient: 1, workflow: 1, sections: 1 });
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

test.describe("validation demo", () => {
  test("states each language from the published release, and demonstrates Go like the others", async ({
    page,
  }) => {
    await page.goto("/");
    const list = page.getByTestId("validation-languages");
    await expect(list).toContainText("TypeScript / JavaScript");
    await expect(list).toContainText("Rust (bounded)");
    await expect(list).toContainText(/Go\s*published/);
    await expect(list).toContainText("Any other language");
    const demo = page.getByTestId("validation-demo");
    await demo.scrollIntoViewIfNeeded();
    await demo.getByRole("radio", { name: /^Go/ }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("pass");
    await demo.getByRole("radio", { name: "Forbidden dependency" }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("fail");
    await expect(demo).toContainText("exit 1");
    await expect(demo).toContainText("example.com/widgets/internal/storage");
    await demo.getByRole("radio", { name: "Incomplete coverage" }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("incomplete");
    await expect(demo).toContainText("exit 4");
    await expect(demo).toContainText("github.com/acme/telemetry");
  });

  test("keyboard selection shows the source, the edge, the finding and the exit status; announced only on change", async ({
    page,
  }) => {
    await page.goto("/");
    const demo = page.getByTestId("validation-demo");
    await demo.scrollIntoViewIfNeeded();
    await expect(page.getByTestId("validation-announcement")).toHaveText("");
    await expect(page.getByTestId("validation-outcome")).toHaveText("pass");
    await demo.getByRole("radio", { name: "Allowed import" }).focus();
    await page.keyboard.press("ArrowDown"); // Forbidden dependency
    await expect(demo.getByRole("radio", { name: "Forbidden dependency" })).toBeChecked();
    await expect(page.getByTestId("validation-outcome")).toHaveText("fail");
    await expect(demo).toContainText("exit 1");
    await expect(demo).toContainText("error layer-dependencies:1");
    await expect(demo).toContainText("../storage/db");
    await expect(page.getByTestId("validation-announcement")).toHaveText(
      "typescript forbidden: fail, exit 1",
    );
    await page.keyboard.press("ArrowDown"); // Incomplete coverage
    await expect(page.getByTestId("validation-outcome")).toHaveText("incomplete");
    await expect(demo).toContainText("exit 4");
    await demo.getByRole("radio", { name: /^Rust/ }).check();
    await expect(page.getByTestId("validation-outcome")).toHaveText("incomplete");
    await expect(demo).toContainText("telemetry::Span");
  });

  test("the homepage with the demo and the workflow loaded has no WCAG 2.2 A/AA violations, motion on", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("validation-demo").scrollIntoViewIfNeeded();
    await page.waitForTimeout(2300);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
});

// The editorial composition and its icon grammar (#123, docs/contributing/website-frontend.md).
test.describe("composition and icons", () => {
  test("sections read in order: proof, overview, validation, the four layers, the workflow", async ({
    page,
  }) => {
    await page.goto("/");
    const ids = [
      "measured",
      "overview-title",
      "rules-title",
      "caps",
      "workflow-title",
      "install-title",
    ];
    const { onScreen, inDom } = await page.evaluate((ids) => {
      const els = ids.map((id) => document.getElementById(id) as HTMLElement);
      return {
        onScreen: els.map((el) => el.getBoundingClientRect().top + window.scrollY),
        // Each section follows the previous one in the DOM, the order a screen reader reads.
        inDom: els
          .slice(1)
          .map((el, i) =>
            Boolean(els[i]?.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
          ),
      };
    }, ids);
    expect([...onScreen].sort((a, b) => a - b)).toEqual(onScreen);
    expect(inDom).toEqual(ids.slice(1).map(() => true));
    for (const anchor of ["capabilities", "validation", "workflow"])
      await expect(page.locator(`#${anchor}`)).toHaveCount(1);
  });

  test("the overview: eight capabilities, a 20 px decorative glyph each, 44 px targets, live anchors", async ({
    page,
  }) => {
    await page.goto("/");
    const items = page.getByTestId("capability-overview").locator("li");
    await expect(items).toHaveCount(8);
    // The glyphs render after hydration into same-size placeholders (CapabilityGlyph).
    await expect(page.getByTestId("capability-overview").locator(".iconify")).toHaveCount(8);
    const facts = await page.getByTestId("capability-overview").evaluate((ul) =>
      [...ul.querySelectorAll("li")].map((li) => {
        const a = li.querySelector("a") as HTMLAnchorElement;
        const icon = a.querySelector(".iconify") as HTMLElement;
        const box = icon.getBoundingClientRect();
        const href = a.getAttribute("href") ?? "";
        return {
          glyph: [...icon.classList].find((c) => c.startsWith("i-lucide")),
          size: [Math.round(box.width), Math.round(box.height)],
          hidden: icon.getAttribute("aria-hidden"),
          target: a.getBoundingClientRect().height,
          name: a.textContent?.trim(),
          href,
          anchor: href.startsWith("#") ? document.getElementById(href.slice(1)) !== null : null,
        };
      }),
    );
    expect(new Set(facts.map((f) => f.glyph)).size).toBe(8);
    for (const f of facts) {
      expect(f.size).toEqual([20, 20]);
      expect(f.hidden).toBe("true");
      expect(f.target).toBeGreaterThanOrEqual(44);
      if (f.href.startsWith("#")) expect(f.anchor, f.href).toBe(true);
      else expect((await page.request.get(f.href)).status(), f.href).toBe(200);
    }
    expect(facts.map((f) => f.name)).toEqual(CAPABILITIES.map((c) => c.title));
    // Each glyph paints: its icon CSS (a mask) has arrived, not only the box.
    for (const icon of await page.getByTestId("capability-overview").locator(".iconify").all())
      await expect
        .poll(() => icon.evaluate((el) => getComputedStyle(el).maskImage.startsWith("url(")))
        .toBe(true);
  });

  test("each layer chapter has a stable anchor, a 32 px section glyph and a labelled schematic", async ({
    page,
  }) => {
    await page.goto("/");
    for (const id of ["knowledge", "governance", "artifacts", "ledger"]) {
      const chapter = page.locator(`#${id}`);
      await expect(chapter).toHaveCount(1);
      const glyph = chapter.locator(".iconify").first();
      await expect(glyph).toBeAttached();
      const box = await glyph.boundingBox();
      expect([Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)]).toEqual([32, 32]);
      await expect
        .poll(() => glyph.evaluate((el) => getComputedStyle(el).maskImage.startsWith("url(")))
        .toBe(true);
      // Two figures per chapter: the labelled schematic, and the recorded outcome beside it.
      const schematic = chapter.locator("figure").filter({ hasText: "(schematic)" });
      await expect(schematic).toHaveCount(1);
      await expect(schematic.locator("ol > li")).toHaveCount(3);
      await expect(chapter.getByTestId(`layer-proof-${id}`).locator("figcaption")).toContainText(
        "Recorded",
      );
    }
    await expect(page.locator("#validation .iconify").first()).toBeAttached();
    const validation = await page.locator("#validation .iconify").first().boundingBox();
    expect(Math.round(validation?.width ?? 0)).toBe(32);
  });

  test("a schematic stacks on a narrow screen and reads left to right on a wide one", async ({
    page,
  }) => {
    for (const [width, stacked] of [
      [390, true],
      [1440, false],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const tops = await page
        .locator("#knowledge figure ol > li")
        .evaluateAll((lis) => lis.map((li) => Math.round(li.getBoundingClientRect().top)));
      expect(new Set(tops).size === 1).toBe(!stacked);
    }
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the demo's fallback names every language with recorded fixtures", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("validation-fallback")).toContainText(
      "TypeScript, Rust (bounded) and Go, each:",
    );
    await expect(page.getByTestId("capability-overview").locator("li")).toHaveCount(8);
  });
});

test.describe("recorded output beside each layer's schematic", () => {
  test("is closed until asked, opens from the keyboard, and shows the guide's recorded text", async ({
    page,
  }) => {
    // Settled, as the accessibility suite scans: the entrance reveal fades text in over 520 ms.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const blocks = page.getByTestId("recorded-output");
    await expect(blocks).toHaveCount(4);
    const ledger = page.locator("#ledger").getByTestId("recorded-output");
    const button = ledger.getByRole("button", { name: "Show the recorded output" });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(ledger.locator("pre")).toHaveCount(0);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(ledger.getByRole("button", { name: "Hide the recorded output" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(ledger.locator("pre")).toContainText("npx comforge recover ACME-301 --json");
    await expect(ledger.locator("pre")).toContainText('"state": "indeterminate"');
    await expect(ledger.getByRole("link", { name: "Where this comes from" })).toHaveAttribute(
      "href",
      "/docs/guides/govern-writes",
    );
    const results = await new AxeBuilder({ page })
      .include("#ledger")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  });
  test("without JavaScript the schematic and the guide link remain", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("#ledger")).toContainText("From interruption to outcome");
    await expect(
      page.locator("#ledger").getByRole("link", { name: "Persistence and reconciliation" }),
    ).toBeVisible();
    await expect(page.getByTestId("recorded-output")).toHaveCount(0);
    // The recorded outcomes are server-rendered: every layer's visual and the validation verdicts.
    for (const k of ["knowledge", "governance", "artifacts", "ledger"])
      await expect(page.getByTestId(`layer-proof-${k}`)).toBeVisible();
    await expect(page.getByTestId("layer-proof-artifacts")).toContainText(
      "verified=false (integrity)",
    );
    await expect(page.getByTestId("layer-proof-ledger")).toContainText("indeterminate");
    await expect(page.getByTestId("validation-verdicts")).toContainText("exit 4");
    await context.close();
  });
});
