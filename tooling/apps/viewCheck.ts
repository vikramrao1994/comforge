/**
 * `bun tooling/apps/viewCheck.ts [--out DIR]` — the review dashboard View, rendered in Chromium
 * by the official AppBridge host (tooling/apps/viewHost.ts), checked against its fixtures. CI runs
 * it (job `mcp-view`); it needs `bunx playwright install chromium` once. With `--out`, it also
 * writes a screenshot per theme and width and results.json: the evidence the report cites.
 *
 * Per theme (light, dark) and width (desktop 1280 px, narrow 360 px), fixture 100:
 * - hostile text (title, file names, check names, Markdown, SVG) is shown as text, never markup;
 * - no dialog, no console error, no request outside the host, no horizontal overflow;
 * - each advisory review gets the right state (usable, other head, tampered, untrusted author);
 * - every artifact preview, reached with the keyboard: a verified image, text shown as text, a
 *   corrupt image, an image over the bound and a binary (neither read), an expired and a missing
 *   artifact (refused);
 * - axe (WCAG 2.2 A and AA) finds no violation, and focus is visible.
 * Then fixture 101 (nothing to show) and 102 (a head that moved) once.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type FrameLocator, type Page } from "playwright";
import { FIXTURE, startViewHost } from "./viewHost.ts";

const at = process.argv.indexOf("--out");
const out = at > 0 ? path.resolve(process.argv[at + 1] as string) : null;
if (out) mkdirSync(out, { recursive: true });

const failures: string[] = [];
function check(what: string, ok: boolean, detail: unknown = "") {
  if (!ok) failures.push(`${what}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
}

const host = await startViewHost();
const browser = await chromium.launch();
const results: Record<string, unknown>[] = [];

async function open(page: Page, pr: number, theme: "light" | "dark") {
  const t0 = Date.now();
  await page.goto(host.page(pr, theme));
  const frame = page.frameLocator("iframe[title='Comforge review dashboard']");
  await frame.getByRole("heading", { name: "Artifacts" }).waitFor({ timeout: 30_000 });
  return { frame, renderMs: Date.now() - t0 };
}

/** Selects an artifact with the keyboard and waits for its status line to settle. */
async function previewByKeyboard(page: Page, frame: FrameLocator, filename: string) {
  const button = frame.getByRole("button", { name: `Preview ${filename}` });
  await button.focus();
  await page.keyboard.press("Enter");
  const status = frame.locator("section", { hasText: "Artifacts" }).getByRole("status");
  await page.waitForFunction(async () => true, null, { timeout: 100 });
  for (let i = 0; i < 100; i++) {
    const t = (await status.textContent()) ?? "";
    if (t.includes(filename) && !t.startsWith("Reading")) return t;
    await page.waitForTimeout(50);
  }
  return (await status.textContent()) ?? "";
}

for (const theme of ["light", "dark"] as const)
  for (const [width, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["narrow", { width: 360, height: 800 }],
  ] as const) {
    const label = `${theme}/${width}`;
    const context = await browser.newContext({ viewport, colorScheme: theme });
    const page = await context.newPage();
    const dialogs: string[] = [];
    const consoleErrors: string[] = [];
    const outside: string[] = [];
    let calls = 0;
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    page.on("request", (r) => {
      const u = r.url();
      if (u === `${host.url}/call`) calls++;
      if (!u.startsWith(host.url) && !u.startsWith("data:") && !u.startsWith("about:"))
        outside.push(u);
    });
    const { frame, renderMs } = await open(page, FIXTURE.full, theme);

    // Hostile text is text.
    const header = frame.locator("header");
    check(
      `${label}: title shown literally`,
      ((await header.textContent()) ?? "").includes('<img src=x onerror="alert(document.domain)">'),
    );
    check(
      `${label}: no element from data`,
      (await frame.locator("main img, main svg").count()) === 0,
    );
    check(
      `${label}: one script element (the View's)`,
      (await frame.locator("script").count()) === 1,
    );
    const files = frame.locator("section", { hasText: "Changed files" });
    check(
      `${label}: markup in a file name is text`,
      ((await files.textContent()) ?? "").includes('src/"><img src=x onerror=alert(1)>.ts'),
    );
    check(`${label}: untrusted text is isolated`, (await frame.locator("bdi").count()) >= 10);
    check(
      `${label}: a bidirectional override is shown, not obeyed`,
      ((await files.textContent()) ?? "").includes("docs/[U+202E]txt.exe"),
    );

    // Checks: a completed run without a conclusion fails; queued and in progress are pending.
    const checks =
      (await frame.locator("section", { hasText: "Check runs only" }).textContent()) ?? "";
    check(
      `${label}: checks state`,
      checks.includes("failing") && checks.includes("2 pending"),
      checks,
    );

    // Advisory reviews.
    const rows = await frame
      .locator("section", { hasText: "Advisory reviews" })
      .locator("li")
      .allTextContents();
    const usable = rows.filter((r) => r.startsWith("usable"));
    check(
      `${label}: one usable review`,
      usable.length === 1 && usable[0]?.includes("bot") === true,
      rows,
    );
    check(
      `${label}: the tampered copy is a mismatch at an unverified head`,
      rows.some((r) => r.includes("integrity mismatch") && r.includes("head unverified")),
      rows,
    );
    check(
      `${label}: the verbatim copy is an untrusted author's`,
      rows.some(
        (r) =>
          r.startsWith("not usable") &&
          r.includes("untrusted author") &&
          r.includes("integrity verified"),
      ),
      rows,
    );
    check(
      `${label}: the older review is at another head`,
      rows.some((r) => r.includes("revision_recommended") && r.includes("other head")),
      rows,
    );

    // Artifact previews, by keyboard.
    const preview: Record<string, string> = {};
    for (const name of [
      "dialog-mock.png",
      "review-notes.md",
      "diagram.svg",
      "corrupt.png",
      "large-capture.png",
      "trace.bin",
      "expiring-log.txt",
      "gone.txt",
    ]) {
      const before = calls;
      preview[name] = await previewByKeyboard(page, frame, name);
      if (name === "large-capture.png" || name === "trace.bin")
        check(`${label}: ${name} is not read`, calls === before, { calls, before });
      if (name === "dialog-mock.png") {
        const alt = await frame.locator(".preview img").getAttribute("alt");
        check(`${label}: image shown verified`, alt?.includes("verified sha256") === true, alt);
        if (out && theme && width)
          await page.screenshot({
            path: path.join(out, `review-dashboard-${width}-${theme}.png`),
            fullPage: true,
          });
        // Focus stays on the control and is visible.
        const outline = await frame
          .getByRole("button", { name: "Preview dialog-mock.png" })
          .evaluate((b) => [document.activeElement === b, getComputedStyle(b).outlineStyle]);
        check(
          `${label}: focus visible on the selected control`,
          outline[0] === true && outline[1] !== "none",
          outline,
        );
        check(
          `${label}: the selection is announced as pressed`,
          (await frame
            .getByRole("button", { name: "Preview dialog-mock.png" })
            .getAttribute("aria-pressed")) === "true",
        );
      }
      if (name === "review-notes.md")
        check(
          `${label}: Markdown with a script is text`,
          ((await frame.locator(".preview pre").textContent()) ?? "").includes(
            "<script>alert(1)</script>",
          ),
        );
      if (name === "diagram.svg")
        check(
          `${label}: SVG with a script is text`,
          ((await frame.locator(".preview pre").textContent()) ?? "").includes("<svg") &&
            (await frame.locator("main svg").count()) === 0,
        );
    }
    const expect = (name: string, pattern: RegExp) =>
      check(`${label}: ${name} preview`, pattern.test(preview[name] ?? ""), preview[name]);
    expect("dialog-mock.png", /^Shown: dialog-mock\.png, image, sha256 verified/);
    expect("review-notes.md", /^Shown: review-notes\.md, as text, sha256 verified/);
    expect("diagram.svg", /^Shown: diagram\.svg, as text/);
    expect("corrupt.png", /not a decodable image/);
    expect("large-capture.png", /not previewed here/);
    expect("trace.bin", /not previewed here/);
    expect("expiring-log.txt", /expired/i);
    expect("gone.txt", /^gone\.txt: /);

    // Layout and accessibility.
    const overflow = await page
      .frames()
      .find((f) => f.url() === "about:srcdoc")
      ?.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${label}: no horizontal overflow`, overflow === 0, overflow);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    check(
      `${label}: axe`,
      axe.violations.length === 0,
      axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`),
    );
    const refused = await page.evaluate(() => document.body.dataset.refused ?? "");
    check(`${label}: the View called only what it may`, refused === "", refused);
    check(`${label}: no dialog`, dialogs.length === 0, dialogs);
    check(`${label}: no console error`, consoleErrors.length === 0, consoleErrors);
    check(`${label}: no request outside the host`, outside.length === 0, outside);
    results.push({
      theme,
      width,
      viewport,
      renderMs,
      dialogs,
      consoleErrors,
      requestsOutsideHost: outside,
      horizontalOverflowPx: overflow,
      axe: {
        violations: axe.violations.length,
        passes: axe.passes.length,
        incomplete: axe.incomplete.map((x) => x.id),
      },
      reviews: rows,
      previews: preview,
      viewCallsRefusedByHost: refused,
    });
    await context.close();
  }

// Nothing to show, and a head that moved after the opening result.
{
  const page = await browser.newPage();
  const empty = await open(page, FIXTURE.empty, "light");
  const text = (await empty.frame.locator("main").textContent()) ?? "";
  check(
    "empty: says none",
    text.includes("no check runs") && (text.match(/None\./g)?.length ?? 0) >= 3,
    text,
  );
  const moving = await open(page, FIXTURE.moving, "light");
  const moved = (await moving.frame.locator("main").textContent()) ?? "";
  check(
    "moving: the newer head is refused, not mixed in",
    moved.includes(`The pull request head is ${FIXTURE.movedHead}`) && moved.includes("Not read."),
    moved,
  );
  results.push({ fixture: "empty", text }, { fixture: "moving", text: moved });
  await page.close();
}

await browser.close();
await host.close();
if (out)
  writeFileSync(
    path.join(out, "results.json"),
    `${JSON.stringify({ results, failures }, null, 1)}\n`,
  );
if (failures.length > 0) {
  console.error(`review dashboard: ${failures.length} check(s) failed\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`review dashboard: every check passed (${results.length} runs)`);
