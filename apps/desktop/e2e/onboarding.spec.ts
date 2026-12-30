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
  await go(page, "Verify");
  // Sampled in the page: a round trip to it is longer than the movement.
  const path = await page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const guide = document.querySelector(".setup-guide") as HTMLElement;
        const seen: number[] = [];
        const started = performance.now();
        let turned = 0;
        const look = () => {
          seen.push(guide.getBoundingClientRect().x);
          if (!turned && seen.length === 5) {
            turned = performance.now();
            (document.querySelector(".setup-stage") as HTMLElement).click();
          }
          // From the turn on, not from the start: a slow computer draws the first frames late.
          if (performance.now() - (turned || started) < 1500) requestAnimationFrame(look);
          else done(seen);
        };
        requestAnimationFrame(look);
      }),
  );
  const width = await page.locator(".setup-stages").evaluate((el) => el.clientWidth);
  // No step between two frames is a jump of the whole way, also at the turn.
  const longest = Math.max(...path.slice(1).map((v, i) => Math.abs(v - (path[i] as number))));
  expect(longest).toBeLessThan(width * 0.5);
  expect(Math.abs((path.at(-1) as number) - home)).toBeLessThanOrEqual(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await go(page, "Verify");
  await expect.poll(async () => (await x(page)) > home + width / 2, { timeout: 200 }).toBe(true);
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
