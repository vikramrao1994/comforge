/**
 * Motion evidence (issue #201, R15): short recordings and timestamped frame bursts of the window's
 * transitions, over synthetic data (the preview's fake bridge stands in for the engine; every state
 * change below is a change of its records, read by the window's own refresh). Fixture evidence,
 * never a live run. On demand only, the same file before and after a change:
 * `DESKTOP_MOTION=<dir> bunx playwright test e2e/motion.spec.ts --project=chromium`
 * writes <dir>/<scene>/frame-<ms>.png (milliseconds after the change was first on screen) and
 * <dir>/timings.jsonl; the videos stay in test-results.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_MOTION;
test.skip(!DIR, "set DESKTOP_MOTION=<dir> to record motion");
test.use({ video: { mode: "on", size: { width: 1280, height: 800 } }, viewport: { width: 1280, height: 800 } });
test.setTimeout(180_000);

type Probe = { kind: "heading" | "selected" | "text" | "button" | "dialog"; value: string };
/** Whether the change is on screen (one predicate, its argument passed; the page's CSP allows no eval). */
const painted = ({ kind, value }: Probe) => {
  if (kind === "heading") return document.querySelector("h1")?.textContent?.trim() === value;
  if (kind === "selected") return [...document.querySelectorAll('.lane [role="tab"][aria-selected="true"]')].some((t) => t.textContent?.includes(value));
  if (kind === "text") return document.body.textContent?.includes(value) ?? false;
  if (kind === "button") return [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === value);
  const [selector, open] = value.split("|");
  return (document.querySelector(selector as string) as HTMLDialogElement | null)?.open === (open === "open");
};

const open = async (page: Page, view?: string) => {
  await page.goto(`/preview.html?scenario=inbox${view ? `&view=${view}` : ""}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(800);
};
/** Changes one job's synthetic record, as the engine would; the window reads it on its next refresh. */
const change = (page: Page, id: string | undefined, over: Record<string, unknown>) =>
  page.evaluate(
    ([jobId, patch]) => {
      const f = (window as unknown as { __fake: { state: { jobs: { jobId: string }[] } } }).__fake;
      f.state.jobs = f.state.jobs.map((j) => (j.jobId === jobId ? { ...j, ...(patch as object), updatedAt: new Date().toISOString() } : j));
    },
    [id, over] as const,
  );
const running = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string }[] } } }).__fake.state.jobs.find((j) => j.state === "running")?.jobId,
  );

/** Acts, waits until the result is on screen, then takes a burst of frames with their times. */
async function burst(page: Page, scene: string, act: () => Promise<unknown>, probe: Probe) {
  const out = path.join(DIR as string, scene);
  mkdirSync(out, { recursive: true });
  await act();
  await page.waitForFunction(painted, probe, { polling: "raf", timeout: 15_000 });
  const seen = await page.evaluate(() => performance.now());
  const frames: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    const at = Math.round((await page.evaluate(() => performance.now())) - seen);
    await page.screenshot({ path: path.join(out, `frame-${String(at).padStart(4, "0")}.png`) });
    frames.push(at);
  }
  appendFileSync(path.join(DIR as string, "timings.jsonl"), `${JSON.stringify({ scene, frames })}\n`);
}

test("navigation: Overview, Workflows, Executions and back", async ({ page }) => {
  await open(page);
  for (const name of ["Workflows", "Executions", "Overview"])
    await burst(
      page,
      `navigate-${name.toLowerCase()}`,
      () =>
        page
          .getByRole("navigation", { name: "Main" })
          .getByRole("button", { name: new RegExp(`^${name}`) })
          .click(),
      { kind: "heading", value: name },
    );
});

test("a job progresses: verifying, delivering, a pull request ready", async ({ page }) => {
  await open(page, "running");
  const id = await running(page);
  await burst(page, "progress-verifying", () => change(page, id, { state: "verifying" }), { kind: "selected", value: "Validate" });
  await burst(page, "progress-delivering", () => change(page, id, { state: "delivering" }), { kind: "selected", value: "Delivery" });
  await burst(page, "progress-pr-ready", () => change(page, id, { state: "completed", pullRequest: 61, cleanup: { state: "awaiting-merge" } }), {
    kind: "selected",
    value: "Review",
  });
});

test("a question arrives, then the job fails and is retried", async ({ page }) => {
  await open(page, "running");
  const id = await running(page);
  await burst(
    page,
    "question",
    () =>
      change(page, id, {
        intervention: { requestId: "q-1", kind: "question", state: "pending", text: "Which retry limit should the importer use?", expiresAt: null },
      }),
    { kind: "text", value: "Which retry limit" },
  );
  await burst(page, "failed", () => change(page, id, { intervention: null, state: "failed", reason: "verification-failed" }), {
    kind: "button",
    value: "Retry",
  });
  await burst(page, "retried", () => change(page, id, { state: "ready", reason: null, attempts: 2 }), { kind: "selected", value: "Agent" });
});

test("dialogs: the palette and the activity sheet open and close", async ({ page }) => {
  await open(page);
  await burst(page, "palette-open", () => page.keyboard.press("ControlOrMeta+k"), { kind: "dialog", value: "dialog.palette|open" });
  await burst(page, "palette-close", () => page.keyboard.press("Escape"), { kind: "dialog", value: "dialog.palette|closed" });
  await burst(page, "activity-open", () => page.getByRole("button", { name: /^Activity/ }).click(), { kind: "dialog", value: "dialog.sheet|open" });
});
