import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

/**
 * Issue #227: the same eight flows recorded on two builds, over synthetic data. Fixture evidence, never a live run or the packaged application: the
 * preview's fake bridge stands in for the engine, and each change below is a change of its records,
 * read by the window's own refresh. On demand only:
 *
 *   DESKTOP_CHOREOGRAPHY_RECORD=<dir> RECORD_BUILDS=before=<url>,after=<url> bunx playwright test choreography-record --project=chromium --workers=1
 *
 * Videos are `<dir>/<flow>-<build>.webm`. The captures of every screen are `choreography-capture.spec.ts`.
 */
const DIR = process.env.DESKTOP_CHOREOGRAPHY_RECORD ?? "";
test.skip(!DIR, "set DESKTOP_CHOREOGRAPHY_RECORD=<dir> and RECORD_BUILDS=<name>=<url>,… to record");
const BUILDS = (process.env.RECORD_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);
test.use({ video: { mode: "on", size: { width: 1180, height: 780 } }, viewport: { width: 1180, height: 780 } });
test.setTimeout(180_000);

const open = async (page: Page, url: string, query: string) => {
  await page.goto(`${url}/preview.html?${query}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(1_200);
};
/** Presses a button by keyboard if the build has it; a build without it is recorded as it is. */
const press = async (page: Page, name: string | RegExp) => {
  const target = page.getByRole("button", { name }).or(page.getByRole("tab", { name })).first();
  if (!(await target.isVisible().catch(() => false))) return false;
  await target.focus();
  await page.waitForTimeout(350);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1_100);
  return true;
};
/** Changes one synthetic job, as the engine's record would change, and waits for the next refresh. */
const job = async (page: Page, from: string, over: Record<string, unknown>) => {
  await page.evaluate(
    ([state, patch]) => {
      const f = (window as unknown as { __fake: { state: { jobs: Record<string, unknown>[] } } }).__fake;
      const id = (window as unknown as { __recorded?: unknown }).__recorded ?? f.state.jobs.find((j) => j.state === state)?.jobId;
      (window as unknown as { __recorded?: unknown }).__recorded = id;
      f.state.jobs = f.state.jobs.map((j) => (j.jobId === id ? { ...j, ...(patch as object), updatedAt: new Date().toISOString() } : j));
    },
    [from, over] as const,
  );
  await page.waitForTimeout(4_800);
};

const FLOWS: Record<string, (page: Page, url: string) => Promise<void>> = {
  "01-active-verify-deliver": async (page, url) => {
    await open(page, url, "scenario=inbox&view=running");
    await job(page, "running", { state: "verifying" });
    await job(page, "running", { state: "delivering" });
    await job(page, "running", { state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } });
  },
  "02-failed-revision": async (page, url) => {
    await open(page, url, "scenario=inbox&view=running");
    await job(page, "running", { state: "verifying" });
    await job(page, "running", { state: "failed", reason: "verification-failed" });
    await job(page, "running", { state: "running", attempts: 2, kind: "revision" });
  },
  "03-approval-and-question": async (page, url) => {
    await open(page, url, "scenario=inbox");
    await press(page, /Review approval/);
    await page.waitForTimeout(1_500);
    await open(page, url, "scenario=question");
    await press(page, /^Answer/);
    await page.waitForTimeout(1_500);
  },
  "04-blocked-manual-transfer": async (page, url) => {
    await open(page, url, "scenario=handoff-offered&view=blocked");
    await press(page, /^Continue manually/);
    await page.waitForTimeout(1_500);
  },
  "05-quick-and-deep-audit": async (page, url) => {
    await open(page, url, "scenario=health&view=health");
    await press(page, /Choose checks/);
    const deep = page.getByRole("radio", { name: "Deep" });
    if (await deep.isVisible().catch(() => false)) {
      await deep.focus();
      await page.keyboard.press("Space");
      await page.waitForTimeout(2_000);
    }
    await open(page, url, "scenario=health-running&view=health");
    await page.waitForTimeout(1_500);
  },
  "06-finding-to-draft": async (page, url) => {
    await open(page, url, "scenario=workspace&view=health");
    await press(page, "One at a time");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(900);
    await press(page, /Draft specification/);
    await page.waitForTimeout(1_500);
  },
  "07-governance-rule": async (page, url) => {
    await open(page, url, "scenario=workspace&view=rules");
    const first = page.locator(".finding-open").first();
    if (await first.isVisible().catch(() => false)) {
      await first.focus();
      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(900);
      }
    }
  },
  "08-first-run-offline": async (page, url) => {
    await open(page, url, "scenario=workspace-first");
    await page.waitForTimeout(1_000);
    await open(page, url, "scenario=workspace-new");
    await press(page, /Run quick audit/);
    await page.waitForTimeout(6_000);
  },
};

for (const [build, url] of BUILDS)
  for (const [name, flow] of Object.entries(FLOWS))
    for (const motion of name.startsWith("01") ? (["no-preference", "reduce"] as const) : (["no-preference"] as const))
      test(`${name} on ${build}${motion === "reduce" ? ", reduced motion" : ""}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: motion });
        await flow(page, url);
        await page.waitForTimeout(800);
        mkdirSync(DIR, { recursive: true });
        await page.close();
        await page.video()?.saveAs(path.join(DIR, `${name}${motion === "reduce" ? "-reduced" : ""}-${build}.webm`));
      });
