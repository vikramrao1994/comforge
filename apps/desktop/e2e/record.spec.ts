/**
 * Short recordings of the window's state transitions, over synthetic data (the preview's fake
 * bridge stands in for the engine; every state change below is a change of its records, read by
 * the window's own four-second refresh). Fixture evidence, never a live run. On demand only:
 * `DESKTOP_RECORD=1 bunx playwright test e2e/record.spec.ts --project=chromium`; the videos are in
 * test-results/<test>/video.webm.
 */
import { expect, type Page, test } from "@playwright/test";

test.skip(!process.env.DESKTOP_RECORD, "set DESKTOP_RECORD=1 to record");
test.use({ video: { mode: "on", size: { width: 1180, height: 780 } }, viewport: { width: 1180, height: 780 } });
test.setTimeout(120_000);

const open = async (page: Page, scenario: string, view?: string) => {
  await page.goto(`/preview.html?scenario=${scenario}${view ? `&view=${view}` : ""}`);
  await expect(page.locator("h1")).toBeVisible();
  await page.waitForTimeout(800);
};
const press = async (page: Page, name: string | RegExp, within?: ReturnType<Page["locator"]>) => {
  await (within ?? page).getByRole("button", { name }).first().focus();
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
};
/** Changes the synthetic records, as the engine would, and waits for the next refresh. */
const record = async (page: Page, change: string) => {
  await page.evaluate(change);
  await page.waitForTimeout(4600);
};
const JOB = `(id, over) => { const f = window.__fake; f.state.jobs = f.state.jobs.map((j) => j.jobId === id ? { ...j, ...over, updatedAt: new Date().toISOString() } : j); }`;

for (const motion of ["no-preference", "reduce"] as const)
  test(`approval, then running, verifying, delivering and a pull request (${motion === "reduce" ? "reduced motion" : "motion"})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox");
    const id = await page.evaluate(
      () =>
        (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string }[] } } }).__fake.state.jobs.find(
          (j) => j.state === "awaiting_authorization",
        )?.jobId,
    );
    await press(page, /Review approval/);
    await press(page, /Approve 1 launch/);
    const step = (over: string) => record(page, `(${JOB})(${JSON.stringify(id)}, ${over})`);
    await step(`{ state: "ready", reason: null, authorized: true }`);
    await step(`{ state: "running", attempts: 1 }`);
    await step(`{ state: "verifying" }`);
    await step(`{ state: "delivering" }`);
    await step(`{ state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } }`);
  });

test("a question answered, then a blocked job retried", async ({ page }) => {
  await open(page, "question");
  await press(page, /^Answer/);
  await page.getByLabel("Your answer").fill("Version 2, the current one.");
  await page.waitForTimeout(600);
  await press(page, /Send answer/);
  await page.waitForTimeout(1500);
  await open(page, "inbox", "blocked");
  await page.waitForTimeout(1200);
  await press(page, /Retry/);
  await page.waitForTimeout(1500);
});

test("a policy edit whose write is refused as stale keeps the draft", async ({ page }) => {
  await open(page, "inbox", "repository");
  await page.locator("summary", { has: page.locator("#policy-editor") }).focus();
  await page.keyboard.press("Enter");
  const editor = page.locator('[aria-labelledby="policy-editor"]');
  await editor.scrollIntoViewIfNeeded();
  await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
  await press(page, "Use these commands", editor);
  await press(page, "Preview changes", editor);
  await page.evaluate(() => {
    (window as unknown as { __fake: { state: { fail: Record<string, unknown> } } }).__fake.state.fail.repositoryApply = {
      code: "plan-stale",
      message: "that is not the preview you reviewed",
      detail: {},
    };
  });
  await press(page, /Write file/, editor);
  await page.waitForTimeout(2000);
});

test("the engine disconnects, and the window says it is out of date, then recovers", async ({ page }) => {
  await open(page, "inbox");
  await record(page, `window.__fake.state.fail.runtimeState = { code: "engine-lost", message: "the engine stopped", detail: {} }`);
  await page.waitForTimeout(1500);
  await record(page, "window.__fake.state.fail.runtimeState = undefined");
});

test("an update is downloaded and installed", async ({ page }) => {
  await open(page, "update", "settings");
  await page.locator('[aria-labelledby="app-updates"]').scrollIntoViewIfNeeded();
  await press(page, /Download 0.1.2/);
  await press(page, /Install and restart/);
  await page.waitForTimeout(1500);
});

test("navigation between screens, and back to the row that was opened", async ({ page }) => {
  await open(page, "smoke");
  for (const name of ["Workflows", "Executions", "Repositories", "Settings", "Overview"]) {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1000);
  }
  await page.locator(".job-row [data-open]").nth(2).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1800);
  await press(page, /^Inbox$/);
  await page.waitForTimeout(1200);
});

test("onboarding: the setup stages and the GitHub sign-in code", async ({ page }) => {
  await open(page, "signin", "setup");
  await page.locator("details.setup-dispatcher > summary").click();
  await press(page, /Sign in with GitHub/);
  await page.waitForTimeout(2000);
});

// ── The workspace (#196) ────────────────────────────────────────────────────────────────────
type FakeWindow = { __fake: { state: Record<string, unknown> & { fail: Record<string, unknown>; events: unknown[]; jobs: { jobId: string }[] } } };
const writeSpec = async (page: Page) => {
  await press(page, /^New$/);
  await page.locator("#spec-ticket").fill("WIDGET-57");
  await page.locator("#spec-title").fill("Retry the importer once on rate limits");
  await page.locator("#spec-body").fill("## Objective\n\nRetry **once** on a `429`, then stop.\n\n## Acceptance\n\n- [ ] A test reproduces it\n");
  await page.waitForTimeout(600);
};

for (const motion of ["no-preference", "reduce"] as const) {
  const label = motion === "reduce" ? "reduced motion" : "motion";
  test(`a specification published, its answer lost, then checked and found, never resent (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox");
    await writeSpec(page);
    await press(page, "Review publication");
    await page.evaluate(() => {
      (window as unknown as FakeWindow).__fake.state.fail.repositoryApply = { code: "engine-timeout", message: "no answer", detail: {} };
    });
    await press(page, /^Publish/);
    await expect(page.getByText("Whether it was published is unknown")).toBeVisible();
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      const s = (window as unknown as FakeWindow).__fake.state;
      s.fail.repositoryApply = undefined;
      s.published = 57;
    });
    await press(page, "Check GitHub");
    await expect(page.getByText("Already published as #57").first()).toBeVisible();
    await page.waitForTimeout(1500);
  });

  test(`a job that blocks arrives as a toast and in the activity history (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox");
    await record(
      page,
      `(() => { const f = window.__fake; const j = f.state.jobs[0]; f.state.events.push({ eventId: j.jobId + ":99", jobId: j.jobId, sequence: 99, at: new Date().toISOString(), type: "transition", repository: j.repository, ticket: j.ticket, from: "running", to: "blocked" }); })()`,
    );
    await expect(page.locator(".toast").first()).toBeVisible();
    await page.waitForTimeout(1200);
    await press(page, /^Activity/);
    await page.waitForTimeout(1500);
  });

  test(`files attached to the published issue as their own reviewed step (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox");
    await writeSpec(page);
    await press(page, /Add files/);
    await press(page, "Review publication");
    await press(page, /^Publish/);
    await press(page, "Review attachments");
    await press(page, /^Attach/);
    await expect(page.getByText("Attached").first()).toBeVisible();
    await page.waitForTimeout(1500);
  });
}

// ── Issue #208: the execution focus, files, the question, a reconnect ───────────────────────
const events = (from: number, count: number) =>
  `(() => { const f = window.__fake; const j = f.state.jobs.find((x) => x.state === "running"); for (let i = 0; i < ${count}; i += 1) f.state.events.push({ eventId: j.jobId + ":" + (${from} + i), jobId: j.jobId, sequence: ${from} + i, at: new Date(Date.now() + i * 1000).toISOString(), type: "transition", repository: j.repository, ticket: j.ticket, from: "step-" + (${from} + i), to: "step-" + (${from} + i + 1) }); })()`;

for (const motion of ["no-preference", "reduce"] as const) {
  const label = motion === "reduce" ? "reduced motion" : "motion";
  test(`#208 the agent asks, the answer is written, kept, sent once and recorded (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox", "running");
    const id = await page.evaluate(
      () => (window as unknown as FakeWindow).__fake.state.jobs.find((j) => (j as unknown as { state: string }).state === "running")?.jobId,
    );
    await record(
      page,
      `(${JOB})(${JSON.stringify(id)}, { reason: "awaiting-answer", intervention: { requestId: "req-${"7".repeat(32)}", kind: "question", state: "pending", text: "Two API versions are documented. Which one should the guide describe?", expiresAt: new Date(Date.now() + 3600000).toISOString() } })`,
    );
    await page.locator("#answer").focus();
    await page.keyboard.type("Version 2, the one the importer calls.", { delay: 25 });
    await page.waitForTimeout(600);
    await press(page, /^Overview/);
    await page.waitForTimeout(800);
    await press(page, /^Answer: /);
    await page.waitForTimeout(800);
    await page.locator("#answer").focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForTimeout(1200);
    await record(page, `(${JOB})(${JSON.stringify(id)}, { reason: null, intervention: null })`);
    await page.waitForTimeout(1200);
  });

  test(`#208 the activity log follows new rows until the person scrolls back, then counts them (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "inbox", "running");
    await page.getByRole("tab", { name: /^Activity/ }).scrollIntoViewIfNeeded();
    await record(page, events(100, 14));
    await page.locator(".feed-scroll").focus();
    await page.keyboard.press("Home");
    await page.waitForTimeout(600);
    await record(page, events(200, 3));
    await page.waitForTimeout(800);
    await press(page, /Jump to latest/);
    await page.waitForTimeout(1200);
  });

  test(`#208 a job's files: a mockup drawn, a PDF, a large recording cancelled then played, a refusal (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "artifacts", "files");
    await press(page, "Open inbox-mockup.png");
    const viewer = page.locator("dialog.artifact-viewer");
    const file = async (name: string) => {
      await viewer.locator(".viewer-file", { hasText: name }).focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1500);
    };
    await page.keyboard.press("+");
    await page.waitForTimeout(800);
    await page.keyboard.press("0");
    await file("execution-focus-concept.html");
    await viewer.getByRole("radio", { name: "Phone" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    await press(page, "Details and provenance", viewer);
    await page.waitForTimeout(1200);
    await press(page, "Details and provenance", viewer);
    await file("release-notes.pdf");
    await page.keyboard.press("PageDown");
    await page.waitForTimeout(1000);
    await page.evaluate(() => Object.assign((window as unknown as FakeWindow).__fake.state, { partMs: 450 }));
    await file("full-walkthrough.webm");
    await press(page, "Cancel", viewer);
    await page.evaluate(() => Object.assign((window as unknown as FakeWindow).__fake.state, { partMs: 120 }));
    await press(page, "Read it", viewer);
    await page.waitForTimeout(2500);
    await viewer.locator("video").evaluate((v) => {
      (v as HTMLVideoElement).muted = true;
      void (v as HTMLVideoElement).play();
    });
    await page.waitForTimeout(2200);
    await file("old-mockup.png");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
  });

  test(`#208 offline, then reconnected: out of date said once, nothing shown as working (${label})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, "large");
    await record(page, `window.__fake.state.fail["read:status"] = { code: "engine-lost", message: "the engine stopped", detail: {} }`);
    await page.waitForTimeout(1200);
    await record(page, `window.__fake.state.fail["read:status"] = undefined`);
    await page.waitForTimeout(1200);
  });
}
