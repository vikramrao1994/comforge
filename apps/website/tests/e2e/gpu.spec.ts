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
      T: {
        asked: number;
        made: number;
        alive: number;
        submits: number;
        device?: GPUDevice;
        fault?: string;
        answer?: () => void;
      };
    };
    w.T = { asked: 0, made: 0, alive: 0, submits: 0 };
    const adapter = GPU.prototype.requestAdapter;
    GPU.prototype.requestAdapter = function (...a) {
      w.T.asked++;
      if (w.T.fault === "silent") return new Promise(() => {});
      if (w.T.fault === "late")
        return new Promise((done) => {
          w.T.answer = () => done(adapter.apply(this, a));
        });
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
    const { asked, made, alive, submits } = (
      window as unknown as { T: { asked: number; made: number; alive: number; submits: number } }
    ).T;
    return { asked, made, alive, submits };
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
  ["throws", "a frame that throws"],
  ["invalid", "a frame that the device finds invalid"],
] as const)
  test(`${name} leaves the page's picture, and the next step tries again`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await open(page);
    await fault(page, kind);
    await step(page, "Verify");
    // The movement ends whatever the drawing does.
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
  // A size is read once: after a resize the page's own picture is there, at the new size.
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await step(page, "Plan");
  await lit(page);
  await page.setViewportSize({ width: 1100, height: 800 });
  await plain(page);
  await expect.poll(async () => (await told(page)).alive).toBe(0);
});

test("an adapter that never answers is given up, and not asked again while it is silent", async ({
  page,
}) => {
  await open(page);
  await fault(page, "silent");
  await step(page, "Verify");
  await expect(page.locator(".stage-canvas")).toHaveCount(0, { timeout: 20_000 });
  await plain(page);
  const { asked } = await told(page);
  await fault(page);
  // The unanswered request could still make a device: a second one beside it is not asked for.
  await step(page, "Blocked");
  await step(page, "Plan");
  await plain(page);
  expect(await told(page)).toMatchObject({ asked, made: 0 });
});

test("leaving while the device is on its way: whole at once, nothing drawn later, and the late device is let go", async ({
  page,
}) => {
  await open(page);
  await fault(page, "late");
  await page.getByTestId("scene-play").click();
  await expect(stage(page)).toHaveAttribute("data-moving", "true");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await plain(page);
  await page.evaluate(() => (window as unknown as { T: { answer: () => void } }).T.answer());
  await expect.poll(async () => (await told(page)).made, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await told(page)).alive).toBe(0);
  await page.waitForTimeout(500);
  await plain(page);
  expect((await told(page)).submits).toBe(0);
  await expect(scene(page)).toHaveAttribute("data-scene", "plan");
  // The next press begins anew.
  await page.evaluate(() => window.scrollTo(0, 0));
  await fault(page);
  await step(page, "Build");
  await lit(page);
});

test("Stop in the middle of a movement lets it end, and then nothing is drawn", async ({
  page,
}) => {
  await open(page);
  await step(page, "Build");
  await lit(page);
  await page.getByTestId("scene-play").click();
  await page.waitForTimeout(150);
  await page.getByTestId("scene-stop").click();
  await expect(stage(page)).not.toHaveAttribute("data-moving");
  await page.waitForTimeout(300);
  const { submits } = await told(page);
  await page.waitForTimeout(3_800);
  expect((await told(page)).submits).toBe(submits);
  await expect(scene(page)).toHaveAttribute("data-scene", "plan");
});

test("a failure while playing lasts for that playing: the steps after it are the page's own", async ({
  page,
}) => {
  await open(page);
  await fault(page, "refused");
  await page.getByTestId("scene-play").click();
  // Not until the first step has ended: on a slow device the second would be over by then.
  await expect.poll(async () => (await told(page)).asked).toBeGreaterThan(1);
  await expect(page.locator(".stage-canvas")).toHaveCount(0, { timeout: 3_000 });
  const { asked } = await told(page);
  await fault(page);
  await expect(scene(page)).toHaveAttribute("data-scene", "build", { timeout: 8_000 });
  await expect(stage(page)).toHaveAttribute("data-moving", "true");
  await plain(page);
  expect(await told(page)).toMatchObject({ asked, made: 0 });
  // Another press is another try.
  await step(page, "Verify");
  await lit(page);
});

test("a step chosen while the device is on its way is the one that is drawn, by one device", async ({
  page,
}) => {
  await open(page);
  await fault(page, "late");
  await step(page, "Blocked");
  await step(page, "Verify");
  await step(page, "Plan");
  await fault(page);
  await page.evaluate(() => (window as unknown as { T: { answer: () => void } }).T.answer());
  await lit(page);
  expect(await told(page)).toMatchObject({ made: 1, alive: 1 });
  await expect(scene(page)).toHaveAttribute("data-scene", "plan");
});

test("a visit that comes while an earlier request is unanswered does not ask for a second device", async ({
  page,
}) => {
  await open(page);
  await fault(page, "late");
  for (let i = 0; i < 3; i++) {
    await step(page, "Verify");
    await page.locator("header").getByRole("link", { name: "Workflows" }).click();
    await page.waitForURL(/\/workflows/);
    await page.goBack();
    await expect(scene(page).getByRole("tab", { name: "Build" })).toBeEnabled();
  }
  const { asked } = await told(page);
  expect(asked).toBe(2); // the test's own probe, and one of the page's
  await fault(page);
  await page.evaluate(() => (window as unknown as { T: { answer: () => void } }).T.answer());
  await expect.poll(async () => (await told(page)).made, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await told(page)).alive).toBe(0);
  await step(page, "Verify");
  await lit(page);
  expect(await told(page)).toMatchObject({ made: 2, alive: 1 });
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

test("when the device is lost in the middle of a movement the picture goes on from the same moment", async ({
  page,
}) => {
  await open(page);
  await step(page, "Plan");
  await lit(page);
  await step(page, "Deliver");
  await page.waitForTimeout(500);
  // The token's place in the frame where the canvas goes, and in those after it.
  const seen = await page.evaluate(
    () =>
      new Promise<{ x: number; moving: boolean }[]>((done) => {
        const out: { x: number; moving: boolean }[] = [];
        const root = document.querySelector("[data-testid=stage]") as HTMLElement;
        const look = () => {
          const r = root.querySelector("[data-part=token] rect");
          if (!root.dataset.lit)
            out.push({ x: Number(r?.getAttribute("x")), moving: !!root.dataset.moving });
          if (out.length < 5) requestAnimationFrame(look);
          else done(out);
        };
        (window as unknown as { T: { device: GPUDevice } }).T.device.destroy();
        requestAnimationFrame(look);
      }),
  );
  // Still on its way, not whole at once: neither at the end of its way nor back at its start.
  expect(seen[0]?.moving).toBe(true);
  for (let i = 1; i < seen.length; i++)
    expect(Math.abs((seen[i]?.x ?? 0) - (seen[i - 1]?.x ?? 0))).toBeLessThan(60);
  await plain(page);
});

test("what stands over the canvas goes with the movement: names travel, and a failure is said when it is seen", async ({
  page,
}) => {
  await open(page);
  await step(page, "Build");
  await lit(page);
  await page.waitForTimeout(1_800);
  const seen = await page.evaluate(
    () =>
      new Promise<{ left: number; stop: boolean; lit: boolean; at: number }[]>((done) => {
        const root = document.querySelector("[data-testid=stage]") as HTMLElement;
        const tab = document.querySelector("#handoff-stop") as HTMLElement;
        const out: { left: number; stop: boolean; lit: boolean; at: number }[] = [];
        const t0 = performance.now();
        const look = () => {
          const name = [...root.querySelectorAll(".world-names span")].find(
            (e) => e.textContent === "Coding agent",
          ) as HTMLElement;
          out.push({
            left: Number.parseFloat(name.style.left),
            stop: !!root.querySelector(".world-stop"),
            lit: !!root.dataset.lit,
            at: performance.now() - t0,
          });
          if (root.dataset.moving || out.length < 5) requestAnimationFrame(look);
          else done(out);
        };
        tab.click();
        requestAnimationFrame(look);
      }),
  );
  // Under the canvas from its first frame, and not at the end of its way yet.
  expect(seen.every((s) => s.lit)).toBe(true);
  expect((seen[0]?.left ?? 0) - (seen.at(-1)?.left ?? 0)).toBeGreaterThan(20);
  expect(seen[0]?.stop).toBe(false);
  expect(seen.find((s) => s.stop)?.at ?? 0).toBeGreaterThan(700);
  expect(seen.at(-1)?.stop).toBe(true);
});
