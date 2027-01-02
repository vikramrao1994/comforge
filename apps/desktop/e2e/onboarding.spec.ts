import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * Setting up a repository (issue #241) in real browser engines, over synthetic data and under the packaged
 * content security policy: accessible at every stage in both schemes, whole in a narrow window and with
 * large text, by keyboard alone, and at rest when nothing happens.
 */
const URL = "scenario=setup&view=onboarding";
const open = async (page: Page, query = URL) => {
  await page.goto(`/preview.html?${query}`);
  await expect(page.locator("h1")).toHaveText("Set up this repository");
  await expect(page.locator(".setup-stage").first()).toBeVisible();
};
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { name: string }[] }).__calls.map((c) => c.name));
const stage = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
// By keyboard, as in workspace.spec.ts: WebKit delivers no mouse event to a page on some computers.
const press = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
};
const go = (page: Page, name: string) => press(page, new RegExp(`^${name}`));
const sideways = (page: Page) => page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
const x = (page: Page) => page.locator(".setup-guide").evaluate((el) => el.getBoundingClientRect().x);

for (const colorScheme of ["light", "dark"] as const)
  test(`accessible at every stage, and with a plan open: ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page);
    const check = async (at: string) => {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect([at, results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)]).toEqual([at, []]);
      expect([at, (await sideways(page)) <= 1]).toEqual([at, true]);
    };
    for (const name of ["Discover", "Connect", "Verify", "Configure"]) {
      await go(page, name);
      await expect(stage(page, name)).toHaveAttribute("aria-current", "step");
      await check(name);
    }
    await press(page, "Preview the files");
    await expect(page.getByRole("heading", { name: /^The plan:/ })).toBeFocused();
    await check("plan");
  });

test("by keyboard alone: a path, the plan, its files, the write and the first look; nothing is sent or started before", async ({ page }) => {
  await open(page);
  await press(page, "Choose where to start");
  await expect(page.getByRole("heading", { name: "Choose where to start" })).toBeFocused();
  await page.getByRole("radio", { name: /^Connected agents/ }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("radio", { name: /^Assurance/ })).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /^Connected agents/ })).toBeChecked();
  await press(page, "Preview the files");
  await expect(page.getByText("Needs your decision")).toBeVisible();
  expect((await calls(page)).filter((c) => /repositoryApply|auditStart|control:|runtimeStart|configSave/.test(c))).toEqual([]);
  await press(page, /^Write \d+ files/);
  await expect(page.getByText("Local draft", { exact: true })).toBeVisible();
  await press(page, "Run a quick audit");
  await expect(page.getByRole("heading", { name: "Audit in progress" })).toBeVisible();
  const made = await calls(page);
  expect(made.filter((c) => c === "repositoryApply")).toHaveLength(1);
  expect(made.filter((c) => c === "auditStart")).toHaveLength(1);
  expect(made.filter((c) => /control:|runtimeStart|configSave|github/i.test(c))).toEqual([]);
});

test("a narrow window and text of twice the size: every stage is there without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await open(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const name of ["Discover", "Configure", "Connect", "Verify"]) {
    await go(page, name);
    await expect(stage(page, name)).toBeVisible();
    expect([name, (await sideways(page)) <= 1]).toEqual([name, true]);
  }
  // The window itself, with its top bar: what is cut off there cannot be scrolled to.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("the guide goes on from where it is when the person turns round, and is there at once with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const home = await x(page);
  // The movement is stopped at chosen moments: what a slow computer draws, or leaves out, changes nothing.
  const seen = await page.evaluate(async () => {
    const guide = document.querySelector(".setup-guide") as HTMLElement;
    const stages = document.querySelectorAll<HTMLElement>(".setup-stage");
    const at = () => guide.getBoundingClientRect().x;
    const move = async (to: number) => {
      const changed = new Promise<void>((done) => {
        new MutationObserver((_, o) => {
          o.disconnect();
          done();
        }).observe(guide, { attributes: true, attributeFilter: ["style"] });
      });
      (stages[to] as HTMLElement).click();
      await changed;
      const [movement, ...more] = guide.getAnimations();
      if (!movement || more.length > 0) throw new Error(`one movement expected, not ${movement ? more.length + 1 : 0}`);
      movement.pause();
      const length = Number(movement.effect?.getComputedTiming().duration);
      const when = (part: number) => {
        movement.currentTime = length * part;
        return at();
      };
      return { movement, length, when };
    };
    const out = await move(stages.length - 1);
    const there = [0, 0.25, 0.5].map(out.when);
    const back = await move(0);
    const again = [0, 0.25, 0.5, 0.75].map(back.when);
    back.movement.finish();
    return { there, again, end: at(), lengths: [out.length, back.length] };
  });
  const near = (a: number | undefined, b: number | undefined) => Math.abs((a as number) - (b as number)) <= 1;
  const falls = (list: number[]) => list.every((v, i) => i === 0 || v < (list[i - 1] as number));
  expect(seen.lengths.every((ms) => ms > 0 && ms <= 1000)).toBe(true);
  expect([near(seen.there[0], home), falls([...seen.there].reverse())]).toEqual([true, true]);
  // Turned round half way: it goes on from that very place, and back from there without a jump.
  expect([near(seen.again[0], seen.there[2]), falls(seen.again)]).toEqual([true, true]);
  expect(near(seen.end, home)).toBe(true);
  const width = await page.locator(".setup-stages").evaluate((el) => el.clientWidth);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  // At once: in the same step as the change, so that no clock is asked and a slow computer may take its time.
  const still = await page.evaluate(async () => {
    const guide = document.querySelector(".setup-guide") as HTMLElement;
    const changed = new Promise<void>((done) => {
      new MutationObserver((_, o) => {
        o.disconnect();
        done();
      }).observe(guide, { attributes: true, attributeFilter: ["style"] });
    });
    ([...document.querySelectorAll<HTMLElement>(".setup-stage")].at(-1) as HTMLElement).click();
    await changed;
    const movements = guide.getAnimations();
    const longest = Math.max(0, ...movements.map((m) => Number(m.effect?.getComputedTiming().duration)));
    for (const m of movements) m.finish();
    return { longest, at: guide.getBoundingClientRect().x };
  });
  expect(still.longest).toBeLessThanOrEqual(1);
  expect(still.at).toBeGreaterThan(home + width / 2);
});

test("at rest: nothing is asked and nothing is drawn again while the person reads", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(1500);
  const before = (await calls(page)).filter((c) => c.startsWith("repositoryRead")).length;
  const changes = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        let n = 0;
        const o = new MutationObserver((list) => {
          n += list.length;
        });
        o.observe(document.querySelector(".content-scroll") as HTMLElement, { subtree: true, childList: true, attributes: true, characterData: true });
        setTimeout(() => {
          o.disconnect();
          done(n);
        }, 5000);
      }),
  );
  expect(changes).toBe(0);
  expect((await calls(page)).filter((c) => c.startsWith("repositoryRead")).length).toBe(before);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  expect(await page.locator("canvas").count()).toBe(0);
});
