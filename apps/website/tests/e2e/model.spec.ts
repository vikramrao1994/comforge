import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The bounded model, walked (issue #239, R3): the recorded steps in their order, no result before it is there, one
// picture that stays, and nothing that runs by itself.
const model = (page: Page) => page.getByTestId("model-example");
const button = (page: Page, name: string | RegExp) =>
  model(page).getByRole("button", { name, exact: typeof name === "string" });
const rest = (page: Page) =>
  expect(model(page)).not.toHaveAttribute("data-moving", { timeout: 6_000 });
async function open(page: Page) {
  await page.goto("/");
  await model(page).scrollIntoViewIfNeeded();
  await expect(page.getByTestId("model-play")).toBeEnabled();
}
/** Every frame until it rests: the stage, the token's place, the results that are drawn, and what is said. */
const film = (page: Page, press: string) =>
  model(page).evaluate(
    (root, name) =>
      new Promise<
        { stage: string; x: number; y: number; results: string[]; says: string; seen: number }[]
      >((done) => {
        const out: {
          stage: string;
          x: number;
          y: number;
          results: string[];
          says: string;
          seen: number;
        }[] = [];
        const el = root as HTMLElement;
        const look = () => {
          const token = el.querySelector("svg .i14");
          out.push({
            stage: el.dataset.stage ?? "",
            x: Number(token?.getAttribute("x")),
            y: Number(token?.getAttribute("y")),
            results: [...el.querySelectorAll("[data-result]")].map(
              (e) => (e as SVGElement).dataset.result ?? "",
            ),
            says: el.querySelector(".model-says")?.textContent ?? "",
            seen: el.querySelectorAll("[data-seen]").length,
          });
          if (out.length < 5 || el.dataset.moving) requestAnimationFrame(look);
          else done(out);
        };
        [...el.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name))?.click();
        requestAnimationFrame(look);
      }),
    press,
  );

type Frame = { stage: string; results: string[]; says: string; seen: number };
/** A result is said only at its own stage, with its own mark on the picture, and a proof once every state is lit. */
function honest(frames: Frame[]) {
  for (const f of frames) {
    if (/Counterexample found/.test(f.says))
      expect([f.stage, f.results]).toEqual(["4", ["counterexample"]]);
    if (/Proved in all/.test(f.says))
      expect([f.stage, f.results, f.seen]).toEqual(["checked", ["proved"], 6]);
  }
}

test("from one result straight to the other, neither is said before it is there", async ({
  page,
}) => {
  await open(page);
  for (const name of ["Before", "After", "Before", "After"]) {
    const frames = await film(page, name);
    honest(frames);
    expect(frames.at(-1)?.says).toMatch(
      name === "After" ? /Proved in all 51 states/ : /Counterexample found: sent-twice/,
    );
  }
  // What the picture has of each is what the engine saw: 50 states until the counterexample, and all 51.
  const states = () =>
    model(page)
      .locator(".model-states")
      .evaluateAll((all) =>
        all.reduce((n, e) => n + (e.getAttribute("d")?.match(/M/g)?.length ?? 0), 0),
      );
  expect(await states()).toBe(51);
  await button(page, "Before").click();
  expect(await states()).toBe(50);
});

test("Play in the middle of a chosen movement sees it to its end, and reduced motion ends one at once", async ({
  page,
}) => {
  await open(page);
  await button(page, "Before").click();
  await page.waitForTimeout(150);
  await page.getByTestId("model-play").click();
  await expect(page.getByTestId("model-play")).toHaveText("Pause");
  await expect(model(page)).toHaveAttribute("data-stage", "4");
  await expect(model(page).locator(".model-says")).toContainText(
    "Counterexample found: sent-twice",
  );
  await expect(model(page)).toHaveAttribute("data-stage", "repair");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(model(page)).not.toHaveAttribute("data-moving", { timeout: 300 });
  const stage = await model(page).getAttribute("data-stage");
  await page.waitForTimeout(1_200);
  await expect(model(page)).toHaveAttribute("data-stage", stage ?? "");
});

test("plays the recorded steps in order, then the repair, then the proof, and says each result only once it is there", async ({
  page,
}) => {
  test.setTimeout(40_000);
  await open(page);
  await expect(model(page)).toHaveAttribute("data-stage", "start");
  const frames = await film(page, "Play");
  expect([...new Set(frames.map((f) => f.stage))]).toEqual([
    "1",
    "2",
    "3",
    "4",
    "repair",
    "checked",
  ]);
  honest(frames);
  expect(frames.at(-1)?.says).toBe(
    "The same step is refused now. Proved in all 51 states of the model.",
  );
  await expect(page.getByTestId("model-play")).toHaveText("Replay");
  // It ends: nothing goes on by itself.
  const after = await model(page).locator("svg").innerHTML();
  await page.waitForTimeout(1_500);
  expect(await model(page).locator("svg").innerHTML()).toBe(after);
});

test("a choice in the middle of a movement goes on from there: one token, no jump, the same picture", async ({
  page,
}) => {
  await open(page);
  const svg = await model(page).locator("svg").elementHandle();
  for (const name of ["Before", "After", "request 1, from", "After", "Before", "request 2 sends"]) {
    const frames = await model(page).evaluate(
      (root, n) =>
        new Promise<{ x: number; y: number; tokens: number; t: number }[]>((done) => {
          const out: { x: number; y: number; tokens: number; t: number }[] = [];
          const look = () => {
            const t = root.querySelector("svg .i14");
            out.push({
              x: Number(t?.getAttribute("x")),
              y: Number(t?.getAttribute("y")),
              tokens: root.querySelectorAll("svg .i13").length,
              t: performance.now(),
            });
            if (out.length < 22) requestAnimationFrame(look);
            else done(out);
          };
          look();
          [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith(n))?.click();
          requestAnimationFrame(look);
        }),
      name,
    );
    // From the frame before the press on, and by the time between two frames: a busy computer draws fewer.
    for (const [i, f] of frames.entries()) {
      expect(f.tokens).toBe(1);
      const before = frames[i - 1];
      if (before)
        expect(Math.hypot(f.x - before.x, f.y - before.y), `${name}, frame ${i}`).toBeLessThan(
          25 * Math.max(1, (f.t - before.t) / 16.7),
        );
    }
  }
  expect(await svg?.evaluate((e) => e.isConnected)).toBe(true);
});

test("Pause holds it, off screen it ends, and it can be used by keyboard", async ({ page }) => {
  await open(page);
  await page.getByTestId("model-play").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("model-play")).toHaveText("Go on");
  const held = await model(page).locator("svg").innerHTML();
  await page.waitForTimeout(1_200);
  expect(await model(page).locator("svg").innerHTML()).toBe(held);
  await page.keyboard.press("Enter");
  await expect.poll(() => model(page).locator("svg").innerHTML()).not.toBe(held);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByTestId("model-play")).not.toHaveText("Pause");
  await rest(page);
  const stage = await model(page).getAttribute("data-stage");
  await page.waitForTimeout(1_500);
  await expect(model(page)).toHaveAttribute("data-stage", stage ?? "");
  // A step is a button, told apart when it is the current one, and said once.
  await model(page).scrollIntoViewIfNeeded();
  await button(page, /^request 2 sends/).focus();
  await page.keyboard.press("Enter");
  await expect(button(page, /^request 2 sends/)).toHaveAttribute("aria-current", "step");
  await expect(model(page).getByRole("status")).toHaveText(
    "Step 4: request 2 sends the document, a second time. Counterexample found: sent-twice.",
  );
  await expect(button(page, "Before")).toHaveAttribute("aria-pressed", "true");
});

test("with reduced motion a result is there at once, in both themes without a fault, and WebGPU is not asked for", async ({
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
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page);
    expect(new Set((await film(page, "Before")).map((f) => f.says)).size).toBe(1);
    await expect(model(page).locator("[data-result]")).toHaveAttribute(
      "data-result",
      "counterexample",
    );
    await page.getByTestId("model-play").click();
    await expect(model(page).locator("[data-result]")).toHaveAttribute("data-result", "proved");
    await page.getByTestId("proof-efficiency").locator("> summary").click();
    const { violations } = await new AxeBuilder({ page })
      .include("#capabilities")
      .include("#proof")
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  }
  // Moving, too: it is drawn without it.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await button(page, "After").click();
  await rest(page);
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(0);
});

test("the evidence leads with what was checked, and what a campaign measured is behind its own words", async ({
  page,
}) => {
  await page.goto("/");
  const proof = page.locator("#proof");
  await expect(proof.getByTestId("proof-outcomes")).toContainText("4 steps to break it");
  await expect(proof.getByTestId("proof-outcomes")).toContainText("51 states, none breaks it");
  await expect(proof.getByTestId("proof-outcomes")).toContainText("1976164 refused");
  await expect(proof.getByTestId("proof-outcomes")).toContainText("10b22a4 passes");
  await expect(proof.getByTestId("proof-outcomes")).toContainText("not the code");
  await expect(page.getByTestId("proof-figures")).toBeHidden();
  await page.getByTestId("proof-efficiency").locator("> summary").click();
  await expect(page.getByTestId("proof-figures")).toBeVisible();
  await expect(page.getByTestId("proof-efficiency")).toContainText(
    "Neither says that anything is correct.",
  );
  await expect(proof.getByRole("link", { name: "Walk through it" })).toHaveAttribute(
    "href",
    "#model",
  );
  // To the record at a commit, not to whatever a branch has.
  await expect(proof.getByRole("link", { name: "The record" })).toHaveAttribute(
    "href",
    /\/tree\/[0-9a-f]{12}\/evidence\/homepage-010\/model$/,
  );
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the steps, both results and the limits are read", async ({ page }) => {
    await page.goto("/");
    await expect(model(page).getByRole("listitem")).toHaveCount(4);
    for (const text of [
      "Counterexample found: sent-twice",
      "Proved in all 51 states of the model",
      "|| s.taken && m.keeps(3u32)",
      "Blood, an optional engine",
      "50 before, 51 after",
      "not the code",
      "optional, experimental",
    ])
      await expect(model(page)).toContainText(text);
  });
});
