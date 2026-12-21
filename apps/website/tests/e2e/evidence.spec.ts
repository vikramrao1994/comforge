import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

// Evidence capture for a pull request, not a behaviour test: runs only with EVIDENCE=<dir>.
const DIR = process.env.EVIDENCE;
test.skip(!DIR, "set EVIDENCE=<dir> to capture");

const playground = (page: Page) => page.getByTestId("workflow-playground");
const ready = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("workflow-play")).toBeEnabled();
};
const SCENARIOS = [
  "Feature delivery",
  "Policy violation",
  "Interrupted delivery",
  "Failing CI",
  "Parallel work",
  "Agent handoff",
];

test("storyboard: every scenario's stages, both themes, then the reduced-motion settle", async ({
  page,
}) => {
  test.setTimeout(180_000); // six scenarios, two themes, a picture per stage
  mkdirSync(`${DIR}/motion`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/workflows");
    await ready(page);
    for (const [i, name] of SCENARIOS.entries()) {
      await page.getByRole("button", { name }).click();
      const steps = await page.getByTestId("playground-rail").locator("li").count();
      for (let s = 0; s < steps; s++) {
        if (s > 0) await page.getByTestId("workflow-next").click();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(450); // real time: let the 240 ms state transitions finish
        if (scheme === "light" || s === 0 || s === steps - 1)
          await playground(page).screenshot({
            path: `${DIR}/motion/playground-${i + 1}-${s + 1}.${scheme}.png`,
          });
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Feature delivery" }).click();
  await page.getByTestId("workflow-play").click();
  await playground(page).screenshot({
    path: `${DIR}/motion/playground-reduced-motion-settled.png`,
  });
});

test("interaction states: policy deny, artifact failure, benchmark metric change", async ({
  page,
}) => {
  mkdirSync(`${DIR}/motion`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workflows");
  await page.waitForLoadState("networkidle");
  await page.locator("#policy > summary").click();
  const policy = page.getByTestId("policy-explorer");
  await policy.getByText("Publish over a remote branch").click();
  await page.waitForTimeout(400);
  await policy.screenshot({ path: `${DIR}/motion/policy-deny.png` });
  await page.locator("#artifacts > summary").click();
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

for (const motion of ["no-preference", "reduce"] as const)
  test(`recording: the playground by keyboard alone, a shared link, then Play (${motion === "reduce" ? "reduced motion" : "motion"})`, async ({
    browser,
  }) => {
    mkdirSync(`${DIR}/motion`, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: motion,
      recordVideo: { dir: `${DIR}/motion/${motion}`, size: { width: 1280, height: 800 } },
    });
    const page = await context.newPage();
    await page.goto("/workflows?scenario=handoff&step=1#playground");
    await ready(page);
    const trees: string[] = [`# handoff, step 1\n${await playground(page).ariaSnapshot()}`];
    await page.getByTestId("playground-rail").locator('[aria-current="step"]').focus();
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(900);
      await page.keyboard.press("ArrowRight");
    }
    trees.push(`# handoff, last step\n${await playground(page).ariaSnapshot()}`);
    await page.waitForTimeout(900);
    await page.getByRole("button", { name: "Policy violation" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    await page.getByTestId("workflow-play").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(motion === "reduce" ? 1500 : 6 * 3200 + 800);
    trees.push(`# policy violation after Play\n${await playground(page).ariaSnapshot()}`);
    await context.close(); // finalizes the video file
    if (motion === "no-preference")
      writeFileSync(`${DIR}/motion/playground-accessibility-tree.yaml`, `${trees.join("\n\n")}\n`);
  });
