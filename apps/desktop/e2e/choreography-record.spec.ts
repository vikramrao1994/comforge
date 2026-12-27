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
  "09-governance-boundary": async (page, url) => {
    await open(page, url, "scenario=workspace&view=rules");
    const rules = page.locator(".finding-open");
    if (
      await rules
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await rules.first().focus();
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(700);
      }
      await page.locator(".finding-inspector").evaluate((el) => el.scrollIntoView({ block: "end" }));
      await page.waitForTimeout(1_500);
    }
  },
  "10-architecture-selection": async (page, url) => {
    await open(page, url, "scenario=workspace&view=architecture");
    const node = page.locator(".graph-node[tabindex='0']");
    if (await node.isVisible().catch(() => false)) {
      await node.focus();
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(900);
      }
    }
  },
  "11-knowledge-search": async (page, url) => {
    await open(page, url, "scenario=workspace&view=knowledge");
    const q = page.locator("#knowledge-q");
    if (await q.isVisible().catch(() => false)) {
      await q.fill("retries");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(2_500);
      await q.fill("payments, typed and not searched");
      await page.waitForTimeout(1_500);
    }
  },
  "12-onboarding-selection": async (page, url) => {
    await open(page, url, "scenario=workspace-first");
    await page.waitForTimeout(1_200);
    await open(page, url, "scenario=workspace-local&view=repositories");
    await page.waitForTimeout(1_200);
    await open(page, url, "scenario=workspace-new");
    await page.waitForTimeout(1_500);
  },
  // Revision R2. A build without the scenario or the gallery's section shows what it has.
  "13-counter-then-start": async (page, url) => {
    await page.goto(`${url}/preview.html?scenario=unproven&view=running`);
    const has = await page
      .locator("#execution")
      .isVisible({ timeout: 3_000 })
      .catch(() => false);
    await open(page, url, has ? "scenario=unproven&view=running" : "scenario=inbox&view=running");
    await page.waitForTimeout(1_500);
    await job(page, "running", { checkpoint: "process-recorded" });
  },
  "14-question-answer-relaunch": async (page, url) => {
    await open(page, url, "scenario=question&view=running");
    await page.waitForTimeout(1_200);
    await job(page, "running", { state: "ready", intervention: { requestId: `req-${"5".repeat(32)}`, kind: "question", state: "answered", answered: true } });
    await job(page, "running", { state: "running", attempts: 2, checkpoint: "launch-recorded" });
    await job(page, "running", { checkpoint: "process-recorded" });
  },
  "15-failed-checks-follow-up": async (page, url) => {
    await open(page, url, "scenario=inbox&view=running");
    await job(page, "running", { state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } });
    await job(page, "running", {
      state: "running",
      attempts: 1,
      agent: "codex",
      kind: "revision",
      checkpoint: "process-recorded",
      cleanup: null,
      followUpOf: { root: "r", round: 1, trigger: "ci", evidence: ["test"] },
    });
  },
  "16-workflows-and-overview": async (page, url) => {
    await open(page, url, "scenario=large");
    await page.waitForTimeout(1_200);
    await open(page, url, "scenario=large&view=workflows");
    const lane = page.getByRole("tab", { selected: true });
    await lane.focus();
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(900);
    }
  },
  "17-every-gesture": async (page, url) => {
    await open(page, url, "view=gallery");
    const play = page.locator('[data-gestures="play"]');
    if (!(await play.isVisible().catch(() => false))) return;
    // The gallery's own sample notifications would lie over the lower rows.
    await page.evaluate(() => {
      for (const b of document.querySelectorAll<HTMLElement>(".toast > button[aria-label], .toast button[aria-label]")) b.click();
    });
    // All eleven do not fit one view: played with the upper ones in it, then with the lower.
    for (const at of ["start", "return"]) {
      await page.locator(`[data-gesture="${at}"]`).evaluate((el) => el.scrollIntoView({ block: el.dataset.gesture === "start" ? "start" : "center" }));
      await page.waitForTimeout(1_300);
      for (let i = 0; i < 2; i += 1) {
        await play.evaluate((el) => (el as HTMLElement).click());
        await page.waitForTimeout(1_800);
      }
    }
  },
  "18-one-job-round-the-loop": async (page, url) => {
    await open(page, url, "view=gallery");
    const next = page.locator('[data-loop="next"]');
    if (!(await next.isVisible().catch(() => false))) return;
    await page.locator("#g-loop").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(1_200);
    for (let i = 0; i < 9; i += 1) {
      await next.focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1_500);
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
    for (const motion of /^(01|17)/.test(name) ? (["no-preference", "reduce"] as const) : (["no-preference"] as const))
      test(`${name} on ${build}${motion === "reduce" ? ", reduced motion" : ""}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: motion });
        await flow(page, url);
        await page.waitForTimeout(800);
        mkdirSync(DIR, { recursive: true });
        await page.close();
        await page.video()?.saveAs(path.join(DIR, `${name}${motion === "reduce" ? "-reduced" : ""}-${build}.webm`));
      });

/**
 * Close-ups: the scene of one synthetic job in the component gallery, frame by frame from the press
 * that brings the next record. `<dir>/closeups/<build>/<step>-<ms>.png`. A build without the stepper
 * (0.1.12) has none.
 */
const CLOSEUPS: [string, number][] = [
  ["02-specification-to-agent", 3],
  ["03-changes-to-validation", 4],
  ["04-result-to-delivery", 5],
  ["05-pull-request-to-you", 6],
  ["06-stopped-at-validation", 7],
  ["07-back-to-a-next-attempt", 8],
];
for (const [build, url] of BUILDS)
  for (const motion of ["no-preference", "reduce"] as const)
    test(`close-ups of the handoff on ${build}${motion === "reduce" ? ", reduced motion" : ""}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.goto(`${url}/preview.html?view=gallery`);
      const scene = page.locator("#g-actor-scene");
      if (!(await scene.isVisible().catch(() => false))) return;
      await scene.scrollIntoViewIfNeeded();
      await page.waitForTimeout(1_300);
      const out = path.join(DIR, "closeups", `${build}${motion === "reduce" ? "-reduced" : ""}`);
      mkdirSync(out, { recursive: true });
      let at = 1;
      for (const [name, step] of CLOSEUPS) {
        while (at < step - 1) {
          await page.locator('[data-step="next"]').click();
          await page.waitForTimeout(700);
          at += 1;
        }
        await page.locator('[data-step="next"]').click();
        at += 1;
        const began = Date.now();
        for (const ms of [40, 140, 260, 400, 700]) {
          await page.waitForTimeout(Math.max(0, ms - (Date.now() - began)));
          await scene.screenshot({ path: path.join(out, `${name}-${String(ms).padStart(3, "0")}ms.png`) });
        }
      }
      await page.close();
    });
