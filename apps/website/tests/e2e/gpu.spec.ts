/// <reference types="@webgpu/types" />
import { expect, type Page, test } from "@playwright/test";

// The hero's WebGPU drawing (#227, R4): when it may be shown, and that whatever
// goes wrong leaves the page's own picture. Speed and looks are measured on real hardware
// (docs/reports/homepage-008.md), not here.
// A software device takes seconds for what a real one does in one frame: one test at a time, with room.
test.describe.configure({ mode: "serial", timeout: 120_000 });
const lit = (page: Page) =>
  expect(stage(page)).toHaveAttribute("data-lit", "true", { timeout: 30_000 });
const scene = (page: Page) => page.getByTestId("context-scene");
const stage = (page: Page) => page.getByTestId("stage");
const step = (page: Page, name: string) => scene(page).getByRole("tab", { name }).click();

/** Counts devices and submissions, and lets a test break the next ones. */
async function open(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      T: { made: number; alive: number; submits: number; device?: GPUDevice; fault?: string };
    };
    w.T = { made: 0, alive: 0, submits: 0 };
    const adapter = GPU.prototype.requestAdapter;
    GPU.prototype.requestAdapter = function (...a) {
      if (w.T.fault === "silent") return new Promise(() => {});
      return adapter.apply(this, a);
    };
    const device = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...a) {
      if (w.T.fault === "refused") throw new Error("refused");
      const d = await device.apply(this, a);
      w.T.made++;
      w.T.alive++;
      w.T.device = d;
      void d.lost.then(() => w.T.alive--);
      return d;
    };
    const submit = GPUQueue.prototype.submit;
    GPUQueue.prototype.submit = function (buffers) {
      w.T.submits++;
      if (w.T.fault === "throws") throw new Error("submit");
      const out = submit.call(this, buffers);
      // A command that the device finds invalid, reported later and to nobody's promise.
      if (w.T.fault === "invalid") w.T.device?.createBuffer({ size: 4, usage: 0xffff });
      return out;
    };
  });
  await page.goto("/");
  await expect(scene(page).getByRole("tab", { name: "Build" })).toBeEnabled();
  expect(await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()))).toBe(true);
}
const told = (page: Page) =>
  page.evaluate(() => {
    const { made, alive, submits } = (
      window as unknown as { T: { made: number; alive: number; submits: number } }
    ).T;
    return { made, alive, submits };
  });
const fault = (page: Page, kind?: string) =>
  page.evaluate((k) => {
    (window as unknown as { T: { fault?: string } }).T.fault = k;
  }, kind);
/** The page's own picture, whole and in view, with nothing over it. */
async function plain(page: Page) {
  await expect(stage(page)).not.toHaveAttribute("data-moving");
  await expect(stage(page)).not.toHaveAttribute("data-lit");
  await expect(page.locator(".stage-canvas")).toHaveCount(0);
  await expect(stage(page).locator("svg")).toHaveCSS("visibility", "visible");
}

test("covers the page's picture from its first good frame, rests, and goes with the scene", async ({
  page,
}) => {
  await open(page);
  expect((await told(page)).made).toBe(0);
  await step(page, "Blocked");
  await lit(page);
  await expect(stage(page)).not.toHaveAttribute("data-moving");
  await expect(stage(page).locator("svg")).toHaveCSS("visibility", "hidden");
  // The agent is there, as the reader sees it: its colour where it stands, the page's beside it.
  await page.waitForTimeout(300); // the fade has ended
  const size = await page
    .locator(".stage-canvas")
    .evaluate((c: HTMLCanvasElement) => c.width * c.height);
  expect(size).toBeLessThanOrEqual(512 * 384 * 1.01);
  const shot = (await stage(page).locator(".stage-box").screenshot()).toString("base64");
  const [body, beside] = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const x = c.getContext("2d") as CanvasRenderingContext2D;
    x.drawImage(image, 0, 0);
    const at = (u: number, v: number) =>
      [...x.getImageData(Math.round(u * c.width), Math.round(v * c.height), 1, 1).data].slice(0, 3);
    return [at(62 / 470, 0.79), at(0.5, 0.1)];
  }, shot);
  expect(beside).toEqual([255, 255, 255]);
  expect(Math.max(...(body ?? [])) - Math.min(...(body ?? []))).toBeGreaterThan(40);
  // At rest nothing is submitted.
  const { submits } = await told(page);
  await page.waitForTimeout(800);
  expect((await told(page)).submits).toBe(submits);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await plain(page);
  await expect.poll(async () => (await told(page)).alive).toBe(0);
});

for (const [kind, name] of [
  ["refused", "a device that is refused"],
  ["silent", "an adapter that never answers"],
  ["throws", "a frame that throws"],
  ["invalid", "a frame that the device finds invalid"],
] as const)
  test(`${name} leaves the page's picture, and the next step tries again`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await open(page);
    await fault(page, kind);
    await step(page, "Verify");
    // The movement ends whatever the drawing does; a silent adapter is given up after a while.
    await expect(stage(page)).not.toHaveAttribute("data-moving");
    await expect(page.locator(".stage-canvas")).toHaveCount(0, { timeout: 20_000 });
    await plain(page);
    await expect(stage(page).locator(".i8")).toHaveCount(2);
    expect(errors).toEqual([]);
    await fault(page);
    await step(page, "Blocked");
    await lit(page);
  });

test("a device lost in the middle of a movement, a theme change and reduced motion each bring the picture back", async ({
  page,
}) => {
  await open(page);
  const lose = () =>
    page.evaluate(() => (window as unknown as { T: { device: GPUDevice } }).T.device.destroy());
  await step(page, "Blocked");
  await lit(page);
  await step(page, "Verify");
  await page.waitForTimeout(150);
  await lose();
  await plain(page);
  for (const change of [
    () => page.emulateMedia({ colorScheme: "dark" }),
    () => page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" }),
  ]) {
    await step(page, "Plan");
    await step(page, "Verify");
    await lit(page);
    await change();
    await plain(page);
  }
  await expect.poll(async () => (await told(page)).alive).toBe(0);
});

test("leaving and coming back holds one device at most, and none on another page", async ({
  page,
}) => {
  await open(page);
  for (let i = 0; i < 6; i++) {
    await step(page, "Verify");
    if (i % 2) await lit(page);
    expect((await told(page)).alive).toBeLessThanOrEqual(1);
    await page.locator("header").getByRole("link", { name: "Workflows" }).click();
    await page.waitForURL(/\/workflows/);
    await expect.poll(async () => (await told(page)).alive).toBe(0);
    await page.goBack();
    await expect(scene(page).getByRole("tab", { name: "Build" })).toBeEnabled();
  }
});
