import { appendFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * The same tasks before and after revision R1 of issue #223, on demand, never in CI:
 *
 *   DESKTOP_JOURNEY=<file.jsonl> JOURNEY_BUILDS=r0=<url>,r1=<url> bunx playwright test revision-journey --project=chromium
 *
 * Over synthetic data in a browser. Counted: presses; the solid buttons that compete on the screen the
 * task starts on; the words in the screen where it is done and how far that scrolls; what is lost. The
 * times are the interface's own, not the packaged application's.
 */
const OUT = process.env.DESKTOP_JOURNEY ?? "";
test.skip(!OUT, "set DESKTOP_JOURNEY=<file> and JOURNEY_BUILDS=<name>=<url>,… to measure");
const BUILDS = (process.env.JOURNEY_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);
const RUNS = 10;

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).first();
const screen = (page: Page) =>
  page.evaluate(() => {
    const paint = (el: Element) => getComputedStyle(el).backgroundColor;
    const ink = paint(document.querySelector(".top-actions button:last-child") as Element);
    const main = document.querySelector("#main") as HTMLElement;
    const scroller = main.querySelector(".content-scroll") as HTMLElement;
    const seen = [...main.querySelectorAll("button")].filter((b) => b.checkVisibility({ visibilityProperty: true }) && b.getBoundingClientRect().width > 0);
    return {
      solid: seen.filter((b) => paint(b) === ink && b.textContent?.trim()).length,
      buttons: seen.length,
      words: main.innerText.split(/\s+/).filter(Boolean).length,
      scroll: scroller.scrollHeight - scroller.clientHeight,
    };
  });
class Task {
  presses = 0;
  ms: number[] = [];
  constructor(readonly page: Page) {}
  async press(target: Locator, leadsTo: Locator) {
    await target.waitFor();
    const began = await this.page.evaluate(() => performance.now());
    await target.click();
    await leadsTo.first().waitFor();
    const drawn = await this.page.evaluate(
      () => new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())))),
    );
    this.presses += 1;
    this.ms.push(Math.round(drawn - began));
  }
}
const open = async (page: Page, url: string, query: string) => {
  await page.goto(`${url}/preview.html?${query}`);
  await page.locator("h1").waitFor();
  await page.waitForTimeout(500);
};
type Said = { start: Awaited<ReturnType<typeof screen>>; at?: Awaited<ReturnType<typeof screen>>; kept?: string };
const TASKS: Record<string, (page: Page, url: string, t: Task) => Promise<Said>> = {
  "open what is most urgent": async (page, url, t) => {
    await open(page, url, "scenario=large");
    const start = await screen(page);
    await t.press(button(page, /^Review approval/), page.getByRole("heading", { name: "Review authorization" }));
    return { start };
  },
  "read five findings": async (page, url, t) => {
    await open(page, url, "scenario=workspace&view=health");
    const start = await screen(page);
    const alone = button(page, "One at a time");
    const title = page.locator("#finding-inspector-title");
    const focus = (await alone.count()) > 0;
    if (focus) await t.press(alone, page.locator(".focus-frame"));
    const at = await screen(page);
    for (let i = 1; i < 5; i += 1) {
      const was = await title.textContent();
      await t.press(focus ? button(page, /^Next$/) : page.locator(".finding-open").nth(i), title.filter({ hasNotText: was ?? "" }));
    }
    return { start, at };
  },
  "back to an edited draft after a reload": async (page, url, t) => {
    await open(page, url, "scenario=workspace&view=health");
    await button(page, "Draft specification").click();
    await page.locator("textarea.editor-text").fill("My own words.");
    await page.waitForTimeout(100);
    await page.reload();
    await page.locator("h1").waitFor();
    await page.waitForTimeout(500);
    const start = await screen(page);
    const text = page.locator("textarea.editor-text");
    if ((await text.count()) === 0) await t.press(button(page, "Draft specification"), text);
    return { start, kept: (await text.inputValue()) === "My own words." ? "words kept" : "words lost" };
  },
  "see the first step of a repository": async (page, url, t) => {
    await open(page, url, "scenario=workspace&view=repository");
    const start = await screen(page);
    await t.press(button(page, "Review findings"), page.locator(".finding-inspector"));
    return { start };
  },
  "edit a policy": async (page, url, t) => {
    await open(page, url, "scenario=workspace&view=rules");
    const start = await screen(page);
    const editor = page.locator('[aria-labelledby="policy-editor"]');
    if (!(await editor.isVisible())) await t.press(page.locator("summary", { has: page.locator("#policy-editor") }), editor);
    await editor.getByRole("button", { name: "Use these commands" }).waitFor();
    return { start };
  },
};

for (const [name, url] of BUILDS)
  for (const [task, run] of Object.entries(TASKS))
    test(`${name}: ${task}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1280, height: 800 });
      for (let i = 0; i < RUNS; i += 1) {
        const t = new Task(page);
        const said = await run(page, url, t);
        await page.evaluate(() => {
          sessionStorage.clear();
          localStorage.clear();
        });
        appendFileSync(OUT, `${JSON.stringify({ build: name, task, run: i, presses: t.presses, ms: t.ms, ...said })}\n`);
      }
      expect(true).toBe(true);
    });
