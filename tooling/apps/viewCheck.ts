/**
 * `bun tooling/apps/viewCheck.ts [--out DIR]` — the review dashboard View, rendered in Chromium
 * by the official AppBridge host (tooling/apps/viewHost.ts), checked against its fixtures. CI runs
 * it (job `mcp-view`); it needs `bunx playwright install chromium` once. With `--out`, it also
 * writes a screenshot per theme and width and results.json: the evidence the report cites.
 *
 * Per theme (light, dark) and width (desktop 1280 px, narrow 360 px), fixture 100:
 * - hostile text (title, file and check names, Markdown, SVG) is text: only elements the View
 *   itself makes exist, and every untrusted field is isolated; hidden characters are shown;
 * - no dialog, no console error, no request outside the host, no horizontal overflow;
 * - each advisory review's state, its reason and its colour (usable, other head, tampered,
 *   untrusted author); the checks badge; each artifact's relation to the shown head;
 * - every artifact preview, reached with the keyboard, with focus following a shown preview: a
 *   verified image, text shown as text, a corrupt image, an image over the bound and a binary
 *   (neither read), a superseded version under the same name, an expired and a missing artifact;
 * - the live region announces the load; axe (WCAG 2.2 A and AA) finds no violation.
 * Then: the host's dark theme in a light-scheme browser; fixture 101 (nothing to show) and 102 (a
 * head that moved), each with axe.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, chromium, type Frame, type Page } from "playwright";
import { FIXTURE, startViewHost } from "./viewHost.ts";

const at = process.argv.indexOf("--out");
const out = at > 0 ? path.resolve(process.argv[at + 1] as string) : null;
if (out) mkdirSync(out, { recursive: true });

const failures: string[] = [];
function check(what: string, ok: boolean, detail: unknown = "") {
  if (!ok) failures.push(`${what}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
}

/** The only elements the View makes; anything else in it came from data. */
const ALLOWED = new Set([
  "MAIN",
  "HEADER",
  "H1",
  "H2",
  "P",
  "SPAN",
  "BDI",
  "SECTION",
  "UL",
  "LI",
  "CODE",
  "BUTTON",
  "DIV",
  "PRE",
  "IMG",
]);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const host = await startViewHost();
const browser = await chromium.launch();
const results: Record<string, unknown>[] = [];

/** The View's own document (the sandboxed srcdoc frame), once the dashboard has rendered. */
async function open(
  page: Page,
  pr: number,
  theme: "light" | "dark",
): Promise<{ view: Frame; renderMs: number }> {
  const t0 = Date.now();
  await page.goto(host.page(pr, theme));
  const frame = page.frameLocator("iframe[title='Comforge review dashboard']");
  await frame.getByRole("heading", { name: "Artifacts" }).waitFor({ timeout: 30_000 });
  const renderMs = Date.now() - t0;
  const view = page.frames().find((f) => f.url() === "about:srcdoc") as Frame;
  return { view, renderMs };
}

const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`,
  );

/** Selects an artifact version with the keyboard and waits for its status line to settle. */
async function preview(page: Page, view: Frame, name: RegExp, filename: string) {
  const button = view.getByRole("button", { name });
  await button.focus();
  const ring = await button.evaluate((b) => getComputedStyle(b).outlineStyle);
  await page.keyboard.press("Enter");
  const status = view.locator("section", { hasText: "Artifacts" }).getByRole("status");
  let text = "";
  for (let i = 0; i < 100; i++) {
    text = (await status.textContent()) ?? "";
    if (text.includes(filename) && !text.startsWith("Reading")) break;
    await page.waitForTimeout(50);
  }
  const focus = await view.evaluate(
    () => document.activeElement?.id || document.activeElement?.tagName,
  );
  return { text, ring, focus, pressed: await button.getAttribute("aria-pressed") };
}

async function fullFixture(context: BrowserContext, theme: "light" | "dark", width: string) {
  const label = `${theme}/${width}`;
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
  const { view, renderMs } = await open(page, FIXTURE.full, theme);

  // Only the View's own elements; untrusted text isolated, field by field.
  const foreign = await view.evaluate(
    (allowed) =>
      [...document.querySelectorAll("main *")]
        .map((e) => e.tagName)
        .filter((t) => !allowed.includes(t)),
    [...ALLOWED],
  );
  check(`${label}: only the View's own elements`, foreign.length === 0, foreign);
  check(`${label}: one script element (the View's)`, (await view.locator("script").count()) === 1);
  const title = view.locator("header .title bdi.untrusted");
  check(
    `${label}: title shown literally and isolated`,
    ((await title.textContent()) ?? "").includes('<img src=x onerror="alert(document.domain)">'),
  );
  const isolated = await view.evaluate(() => ({
    checkNames:
      [...document.querySelectorAll("section")]
        .find((s) => s.textContent?.includes("Check runs only"))
        ?.querySelectorAll("p.meta bdi.untrusted").length ?? 0,
    reviewRows:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Advisory reviews")
        ?.querySelectorAll("li").length ?? 0,
    reviewFields:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Advisory reviews")
        ?.querySelectorAll("li bdi.untrusted").length ?? 0,
    filePaths:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Changed files")
        ?.querySelectorAll("li code bdi.untrusted[dir=ltr]").length ?? 0,
    fileRows:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Changed files")
        ?.querySelectorAll("li").length ?? 0,
    artifactNames:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Artifacts")
        ?.querySelectorAll("li .grow bdi.untrusted").length ?? 0,
    artifactRows:
      [...document.querySelectorAll("section")]
        .find((s) => s.querySelector("h2")?.textContent === "Artifacts")
        ?.querySelectorAll("li").length ?? 0,
    baseRef: document.querySelectorAll("header bdi.untrusted[dir=ltr]").length,
    escapes: [...document.querySelectorAll(".escape")].map((e) => e.textContent),
  }));
  check(`${label}: check names isolated`, isolated.checkNames === 2, isolated);
  check(
    `${label}: each review's author and verdict isolated`,
    isolated.reviewFields === 2 * isolated.reviewRows && isolated.reviewRows === 4,
    isolated,
  );
  check(
    `${label}: each file path isolated, left to right`,
    isolated.filePaths === isolated.fileRows && isolated.fileRows === 5,
    isolated,
  );
  check(
    `${label}: each artifact name isolated`,
    isolated.artifactNames === isolated.artifactRows && isolated.artifactRows === 10,
    isolated,
  );
  check(`${label}: the base ref isolated`, isolated.baseRef >= 1, isolated);
  check(
    `${label}: bidirectional overrides shown as elements, in a check name and a path`,
    isolated.escapes.filter((e) => e === "U+202E").length === 2 &&
      isolated.escapes.includes("U+202C"),
    isolated.escapes,
  );
  const files = (await view.locator("section", { hasText: "Changed files" }).textContent()) ?? "";
  check(
    `${label}: markup in a file name is text`,
    files.includes('src/"><img src=x onerror=alert(1)>.ts'),
  );

  // States and their colours.
  const badges = await view.evaluate(() =>
    [...document.querySelectorAll("section")].map((s) => ({
      section: s.querySelector("h2")?.textContent,
      rows: [...s.querySelectorAll("li, p.row")].map((r) =>
        [...r.querySelectorAll(".badge")].map(
          (b) => `${b.textContent}|${b.className.replace("badge ", "")}`,
        ),
      ),
    })),
  );
  const rowsOf = (name: string) => badges.find((b) => b.section === name)?.rows ?? [];
  const checksBadge = rowsOf("Checks")[0]?.[0];
  check(`${label}: checks badge`, checksBadge === "failing|s-failing", checksBadge);
  const reviews = rowsOf("Advisory reviews");
  const has = (row: string[] | undefined, ...want: string[]) => want.every((w) => row?.includes(w));
  check(
    `${label}: the usable review alone is green`,
    reviews.filter((r) => r[0] === "usable|s-current").length === 1 &&
      has(
        reviews.find((r) => r[0] === "usable|s-current"),
        "integrity verified|s-verified",
        "shown head|s-neutral",
      ),
    reviews,
  );
  check(
    `${label}: the tampered copy is red, its head claim unchecked`,
    reviews.some((r) =>
      has(
        r,
        "not usable: tampered|s-mismatch",
        "integrity mismatch|s-mismatch",
        "head claim unchecked|s-unknown",
      ),
    ),
    reviews,
  );
  check(
    `${label}: the verbatim copy is the untrusted author's, not green`,
    reviews.some((r) =>
      has(
        r,
        "not usable: untrusted author|s-stale",
        "integrity verified|s-neutral",
        "untrusted author|s-unknown",
      ),
    ),
    reviews,
  );
  check(
    `${label}: the older review is at another head`,
    reviews.some((r) => has(r, "not usable: other head|s-stale", "other head|s-stale")),
    reviews,
  );
  const artifacts = rowsOf("Artifacts");
  check(
    `${label}: artifacts: one at another commit, one superseded, one expired`,
    artifacts.filter((r) => r.includes("other commit|s-stale")).length === 1 &&
      artifacts.filter((r) => r.includes("superseded|s-stale")).length === 1 &&
      artifacts.filter((r) => r.includes("expired|s-stale")).length === 1 &&
      artifacts.filter((r) => r.includes("shown head|s-neutral")).length === 9,
    artifacts,
  );
  const announced = (await view.locator("p.visually-hidden[role=status]").textContent()) ?? "";
  check(
    `${label}: the load is announced`,
    /^Loaded: 4 advisory reviews, 5 changed files, 10 artifacts\.$/.test(announced),
    announced,
  );

  // Artifact previews, by keyboard.
  const sha = "sha256 [0-9a-f]{12}";
  const cases: [string, RegExp, RegExp, boolean][] = [
    // [file, button name, expected status, read from the server]
    [
      "dialog-mock.png",
      new RegExp(`^Preview dialog-mock\\.png, ${sha}$`),
      /^Shown: dialog-mock\.png, image, sha256 verified\.$/,
      true,
    ],
    [
      "dialog-mock.png",
      new RegExp(`^Preview dialog-mock\\.png, ${sha}, superseded$`),
      /^Shown: dialog-mock\.png, image, sha256 verified\.$/,
      true,
    ],
    [
      "review-notes.md",
      /^Preview review-notes\.md/,
      /^Shown: review-notes\.md, as text, sha256 verified\.$/,
      true,
    ],
    [
      "diagram.svg",
      /^Preview diagram\.svg/,
      /^Shown: diagram\.svg, as text, sha256 verified\.$/,
      true,
    ],
    [
      "corrupt.png",
      /^Preview corrupt\.png/,
      /^corrupt\.png: the verified bytes are not a decodable image\.$/,
      true,
    ],
    [
      "large-capture.png",
      /^Preview large-capture\.png/,
      /^large-capture\.png is not previewed here \(image\/png\)/,
      false,
    ],
    [
      "trace.bin",
      /^Preview trace\.bin/,
      /^trace\.bin is not previewed here \(application\/octet-stream\)/,
      false,
    ],
    ["expiring-log.txt", /^Preview expiring-log\.txt/, /^expiring-log\.txt: .*expired/i, true],
    // GitHub answers 404 both for a missing asset and for a draft a reader cannot see: the
    // artifacts package says the latter (docs/reports/mcp-modernization-001.md, limitations).
    [
      "gone.txt",
      /^Preview gone\.txt/,
      /^gone\.txt: this artifact is stored for writers \(a draft release\)/,
      true,
    ],
  ];
  const previews: Record<string, unknown>[] = [];
  for (const [file, name, expected, read] of cases) {
    const before = calls;
    const p = await preview(page, view, name, file);
    previews.push({ file, name: String(name), ...p });
    check(`${label}: ${file} (${name}) preview`, expected.test(p.text), p.text);
    check(`${label}: ${file} focus ring before activation`, p.ring !== "none", p.ring);
    check(`${label}: ${file} pressed`, p.pressed === "true", p.pressed);
    check(
      `${label}: ${file} ${read ? "read" : "not read"}`,
      read ? calls > before : calls === before,
      { calls, before },
    );
    if (/^Shown/.test(p.text))
      check(`${label}: focus follows a shown preview`, p.focus === "artifact-preview", p.focus);
    if (
      file === "dialog-mock.png" &&
      String(name).endsWith("$/") &&
      !String(name).includes("superseded")
    ) {
      const alt = await view.locator(".preview img").getAttribute("alt");
      check(`${label}: image shown verified`, alt?.includes("verified sha256") === true, alt);
      if (out)
        await page.screenshot({
          path: path.join(out, `review-dashboard-${width}-${theme}.png`),
          fullPage: true,
        });
    }
    if (file === "review-notes.md")
      check(
        `${label}: Markdown with a script is text`,
        ((await view.locator(".preview pre").textContent()) ?? "").includes(
          "<script>alert(1)</script>",
        ),
      );
    if (file === "diagram.svg")
      check(
        `${label}: SVG with a script is text`,
        ((await view.locator(".preview pre").textContent()) ?? "").includes("<svg") &&
          (await view.locator("main svg").count()) === 0,
      );
  }
  if (out)
    await page.screenshot({
      path: path.join(out, `review-dashboard-${width}-${theme}-error.png`),
      fullPage: true,
    });

  const overflow = await view.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(`${label}: no horizontal overflow`, overflow === 0, overflow);
  const violations = await axe(page);
  check(`${label}: axe`, violations.length === 0, violations);
  const refused = await page.evaluate(() => document.body.dataset.refused ?? "");
  check(`${label}: the View called only what it may`, refused === "", refused);
  check(`${label}: no dialog`, dialogs.length === 0, dialogs);
  check(`${label}: no console error`, consoleErrors.length === 0, consoleErrors);
  check(`${label}: no request outside the host`, outside.length === 0, outside);
  results.push({
    theme,
    width,
    renderMs,
    dialogs,
    consoleErrors,
    requestsOutsideHost: outside,
    horizontalOverflowPx: overflow,
    axeViolations: violations,
    announced,
    badges,
    previews,
    viewCallsRefusedByHost: refused,
  });
  await page.close();
}

for (const theme of ["light", "dark"] as const)
  for (const [width, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["narrow", { width: 360, height: 800 }],
  ] as const) {
    const context = await browser.newContext({ viewport, colorScheme: theme });
    await fullFixture(context, theme, width);
    await context.close();
  }

// The host's theme wins over the browser's scheme: dark tokens in a light-scheme browser.
{
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: "light",
  });
  const page = await context.newPage();
  const { view } = await open(page, FIXTURE.full, "dark");
  const background = await view.evaluate(
    () => getComputedStyle(document.querySelector("section") as Element).backgroundColor,
  );
  check(
    "host dark theme in a light browser: dark tokens",
    background === "rgb(30, 41, 59)",
    background,
  );
  const violations = await axe(page);
  check("host dark theme in a light browser: axe", violations.length === 0, violations);
  results.push({ fixture: "theme-over-scheme", background, axeViolations: violations });
  await context.close();
}

// Nothing to show, and a head that moved after the opening result.
for (const theme of ["light", "dark"] as const) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    colorScheme: theme,
  });
  const page = await context.newPage();
  const empty = await open(page, FIXTURE.empty, theme);
  const text = (await empty.view.locator("main").textContent()) ?? "";
  check(
    `${theme}: empty says none`,
    text.includes("no check runs") && (text.match(/None\./g)?.length ?? 0) >= 3,
    text,
  );
  const emptyAxe = await axe(page);
  check(`${theme}: empty: axe`, emptyAxe.length === 0, emptyAxe);
  if (out)
    await page.screenshot({
      path: path.join(out, `review-dashboard-empty-${theme}.png`),
      fullPage: true,
    });
  const moving = await open(page, FIXTURE.moving, theme);
  const moved = (await moving.view.locator("main").textContent()) ?? "";
  check(
    `${theme}: moving: the newer head is refused, not mixed in`,
    moved.includes(`The pull request head is ${FIXTURE.movedHead}`) && moved.includes("Not read."),
    moved,
  );
  const movedAxe = await axe(page);
  check(`${theme}: moving: axe`, movedAxe.length === 0, movedAxe);
  const announced =
    (await moving.view.locator("p.visually-hidden[role=status]").textContent()) ?? "";
  check(
    `${theme}: moving: the failed part is announced`,
    announced.startsWith("Loaded, with 1 part"),
    announced,
  );
  if (out)
    await page.screenshot({
      path: path.join(out, `review-dashboard-moved-head-${theme}.png`),
      fullPage: true,
    });
  results.push(
    { fixture: "empty", theme, text, axeViolations: emptyAxe },
    { fixture: "moving", theme, text: moved, axeViolations: movedAxe, announced },
  );
  await context.close();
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
