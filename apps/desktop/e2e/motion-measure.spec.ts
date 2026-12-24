import { appendFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/**
 * How soon a change can be read and is at rest (issue #223, R2), on demand, never in CI:
 *
 *   DESKTOP_FEEL=<file.jsonl> FEEL_BUILDS=r1=<url>,r2=<url> bunx playwright test motion-measure
 *
 * Over synthetic data in a browser. From the press, or from the refresh that brings a record, to the
 * frame in which the new thing is half opaque ("legible") and to the one in which it is at rest; and
 * the time between frames meanwhile. Not the packaged application's times.
 */
const OUT = process.env.DESKTOP_FEEL ?? "";
test.skip(!OUT, "set DESKTOP_FEEL=<file> and FEEL_BUILDS=<name>=<url>,… to measure");
const BUILDS = (process.env.FEEL_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);
const RUNS = 12;

interface Watch {
  /** What is new: the first element that matches and was not there before. */
  selector: string;
  /** Pressed, or null when a record changes. */
  press: string | null;
  key?: string;
  /** The state the running job's record moves to. */
  state?: string;
}
const watch = (page: Page, w: Watch) =>
  page.evaluate(async (w) => {
    const was = new Set(document.querySelectorAll(w.selector));
    const opacity = (el: Element) => {
      let o = 1;
      for (let e: Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o;
    };
    let began = performance.now();
    if (w.state) {
      const f = (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string }[] } } }).__fake;
      const old = [...document.querySelectorAll("[data-status]")];
      f.state.jobs = f.state.jobs.map((j) =>
        ["running", "verifying", "delivering"].includes(j.state) ? { ...j, state: w.state as string, updatedAt: new Date().toISOString() } : j,
      );
      // The refresh reads on its own clock: the time starts when the document first changes for it.
      began = await new Promise<number>((done) => {
        const m = new MutationObserver((all) => {
          if (
            !all.some((x) =>
              [...x.addedNodes, x.target].some(
                (n) => n instanceof Element && (n.matches("[data-status], .state-leave-active") || n.querySelector?.("[data-status]")),
              ),
            )
          )
            return;
          m.disconnect();
          done(performance.now());
        });
        m.observe(document.querySelector("#main") as Element, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
        void old;
      });
    } else if (w.key) document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: w.key, bubbles: true, cancelable: true }));
    else document.querySelector<HTMLElement>(w.press as string)?.click();
    let legible = 0;
    let rest = 0;
    const frames: number[] = [];
    let last = performance.now();
    while (performance.now() - began < 2500) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      frames.push(now - last);
      last = now;
      const el = [...document.querySelectorAll(w.selector)].find((e) => !was.has(e) && !e.className.toString().includes("leave"));
      if (!el) continue;
      const o = opacity(el);
      if (!legible && o >= 0.5) legible = now - began;
      if (o >= 0.99 && !document.getAnimations().some((a) => (a.effect as KeyframeEffect)?.target === el)) {
        rest = now - began;
        break;
      }
    }
    return { legible, rest, frames };
  }, w);

const SCENES: Record<string, { query: string; before?: (p: Page) => Promise<unknown>; watch: Watch[] }> = {
  "a job's state": {
    query: "scenario=inbox&view=running",
    watch: [
      { selector: ".page-head [data-status]", press: null, state: "verifying" },
      { selector: ".page-head [data-status]", press: null, state: "delivering" },
    ],
  },
  "the next finding": {
    query: "scenario=workspace&view=health",
    before: async (p) => {
      await p.getByRole("button", { name: "One at a time" }).first().click();
      await p.locator(".focus-frame").waitFor();
      await p.waitForTimeout(400);
    },
    watch: [{ selector: "#finding-inspector-title", press: ".focus-bar button:last-child" }],
  },
  "a tab's panel": { query: "scenario=workspace&view=repository", watch: [{ selector: "#panel-governance", press: "#tab-governance" }] },
  "a screen": { query: "scenario=workspace&view=repository", watch: [{ selector: "#main h1", press: '.rail [title="Workflows"]' }] },
};

for (const [name, url] of BUILDS)
  for (const [scene, s] of Object.entries(SCENES))
    test(`${name}: ${scene}`, async ({ page, browserName }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 1280, height: 800 });
      for (let run = 0; run < RUNS; run += 1) {
        await page.goto(`${url}/preview.html?${s.query}`);
        await page.locator("h1").waitFor();
        await page.waitForTimeout(700);
        await s.before?.(page);
        for (const w of s.watch) {
          const got = await watch(page, w);
          expect(got.legible).toBeGreaterThan(0);
          appendFileSync(
            OUT,
            `${JSON.stringify({ build: name, engine: browserName, scene, run, legible: Math.round(got.legible), rest: Math.round(got.rest), frames: got.frames.map((f) => Math.round(f * 10) / 10) })}\n`,
          );
          await page.waitForTimeout(100);
        }
        await page.evaluate(() => {
          sessionStorage.clear();
          localStorage.clear();
        });
      }
    });
