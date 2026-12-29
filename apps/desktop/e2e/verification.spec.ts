import { readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * A model checker's report in Studio (issue #232), over a file that `comforge verification check --scope all
 * --json` really wrote about a small synthetic repository, before the dispatcher's two gaps were closed (so it
 * has counterexamples to walk through) and brought to the form that is written now: accessible in both schemes, whole in the smallest
 * window, read with the keyboard, at once, and with nothing asked of the native side. COMFORGE_CAPTURE_DIR
 * keeps pictures of each state.
 */
const REPORT = readFileSync(path.join(import.meta.dirname, "verification-report.json"), "utf8");
/** The commit of the preview's repository (ui/test/fake.ts). */
const HEAD = "c0ffee1234567890c0ffee1234567890c0ffee12";
const SHOTS = process.env.COMFORGE_CAPTURE_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS && test.info().project.name === "webkit") await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const enter = async (page: Page, what: Locator) => {
  await what.focus();
  await page.keyboard.press("Enter");
};
const section = async (page: Page) => {
  await enter(page, page.getByRole("tab", { name: "Governance" }));
  await enter(page, page.getByTestId("model-checking").locator("summary").first());
  await expect(page.getByRole("heading", { name: "Verification", exact: true })).toBeVisible();
};
const open = async (page: Page) => {
  await page.goto("/preview.html?scenario=workspace&view=repository");
  await expect(page.locator("h1")).toBeVisible();
  await section(page);
};
const give = (page: Page, text: string) =>
  page.getByTestId("verification-file").setInputFiles({ name: "verification.json", mimeType: "application/json", buffer: Buffer.from(text) });
const accessible = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  expect(await page.locator(".content-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
};

for (const [name, width, height] of [
  ["small", 760, 560],
  ["wide", 1180, 780],
] as const)
  test(`accessible in both schemes and whole at ${width} by ${height}, in every state`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await open(page);
      await accessible(page);
      await page.getByRole("heading", { name: "Verification", exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `studio-none-${name}-${colorScheme}`);
      await give(page, REPORT);
      await expect(page.getByText("Of another commit")).toBeVisible();
      await accessible(page);
      await shot(page, `studio-stale-${name}-${colorScheme}`);
      await give(page, REPORT.replaceAll(JSON.parse(REPORT).head, HEAD));
      await expect(page.getByText("Of this commit")).toBeVisible();
      await shot(page, `studio-current-${name}-${colorScheme}`);
      await enter(page, page.getByRole("button", { name: "Look at it" }).last());
      for (let i = 0; i < 6; i++) await enter(page, page.getByRole("button", { name: "Next" }));
      await accessible(page);
      await page.locator("#verification-answer").scrollIntoViewIfNeeded();
      await shot(page, `studio-witness-${name}-${colorScheme}`);
      await give(page, "{");
      await expect(page.getByText("The file is not JSON")).toBeVisible();
      await enter(page, page.getByRole("button", { name: "Close", exact: true }).first());
    }
  });

test("by keyboard to where the rule breaks, quickly, and nothing is asked of the native side", async ({ page }) => {
  await open(page);
  // Studio reads on by itself meanwhile, so what is asked is compared by name: nothing new, whatever the pace.
  const calls = () => page.evaluate(() => [...new Set((window as unknown as { __calls: { name: string }[] }).__calls.map((c) => c.name))].sort());
  const before = await calls();
  await give(page, REPORT);
  await expect(page.locator("#verification-report")).toBeFocused();
  // A press to the changed page, as the reader waits for it.
  const press = (selector: string, text: string) =>
    page.evaluate(
      ([s, t]) =>
        new Promise<number>((done) => {
          const all = [...document.querySelectorAll<HTMLButtonElement>(s as string)].filter((b) => b.textContent?.trim() === t);
          const at = performance.now();
          all.at(-1)?.click();
          requestAnimationFrame(() => {
            const c = new MessageChannel();
            c.port1.onmessage = () => done(performance.now() - at);
            c.port2.postMessage(0);
          });
        }),
      [selector, text],
    );
  const opened: number[] = [];
  for (let i = 0; i < 20; i++) {
    opened.push(await press("button", "Look at it"));
    await expect(page.locator("#verification-answer")).toBeVisible();
    await enter(page, page.locator("[aria-current]").getByRole("button", { name: "Close", exact: true }));
  }
  opened.sort((a, b) => a - b);
  console.log(`${test.info().project.name}: inspector opens, p50 ${opened[9]?.toFixed(1)} ms, p95 ${opened[18]?.toFixed(1)} ms`);
  // The budget is for a computer that is known: a shared runner tells the time, and only that it opens.
  if (!process.env.CI) expect(opened[18]).toBeLessThan(100);
  await page.getByRole("button", { name: "Look at it" }).last().focus();
  await page.keyboard.press("Enter");
  const next = page.getByRole("button", { name: "Next" });
  await next.focus();
  for (let i = 0; i < 40 && (await next.isEnabled()); i++) await page.keyboard.press("Enter");
  await expect(page.locator('#verification-answer [role="status"]')).toContainText("here the rule is broken");
  expect((await calls()).filter((name) => !before.includes(name))).toEqual([]);
});

test("the forgeries that the CLI's own reader refuses are refused here as well, and the real one is not", async ({ page }) => {
  const at = (file: string) => readFileSync(path.join(import.meta.dirname, "../../..", file), "utf8");
  const sample = at("packages/verification/test/sample-report.json");
  // biome-ignore lint/suspicious/noExplicitAny: a path walks through any JSON
  const put = (on: any, [key, ...rest]: string[], value: unknown): void => {
    if (key === "*") for (const i of Object.keys(on)) put(on[i], rest, value);
    else if (rest.length === 0) {
      const gone = (value as { $delete?: true } | null)?.$delete === true;
      if (gone && Array.isArray(on)) on.splice(Number(key), 1);
      else if (gone) delete on[key as string];
      else on[key as string] = value;
    } else put(on[key as string], rest, value);
  };
  const { forged } = JSON.parse(at("packages/verification/test/forged.json")) as { forged: { name: string; change: [string, unknown][] }[] };
  expect(forged.length).toBeGreaterThan(20);
  await open(page);
  const shown: string[] = [];
  for (const { name, change } of forged) {
    const file = JSON.parse(sample);
    for (const [where, value] of change) {
      const from = (value as { $copy?: string } | null)?.$copy;
      put(file, where.split("."), from ? from.split(".").reduce((x, k) => x[k], file) : value);
    }
    await give(page, JSON.stringify(file));
    await expect(page.getByText("Nothing of it is shown").or(page.locator("#verification-report"))).toBeVisible();
    if (await page.locator("#verification-report").count()) {
      shown.push(name);
      await enter(page, page.getByRole("button", { name: "Close", exact: true }).first());
    }
    // The next refusal must be its own: an accepted file takes the one before away.
    await give(page, sample);
    await expect(page.locator("#verification-report")).toBeVisible();
    await enter(page, page.getByRole("button", { name: "Close", exact: true }).first());
    await expect(page.getByText("Nothing of it is shown")).toHaveCount(0);
  }
  expect(shown).toEqual([]);
});

test("a report about a repository's own models: accessible, whole in the smallest window, and opened at once", async ({ page }) => {
  const own = readFileSync(path.join(import.meta.dirname, "../../../packages/verification/test/sample-model-report.json"), "utf8");
  await page.setViewportSize({ width: 760, height: 560 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page);
    await give(page, own);
    await expect(page.getByText("Of this commit")).toBeVisible();
    await enter(page, page.getByRole("button", { name: "Look at it" }).first());
    await expect(page.locator("#verification-answer")).toContainText("3 needed, 1 redundant");
    await accessible(page);
    await page.locator("#verification-answer").scrollIntoViewIfNeeded();
    await shot(page, `studio-own-models-${colorScheme}`);
  }
  // From the file to its answers on the screen, as the reader waits for it.
  const opened = await page.evaluate(async (text) => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="verification-file"]');
    if (!input) throw new Error("there is no place to give a file");
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const files = new DataTransfer();
      files.items.add(new File([text], `own-${i}.json`, { type: "application/json" }));
      input.files = files.files;
      const at = performance.now();
      input.dispatchEvent(new Event("change"));
      while (!document.querySelector("#verification-report")?.textContent?.includes(`own-${i}.json`)) {
        if (performance.now() - at > 5000) throw new Error("the report did not open");
        await new Promise((next) => requestAnimationFrame(next));
      }
      times.push(performance.now() - at);
    }
    return times.sort((a, b) => a - b);
  }, own);
  console.log(`${test.info().project.name}: own models open, p50 ${opened[9]?.toFixed(1)} ms, p95 ${opened[18]?.toFixed(1)} ms`);
  if (!process.env.CI) expect(opened[18]).toBeLessThan(100);
});
