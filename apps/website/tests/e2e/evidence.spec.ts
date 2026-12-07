import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Evidence capture for a pull request, not a behaviour test: runs only with EVIDENCE=<dir>.
const DIR = process.env.EVIDENCE;
test.skip(!DIR, "set EVIDENCE=<dir> to capture");

test("motion storyboard: every workflow state, then the reduced-motion settle", async ({
  page,
}) => {
  mkdirSync(`${DIR}/motion`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const wf = page.getByTestId("flagship-workflow");
  await wf.screenshot({ path: `${DIR}/motion/workflow-0-ready.png` });
  for (let i = 1; i <= 5; i++) {
    await page.getByTestId("workflow-next").click();
    await expect(wf).toHaveAttribute("data-stage", String(i - 1));
    await page.waitForTimeout(700); // let the 520 ms progress and 240 ms state transitions finish
    await wf.screenshot({ path: `${DIR}/motion/workflow-${i}-stage.png` });
  }
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByTestId("workflow-reset").click();
  await page.getByTestId("workflow-play").click();
  await wf.screenshot({ path: `${DIR}/motion/workflow-reduced-motion-settled.png` });
});

test("playback states in both themes: ready, playing, paused, complete", async ({ page }) => {
  mkdirSync(`${DIR}/motion`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const wf = page.getByTestId("flagship-workflow");
    const mode = page.getByTestId("workflow-mode");
    const shot = async (name: string) => {
      await page.mouse.move(0, 0); // no hover state in the capture
      await page.waitForTimeout(600); // real time: let the 240 ms state transitions finish
      await wf.screenshot({ path: `${DIR}/motion/workflow-${name}.${scheme}.png` });
    };
    await shot("ready");
    await page.getByTestId("workflow-play").click();
    await expect(mode).toHaveText("Playing");
    await shot("playing");
    await page.getByTestId("workflow-play").click();
    await expect(mode).toHaveText("Paused");
    await shot("paused");
    await page.getByTestId("workflow-play").click();
    await page.clock.runFor(4 * 2400);
    await expect(mode).toHaveText("Complete");
    await shot("complete");
  }
});

test("interaction states: policy deny, artifact failure, benchmark metric change", async ({
  page,
}) => {
  mkdirSync(`${DIR}/motion`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/showcase");
  await page.waitForLoadState("networkidle");
  const policy = page.getByTestId("policy-explorer");
  await policy.getByText("Publish over a remote branch").click();
  await page.waitForTimeout(400);
  await policy.screenshot({ path: `${DIR}/motion/policy-deny.png` });
  const a = page.getByTestId("artifact-lifecycle");
  await a.getByRole("button", { name: "Tamper one byte" }).click();
  await a.getByTestId("artifact-verify").click();
  await page.waitForTimeout(400);
  await a.screenshot({ path: `${DIR}/motion/artifact-integrity-failure.png` });
  await page.goto("/benchmarks");
  await page.getByText("Elapsed time", { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page
    .getByTestId("benchmark-explorer")
    .screenshot({ path: `${DIR}/motion/benchmark-metric-elapsed.png` });
});

test("motion recording and accessibility tree of the workflow", async ({ browser }) => {
  mkdirSync(`${DIR}/motion`, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
    recordVideo: { dir: `${DIR}/motion`, size: { width: 1280, height: 800 } },
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const wf = page.getByTestId("flagship-workflow");
  const trees: string[] = [`# ready\n${await wf.ariaSnapshot()}`];
  await page.getByTestId("workflow-play").click();
  for (let i = 0; i < 5; i++) {
    await expect(wf).toHaveAttribute("data-stage", String(i), { timeout: 4000 });
    await page.waitForTimeout(400);
    trees.push(`# stage ${i + 1}\n${await wf.ariaSnapshot()}`);
    if (i < 4) await expect(wf).toHaveAttribute("data-stage", String(i + 1), { timeout: 4000 });
  }
  await page.waitForTimeout(800);
  await context.close(); // finalizes the video file
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${DIR}/motion/workflow-accessibility-tree.yaml`, `${trees.join("\n\n")}\n`);
});
