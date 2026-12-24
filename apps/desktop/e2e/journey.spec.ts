import { appendFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * How many actions a journey takes and how soon each is answered (issue #223), on demand, never in CI:
 *
 *   DESKTOP_JOURNEY=<file.jsonl> JOURNEY_BUILDS=before=<url>,after=<url> bunx playwright test journey --project=chromium
 *
 * Over synthetic data in a browser: the counts are of the interface, the times are not the packaged
 * application's. An action is a press the person has to make; the native folder dialog and required
 * native confirmations are counted apart. Answered means that what the press leads to is drawn.
 */
const OUT = process.env.DESKTOP_JOURNEY ?? "";
test.skip(!OUT, "set DESKTOP_JOURNEY=<file> and JOURNEY_BUILDS=<name>=<url>,… to measure");
const BUILDS = (process.env.JOURNEY_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);
const RUNS = 10;

type State = { configured: boolean; github?: boolean; audit: { frozen?: boolean } };
const state = (page: Page, change: Partial<State>) =>
  page.evaluate((c) => Object.assign((window as unknown as { __fake: { state: State } }).__fake.state, c), change);

class Journey {
  actions: { press: string; ms: number }[] = [];
  native = 0;
  constructor(readonly page: Page) {}
  async press(name: string, target: Locator, leadsTo: Locator, native = 0) {
    await target.waitFor();
    const began = await this.page.evaluate(() => performance.now());
    await target.click();
    await leadsTo.first().waitFor({ timeout: 45_000 });
    const drawn = await this.page.evaluate(
      () => new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())))),
    );
    this.actions.push({ press: name, ms: Math.round(drawn - began) });
    this.native += native;
  }
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).first();
/** From nothing configured to the findings of a first audit; and from there to a draft to edit. */
async function before(page: Page, signedOut: boolean): Promise<[Journey, Journey]> {
  const j = new Journey(page);
  if (signedOut) {
    await j.press("Sign in with GitHub", button(page, "Sign in with GitHub"), page.getByText("AB12-CD34"), 1);
    await state(page, { github: true });
    // The code is typed on github.com: one more thing to do, outside the window.
    await j.press("Check again (after the code on github.com)", button(page, "Check again"), page.getByText("Signed in as"));
  }
  await j.press("Choose a repository folder", button(page, "Choose a repository folder"), button(page, "Add this repository"), 1);
  await state(page, { configured: true });
  await j.press("Add this repository", button(page, "Add this repository"), page.getByRole("button", { name: "Open", exact: true }), 1);
  await j.press("Repository Health", button(page, "Repository Health"), button(page, "Audit repository"));
  await j.press("Audit repository", button(page, "Audit repository"), page.getByText("214 files"));
  await j.press("Run audit", button(page, "Run audit"), page.getByRole("heading", { name: "Audit in progress" }));
  await page.locator(".finding-open").first().waitFor({ timeout: 45_000 });
  const d = new Journey(page);
  await d.press("Open the finding", page.locator(".finding-open").first(), page.locator(".finding-body"));
  await d.press("Select it", page.getByRole("checkbox", { name: /^Select/ }).first(), button(page, "Preview remediation"));
  await d.press("Preview remediation", button(page, "Preview remediation"), page.locator("textarea.editor-text"));
  return [j, d];
}
async function after(page: Page): Promise<[Journey, Journey]> {
  const j = new Journey(page);
  await j.press("Choose a folder", button(page, "Choose a folder"), button(page, "Run quick audit"), 1);
  await j.press("Run quick audit", button(page, "Run quick audit"), page.getByRole("heading", { name: "Audit in progress" }));
  await page.locator(".finding-inspector").waitFor({ timeout: 45_000 });
  const d = new Journey(page);
  await d.press("Draft specification", button(page, "Draft specification"), page.locator("textarea.editor-text"));
  return [j, d];
}

for (const [name, url] of BUILDS)
  for (const signedOut of [false, true])
    for (let run = 0; run < RUNS; run += 1)
      test(`${name}, GitHub ${signedOut ? "signed out" : "signed in"}, run ${run}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.goto(`${url}/preview.html?scenario=workspace-${signedOut ? "signin" : "first"}`);
        await expect(page.locator("h1")).toBeVisible();
        const old = (await button(page, "Choose a folder").count()) === 0;
        const [first, draft] = old ? await before(page, signedOut) : await after(page);
        for (const [journey, j] of [
          ["first findings", first],
          ["finding to draft", draft],
        ] as const)
          appendFileSync(OUT, `${JSON.stringify({ build: name, signedOut, run, journey, actions: j.actions.length, native: j.native, steps: j.actions })}\n`);
      });
