import { mkdirSync } from "node:fs";
import path from "node:path";
import { type Page, test } from "@playwright/test";

/**
 * Issue #227: full-window captures of every main screen and its significant states, both themes,
 * wide (1280×800) and narrow (760×560), on two builds over the same synthetic data. Fixture
 * evidence, never the packaged application. On demand only:
 *
 *   DESKTOP_CHOREOGRAPHY_RECORD=<dir> RECORD_BUILDS=before=<url>,after=<url> bunx playwright test choreography-capture --project=chromium
 *
 * Captures are `<dir>/captures/<build>/<screen>-<theme>-<size>.png`.
 */
const DIR = process.env.DESKTOP_CHOREOGRAPHY_RECORD ?? "";
test.skip(!DIR, "set DESKTOP_CHOREOGRAPHY_RECORD=<dir> and RECORD_BUILDS=<name>=<url>,… to capture");
const BUILDS = (process.env.RECORD_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);

const SCREENS: [string, string][] = [
  ["overview", "scenario=inbox"],
  ["overview-large", "scenario=large"],
  ["workflows", "scenario=inbox&view=workflows"],
  ["executions", "scenario=large&view=jobs"],
  ["execution-running", "scenario=inbox&view=running"],
  ["execution-blocked", "scenario=inbox&view=blocked"],
  ["execution-uncertain", "scenario=smoke&view=uncertain"],
  ["execution-question", "scenario=question&view=running"],
  ["execution-manual", "scenario=handoff-taken&view=blocked"],
  ["execution-delivered", "scenario=inbox&view=follow-up"],
  ["execution-held", "scenario=handoff-offered&view=blocked"],
  ["approval", "scenario=inbox&view=approval"],
  ["repositories", "scenario=inbox&view=repositories"],
  ["repository-home", "scenario=workspace&view=repository"],
  ["repository-architecture", "scenario=workspace&view=architecture"],
  ["repository-governance", "scenario=workspace&view=rules"],
  ["repository-readiness", "scenario=inbox&view=repo-readiness"],
  ["repository-environment", "scenario=inbox&view=repo-environment"],
  ["repository-capabilities", "scenario=inbox&view=repo-capabilities"],
  ["repository-automation", "scenario=inbox&view=repo-automation"],
  ["health-findings", "scenario=workspace&view=health"],
  ["health-running", "scenario=health-running&view=health"],
  ["health-failed", "scenario=health-failed&view=health"],
  ["health-empty", "scenario=health-empty&view=health"],
  ["knowledge", "scenario=workspace&view=knowledge"],
  ["setup-first-run", "scenario=workspace-first"],
  ["no-dispatcher-local", "scenario=workspace-new"],
  ["signed-out", "scenario=workspace-signin"],
  ["new-specification", "scenario=inbox&view=new"],
  ["settings", "scenario=inbox&view=settings"],
  ["settings-dispatcher", "scenario=inbox&view=dispatcher"],
  ["settings-updates", "scenario=update&view=updates"],
  ["engine-refused", "scenario=refused"],
  ["engine-broken", "scenario=broken"],
  ["gallery", "view=gallery"],
];
const SIZES = [
  ["wide", 1280, 800],
  ["narrow", 760, 560],
] as const;

for (const [build, url] of BUILDS)
  test(`captures of every screen on ${build}`, async ({ page }: { page: Page }) => {
    test.setTimeout(900_000);
    const out = path.join(DIR, "captures", build);
    mkdirSync(out, { recursive: true });
    for (const theme of ["light", "dark"] as const)
      for (const [size, width, height] of SIZES) {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height });
        for (const [name, query] of SCREENS) {
          await page.goto(`${url}/preview.html?view=gallery`);
          await page.evaluate(() => {
            sessionStorage.clear();
            localStorage.clear();
          });
          await page.goto(`${url}/preview.html?${query}`);
          await page.waitForTimeout(1_300);
          await page.screenshot({ path: path.join(out, `${name}-${theme}-${size}.png`), fullPage: name === "gallery" });
        }
      }
    // An out-of-date read: the queue cannot be read any more, and nothing is shown as going on.
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${url}/preview.html?scenario=inbox&view=running`);
    await page.waitForTimeout(1_300);
    await page.evaluate(() => {
      (window as unknown as { __fake: { state: { fail: Record<string, unknown> } } }).__fake.state.fail["read:status"] = {
        code: "engine-lost",
        message: "the engine stopped",
        detail: {},
      };
    });
    await page.waitForTimeout(9_500);
    await page.screenshot({ path: path.join(out, "stale-read-light-wide.png") });
    // The same record read again after it came back: nothing has moved in between.
    await page.evaluate(() => {
      (window as unknown as { __fake: { state: { fail: Record<string, unknown> } } }).__fake.state.fail["read:status"] = undefined;
    });
    await page.waitForTimeout(9_500);
    await page.screenshot({ path: path.join(out, "reconnected-light-wide.png") });
    // Reduced motion: the same facts.
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(`${url}/preview.html?scenario=inbox&view=running`);
    await page.waitForTimeout(1_300);
    await page.screenshot({ path: path.join(out, "reduced-motion-light-wide.png") });
    await page.close();
  });
