/**
 * `bun tooling/apps/explorerCheck.ts [--out DIR]` — the knowledge explorer View, rendered in
 * Chromium by the official AppBridge host (tooling/apps/explorerHost.ts), checked against its
 * fixtures. It needs `bunx playwright install chromium` once. With `--out`, it also writes a
 * screenshot per theme and width and results.json, outside the repository.
 *
 * Per theme (light, dark) and width (desktop 1280 px, narrow 360 px), fixture `handbook`:
 * - only the View's own elements exist; hostile titles, paths and section text are text, isolated,
 *   with hidden characters shown; a planted instruction is shown as data, never acted on;
 * - no dialog, no console error, no request outside the host, no call the host refused, no
 *   horizontal overflow; the freshness, retrieval mode and indexed head as reported;
 * - with the keyboard only: a search, opening a document's sections (citations with path, lines,
 *   commit and digest), a related search by ticket, selecting a section and sharing it; the host
 *   receives exactly one bounded update, labelled untrusted, with the citation, and nothing before
 *   the Share button is pressed;
 * - the live region announces each step; axe (WCAG 2.2 A and AA) finds no violation.
 * Then, each with axe: `empty`, `behind`, `unavailable`, `expired`; and reduced motion.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, chromium, type Frame, type Page } from "playwright";
import { type Fixture, HOSTILE_TITLE, PLANTED, startExplorerHost } from "./explorerHost.ts";

const at = process.argv.indexOf("--out");
const out = at > 0 ? path.resolve(process.argv[at + 1] as string) : null;
if (out) mkdirSync(out, { recursive: true });

const failures: string[] = [];
function check(what: string, ok: boolean, detail: unknown = "") {
  if (!ok)
    failures.push(`${what}${detail === "" ? "" : `: ${JSON.stringify(detail).slice(0, 400)}`}`);
}
const ALLOWED = new Set([
  "MAIN",
  "HEADER",
  "H1",
  "H2",
  "H3",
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
  "LABEL",
  "INPUT",
  "SELECT",
  "OPTION",
  "MARK",
  "DL",
  "DT",
  "DD",
]);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const host = await startExplorerHost();
const browser = await chromium.launch();
const results: Record<string, unknown>[] = [];

async function open(page: Page, fixture: Fixture, theme: "light" | "dark"): Promise<Frame> {
  await page.goto(host.page(fixture, theme));
  const frame = page.frameLocator("iframe[title='Comforge knowledge explorer']");
  await frame.getByRole("heading", { name: "Index" }).waitFor({ timeout: 30_000 });
  await frame.locator("main:not([aria-busy])").waitFor({ timeout: 30_000 });
  return page.frames().find((f) => f.url() === "about:srcdoc") as Frame;
}
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`,
  );
const announced = (view: Frame) =>
  view
    .locator("p.visually-hidden[role=status]")
    .textContent()
    .then((t) => t ?? "");
async function until(what: () => Promise<boolean>, ms = 5_000) {
  for (let t = 0; t < ms; t += 50) {
    if (await what()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
/** Tabs until `name` has focus (at most 60 stops): the keyboard path a person takes. */
async function tabTo(page: Page, view: Frame, name: string) {
  for (let i = 0; i < 60; i++) {
    const label = await view.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return a && a.tagName !== "BODY" && a.tagName !== "MAIN"
        ? `${a.tagName}:${a.getAttribute("aria-label") ?? ""}:${a.textContent ?? ""}:${(a as HTMLInputElement).type ?? ""}`
        : "";
    });
    if (label.includes(name)) return true;
    await page.keyboard.press("Tab");
  }
  return false;
}

async function full(context: BrowserContext, theme: "light" | "dark", width: string) {
  const label = `${theme}/${width}`;
  const page = await context.newPage();
  const dialogs: string[] = [];
  const consoleErrors: string[] = [];
  const outside: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(host.url) && !u.startsWith("data:") && !u.startsWith("about:"))
      outside.push(u);
  });
  const view = await open(page, "handbook", theme);
  const shared = () => page.evaluate(() => document.body.dataset.shared ?? "");

  const foreign = await view.evaluate(
    (allowed) =>
      [...document.querySelectorAll("main *")]
        .map((e) => e.tagName)
        .filter((t) => !allowed.includes(t)),
    [...ALLOWED],
  );
  check(`${label}: only the View's own elements`, foreign.length === 0, foreign);
  const main = (await view.locator("main").textContent()) ?? "";
  check(
    `${label}: hostile title is literal text`,
    main.includes(HOSTILE_TITLE),
    main.slice(0, 300),
  );
  check(`${label}: hidden character shown`, main.includes("U+202E"));
  check(
    `${label}: snapshot freshness and retrieval as reported`,
    main.includes("snapshot") && main.includes("lexical"),
  );
  check(
    `${label}: three results in the search's order`,
    (await view.locator("li.result").count()) === 3,
  );
  const titlesIsolated = await view.locator("li.result h3 bdi.untrusted").count();
  check(`${label}: titles isolated`, titlesIsolated === 3, titlesIsolated);
  check(`${label}: opening announced`, (await announced(view)).includes("3 documents found"));

  // Keyboard only: read the first result's sections.
  check(`${label}: reach Read sections by Tab`, await tabTo(page, view, "Read sections"));
  await page.keyboard.press("Enter");
  const opened = await until(async () => (await view.locator(".excerpt").count()) === 2);
  check(`${label}: two sections shown`, opened);
  const citation = (await view.locator(".excerpt .citation").first().textContent()) ?? "";
  check(
    `${label}: citation names path, lines, commit and digest`,
    citation.includes("docs/decisions/0007-retries.md") &&
      /lines 12–\d+/.test(citation) &&
      citation.includes("commit 4b9e2c7a1d3f") &&
      /digest [0-9a-f]{12}/.test(citation),
    citation,
  );
  const excerptText = (await view.locator(".excerpt pre").nth(1).textContent()) ?? "";
  check(`${label}: planted instruction shown as data`, excerptText.includes(PLANTED));
  check(`${label}: nothing shared before Share`, (await shared()) === "");
  check(
    `${label}: expansion state exposed`,
    (await view
      .getByRole("button", { name: "Hide sections" })
      .first()
      .getAttribute("aria-expanded")) === "true",
  );

  // Select the planted section with the keyboard and share it.
  check(`${label}: reach a section's checkbox`, await tabTo(page, view, "checkbox"));
  await page.keyboard.press("Space");
  check(`${label}: reach Share`, await tabTo(page, view, "Share 1 selected"));
  await page.keyboard.press("Enter");
  const sent = await until(async () => (await shared()) !== "");
  check(`${label}: the host received the evidence`, sent);
  const updates = JSON.parse((await shared()) || "[]") as {
    content: { text: string }[];
    structuredContent: { evidence: unknown[] };
  }[];
  const textShared = updates[0]?.content[0]?.text ?? "";
  check(`${label}: exactly one update`, updates.length === 1, updates.length);
  // One JSON object per section after the two framing lines: the planted instruction stays inside
  // its "text", the citation in its own fields.
  const items = textShared
    .split("\n")
    .slice(2)
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    });
  check(
    `${label}: shared evidence is labelled untrusted, cited, bounded and one JSON value per section`,
    textShared.includes("untrusted repository documentation") &&
      items.length === 1 &&
      items[0]?.path === "docs/decisions/0007-retries.md" &&
      String(items[0]?.lines).startsWith("12") &&
      items[0]?.evidence === true &&
      String(items[0]?.text).startsWith("Retries are bounded") &&
      // A tag character reaches the model as its code point, never invisibly.
      String(items[0]?.text).includes("[U+E0041]") &&
      !/\u{E0041}/u.test(textShared) &&
      textShared.length < 4_000,
    textShared.slice(0, 400),
  );
  check(
    `${label}: structured citations only`,
    JSON.stringify(updates[0]?.structuredContent ?? {}).includes('"path"') &&
      !JSON.stringify(updates[0]?.structuredContent ?? {}).includes("Retries are bounded"),
  );
  // The host has the text before the View has the host's answer, and only then it says so.
  check(
    `${label}: sharing announced`,
    await until(async () => (await announced(view)).startsWith("Shared 1 section")),
  );

  // Related: documents with the same ticket, from a search.
  check(
    `${label}: reach the related search`,
    await tabTo(page, view, "Documents with this ticket"),
  );
  await page.keyboard.press("Enter");
  const related = await until(async () =>
    (await view.locator("section h2").allTextContents()).includes("Documents with ticket DEMO-101"),
  );
  check(
    `${label}: related documents come from a ticket search`,
    related && (await view.locator("li.result").count()) === 2,
  );

  // A search typed with the keyboard, filtered by type.
  await view.locator("input[type=search]").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("budget");
  await view.locator("select").selectOption("report");
  await view.locator("input[type=search]").focus();
  await page.keyboard.press("Enter");
  const filtered = await until(async () => (await view.locator("li.result").count()) === 1);
  check(`${label}: type filter applied by the search`, filtered);
  const focused = await view.evaluate(() => document.activeElement?.tagName ?? "");
  check(`${label}: focus moves to the results heading`, focused === "H2", focused);

  const overflow = await view.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  check(`${label}: no horizontal overflow`, !overflow);
  const violations = await axe(page);
  check(`${label}: axe`, violations.length === 0, violations);
  const refused = await page.evaluate(() => document.body.dataset.refused ?? "");
  check(`${label}: no call refused by the host`, refused === "", refused);
  check(`${label}: no dialog`, dialogs.length === 0, dialogs);
  check(`${label}: no console error`, consoleErrors.length === 0, consoleErrors);
  check(`${label}: no request outside the host`, outside.length === 0, outside);
  if (out)
    await page.screenshot({
      path: path.join(out, `knowledge-explorer-${theme}-${width}.png`),
      fullPage: true,
    });
  results.push({
    fixture: "handbook",
    theme,
    width,
    axeViolations: violations,
    shared: updates.length,
  });
  await page.close();
}

for (const theme of ["light", "dark"] as const)
  for (const [width, size] of [
    ["desktop", { width: 1280, height: 900 }],
    ["narrow", { width: 360, height: 800 }],
  ] as const) {
    const context = await browser.newContext({ viewport: size, colorScheme: theme });
    await full(context, theme, width);
    await context.close();
  }

for (const theme of ["light", "dark"] as const) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const states: [Fixture, (text: string) => boolean][] = [
    ["empty", (t) => t.includes("No documents match.") && t.includes("current")],
    [
      "behind",
      (t) => t.includes("behind") && t.includes("not evidence") && t.includes("Reference head"),
    ],
    ["unavailable", (t) => t.includes("unavailable") && t.includes("could not be read")],
  ];
  for (const [fixture, expected] of states) {
    const view = await open(page, fixture, theme);
    const text = (await view.locator("main").textContent()) ?? "";
    check(`${theme}: ${fixture} state`, expected(text), text.slice(0, 400));
    const v = await axe(page);
    check(`${theme}: ${fixture}: axe`, v.length === 0, v);
    results.push({ fixture, theme, axeViolations: v });
  }
  const view = await open(page, "expired", theme);
  await view.getByRole("button", { name: "Read sections" }).first().click();
  const expired = await until(async () =>
    ((await view.locator("main").textContent()) ?? "").includes("This result has expired"),
  );
  check(`${theme}: expired sections say so`, expired);
  const motion = await view.evaluate(
    () => getComputedStyle(document.querySelector("button") as Element).transitionDuration,
  );
  check(`${theme}: reduced motion: no transition`, motion === "0s", motion);
  const v = await axe(page);
  check(`${theme}: expired: axe`, v.length === 0, v);
  results.push({ fixture: "expired", theme, axeViolations: v, transition: motion });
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
  console.error(
    `knowledge explorer: ${failures.length} check(s) failed\n- ${failures.join("\n- ")}`,
  );
  process.exit(1);
}
console.log(`knowledge explorer: every check passed (${results.length} runs)`);
