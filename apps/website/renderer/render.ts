/**
 * `bun run diagrams` (in apps/website) — renders every Mermaid fence in docs/ to the committed
 * light and dark SVGs in docs/assets/mermaid/, named by lib/diagrams.ts's digest, and deletes
 * assets no fence names any more. The site build never runs this: it checks the committed assets
 * (scripts/sync.ts), so neither Cloudflare nor the website CI job needs Mermaid or a browser.
 *
 * Text layout needs a browser, so this drives the pinned Playwright Chromium (the one the
 * end-to-end tests use) with every network request refused, loads the pinned Mermaid from this
 * directory's lockfile, and renders with the site's configuration only (the source may not carry
 * any). Each SVG is post-processed (unused definitions, animation and data attributes removed,
 * numbers rounded, a panel drawn) and must pass the allowlist in lib/diagrams.ts before it is
 * written. Any failure names the source file and line and writes nothing. With --check it writes
 * nothing at all and fails unless every committed asset is a rendering of its source: identical
 * except for layout numbers within a few pixels, which follow the machine's font metrics.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PALETTE } from "../../../tooling/brand/brand";
import {
  ASSET_DIR,
  assetPath,
  budgetFor,
  compareRenderings,
  type Diagram,
  findDiagrams,
  GEOMETRY_TOLERANCE,
  LIMITS,
  MERMAID_VERSION,
  mermaidConfig,
  sourceProblems,
  svgProblems,
  THEMES,
  type Theme,
} from "../lib/diagrams";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");
const MERMAID = path.join(HERE, "node_modules", "mermaid");
const CHECK = process.argv.includes("--check");

function docsFiles(dir = "docs"): string[] {
  return readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return docsFiles(rel);
    return e.name.endsWith(".md") ? [rel] : [];
  });
}

/** Every diagram in docs/, and every reason one cannot be rendered. */
export function inventory(): { diagrams: Diagram[]; problems: string[] } {
  const diagrams = docsFiles().flatMap((f) =>
    findDiagrams(readFileSync(path.join(REPO, f), "utf8"), f),
  );
  return { diagrams, problems: diagrams.flatMap(sourceProblems) };
}

/** Runs in the page: renders one diagram and post-processes the SVG with the DOM. */
async function renderInPage(args: {
  text: string;
  config: Record<string, unknown>;
  panel: { fill: string; stroke: string };
}): Promise<string> {
  // biome-ignore lint/suspicious/noExplicitAny: the page's global Mermaid has no types here.
  const mermaid = (globalThis as any).mermaid;
  mermaid.initialize(args.config);
  await mermaid.parse(args.text);
  const { svg } = await mermaid.render("m", args.text);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName !== "svg") throw new Error("Mermaid did not return an SVG");
  const all = () => [...root.querySelectorAll("*")];
  // One decimal is below a pixel at any zoom the site offers.
  const round = (s: string) =>
    s.replace(/-?\d*\.\d{2,}/g, (n) => String(Number(Number(n).toFixed(1))));
  const NUMERIC = new Set(["d", "points", "transform", "x", "y", "width", "height", "x1", "x2", "y1", "y2", "dx", "dy", "rx", "ry", "cx", "cy", "r"]);
  for (const el of all())
    for (const a of [...el.attributes]) {
      // Data attributes (edge geometry, ids) and Mermaid's `name` are never read by an image;
      // "normal" font attributes restate the default.
      if (a.name.startsWith("data-") || a.name === "name") el.removeAttribute(a.name);
      else if (/^font-(weight|style)$/.test(a.name) && /^(normal|400)$/.test(a.value))
        el.removeAttribute(a.name);
      else if (a.name === "style") {
        // The font family is set once on the root; repeating it on every label only adds bytes.
        // The browser's CSS parser normalizes it (Mermaid writes `fill:none;;;fill:none`).
        const parsed = (el as SVGElement).style;
        parsed.removeProperty("font-family");
        const v = round(parsed.cssText).trim();
        if (v) el.setAttribute("style", v);
        else el.removeAttribute("style");
      } else if (NUMERIC.has(a.name)) el.setAttribute(a.name, round(a.value));
    }
  // Definitions nothing references: Mermaid writes every marker, icon and filter a diagram type
  // might need. A <use> would be refused by the allowlist, so a symbol is never needed.
  const serialized = () => new XMLSerializer().serializeToString(root);
  for (const def of root.querySelectorAll(
    "marker, filter, linearGradient, radialGradient, clipPath, symbol",
  ))
    if (def.localName === "symbol" || serialized().split(`#${def.id}`).length < 2) def.remove();
  // CSS: no animation or filter, no at-rules, only selectors that match something drawn here.
  const kept: { selector: string; body: string }[] = [];
  for (const style of root.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? "");
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSStyleRule)) continue; // @keyframes and other at-rules
      if (/animation|filter/.test(rule.style.cssText)) continue;
      for (const sel of rule.selectorText.split(",").map((x) => x.trim())) {
        if (/\[data-|:root/.test(sel)) continue;
        let matches = sel === "#m";
        try {
          matches ||= root.querySelector(sel.replace(/^#m\b/, ":scope")) !== null;
        } catch {}
        // Mermaid draws edge-label backgrounds at half opacity, so a line shows through the text;
        // an opaque background keeps the label legible.
        const body = /edgeLabel/.test(sel)
          ? rule.style.cssText.replace(/opacity: 0\.5;/, "opacity: 1;")
          : rule.style.cssText;
        if (matches) kept.push({ selector: sel, body });
      }
    }
  }
  for (const style of [...root.querySelectorAll("style")]) style.remove();
  // Merge consecutive selectors with the same body back into one rule.
  const rules: string[] = [];
  for (let i = 0; i < kept.length; ) {
    const group = [kept[i] as { selector: string; body: string }];
    while (kept[i + group.length]?.body === group[0]?.body) group.push(kept[i + group.length] as never);
    rules.push(`${group.map((g) => g.selector).join(",")}{${group[0]?.body}}`);
    i += group.length;
  }
  const css = round(rules.join(""));
  // Class names only matter to the kept CSS; ids only to references. The rest are dropped.
  const classUsed = (c: string) => css.includes(`.${c}`) && new RegExp(`\\.${c.replace(/[^\w-]/g, "")}(?![\\w-])`).test(css);
  for (const el of all()) {
    const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter((c) => c && classUsed(c));
    if (cls.length) el.setAttribute("class", cls.join(" "));
    else el.removeAttribute("class");
  }
  // Compound selectors that select by id (`[id$="-arrowhead"]`): an element they match keeps its id.
  const idSelectors = kept.flatMap((k) => k.selector.split(/\s+|>/).filter((p) => p.includes("[id")));
  const others = (skip: Element) =>
    `${css} ${[root, ...all()]
      .flatMap((el) => [...el.attributes].filter((a) => !(el === skip && a.name === "id")).map((a) => a.value))
      .join(" ")}`;
  for (const el of all()) {
    const id = el.getAttribute("id");
    if (!id) continue;
    const styled = idSelectors.some((sel) => {
      try {
        return el.matches(sel);
      } catch {
        return false;
      }
    });
    const e = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const referenced = new RegExp(`#${e}(?![\\w-])|(^|\\s)${e}(\\s|$)`).test(others(el));
    if (!styled && !referenced) el.removeAttribute("id");
  }
  for (const g of [...root.querySelectorAll("g, defs")].reverse())
    if (!g.attributes.length && !g.childNodes.length) g.remove();
  // An intrinsic size for <img>, and the diagram's own panel (visual identity: own background).
  const [vx, vy, vw, vh] = (root.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  if (!(vw && vh)) throw new Error("the SVG has no viewBox");
  const pad = 8;
  const box = [vx - pad, vy - pad, vw + 2 * pad, vh + 2 * pad].map((n) => Number(n.toFixed(1)));
  root.setAttribute("viewBox", box.join(" "));
  root.setAttribute("width", String(Math.ceil(box[2])));
  root.setAttribute("height", String(Math.ceil(box[3])));
  root.removeAttribute("style");
  root.removeAttribute("class");
  root.setAttribute("role", "img");
  root.removeAttribute("aria-roledescription");
  const NS = "http://www.w3.org/2000/svg";
  const sheet = doc.createElementNS(NS, "style");
  sheet.textContent = css;
  const panel = doc.createElementNS(NS, "rect");
  const geometry = { x: box[0] + 0.5, y: box[1] + 0.5, width: box[2] - 1, height: box[3] - 1, rx: 8 };
  for (const [k, v] of Object.entries(geometry)) panel.setAttribute(k, String(Number(v.toFixed(1))));
  panel.setAttribute("fill", args.panel.fill);
  panel.setAttribute("stroke", args.panel.stroke);
  // The panel goes behind everything drawn: after the title and description only.
  const first = [...root.children].find((c) => !["title", "desc"].includes(c.localName)) ?? null;
  root.insertBefore(sheet, first);
  root.insertBefore(panel, first);
  return new XMLSerializer().serializeToString(root).replace(/ xmlns:xlink="[^"]*"/, "");
}

async function main() {
  const pinned = JSON.parse(readFileSync(path.join(MERMAID, "package.json"), "utf8")).version;
  if (pinned !== MERMAID_VERSION)
    throw new Error(
      `renderer has mermaid ${pinned}, lib/diagrams.ts expects ${MERMAID_VERSION}: run bun install --frozen-lockfile in apps/website/renderer`,
    );
  const { diagrams, problems } = inventory();
  if (problems.length) {
    for (const p of problems) console.error(`diagrams: ${p}`);
    process.exit(1);
  }
  const unique = [...new Map(diagrams.map((d) => [d.digest, d])).values()];
  const out = new Map<string, string>();
  const browser = await chromium.launch().catch((e: Error) => {
    throw new Error(
      `cannot start Chromium (${e.message.split("\n")[0]}): run bunx playwright install chromium in apps/website`,
    );
  });
  try {
    const context = await browser.newContext({ offline: true, javaScriptEnabled: true });
    const page = await context.newPage();
    // Nothing leaves the machine: the page has no origin and every request is refused.
    await page.route("**/*", (r) => r.abort());
    const failures: string[] = [];
    for (const d of unique) {
      for (const theme of THEMES as readonly Theme[]) {
        await page.setContent("<!doctype html><html><body></body></html>");
        await page.addScriptTag({ path: path.join(MERMAID, "dist", "mermaid.min.js") });
        const job = page.evaluate(renderInPage, {
          text: d.text,
          config: mermaidConfig(theme),
          panel: { fill: PALETTE[theme].canvas, stroke: PALETTE[theme].border },
        });
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`timed out after ${LIMITS.renderMs} ms`)), LIMITS.renderMs),
        );
        try {
          const svg = `${await Promise.race([job, timeout])}\n`;
          // Inspection only: DIAGRAMS_DUMP=<dir> keeps every rendering, even one that fails below.
          if (process.env.DIAGRAMS_DUMP)
            writeFileSync(path.join(process.env.DIAGRAMS_DUMP, `${path.basename(d.source, ".md")}-${d.line}-${theme}.svg`), svg);
          const bad = svgProblems(svg.trimEnd(), budgetFor(d));
          if (bad.length) throw new Error(`the rendered SVG fails the allowlist: ${bad.join("; ")}`);
          out.set(assetPath(d.digest, theme), svg);
        } catch (e) {
          failures.push(
            `${d.source}:${d.line}: mermaid diagram (${theme}) did not render: ${(e as Error).message.split("\n").slice(0, 4).join(" ⏎ ")}`,
          );
        }
      }
    }
    if (failures.length) {
      for (const f of failures) console.error(`diagrams: ${f}`);
      process.exit(1);
    }
  } finally {
    await browser.close();
  }
  const dir = path.join(REPO, ASSET_DIR);
  if (CHECK) {
    // --check: each committed asset must be what the pinned renderer makes of its source. The
    // digest in a file name only says which source an asset claims; this checks the content.
    // Text metrics differ between operating systems, so layout numbers may move a few pixels;
    // nothing else may differ (lib/diagrams.ts compareRenderings).
    let maxDelta = 0;
    const committed = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".svg")) : [];
    const drift = [
      ...[...out].flatMap(([rel, svg]) => {
        const abs = path.join(REPO, rel);
        if (!existsSync(abs)) return [`${rel} is missing`];
        const same = compareRenderings(readFileSync(abs, "utf8"), svg);
        if (!same.ok) return [`${rel} is not a rendering of its source: ${same.reason}`];
        maxDelta = Math.max(maxDelta, same.delta);
        return [];
      }),
      ...committed
        .filter((f) => !out.has(`${ASSET_DIR}/${f}`))
        .map((f) => `${ASSET_DIR}/${f} is named by no diagram`),
    ];
    for (const d of drift) console.error(`diagrams: ${d}: run \`bun run diagrams\` in apps/website`);
    if (drift.length) process.exit(1);
    console.log(
      `diagrams check passed: ${out.size} committed assets are renderings of ${unique.length} sources (largest layout difference ${maxDelta} px, within ${GEOMETRY_TOLERANCE} px)`,
    );
    return;
  }
  mkdirSync(dir, { recursive: true });
  let written = 0;
  for (const [rel, svg] of out) {
    const abs = path.join(REPO, rel);
    if (existsSync(abs) && readFileSync(abs, "utf8") === svg) continue;
    writeFileSync(abs, svg);
    written++;
  }
  const keep = new Set([...out.keys()].map((r) => path.basename(r)));
  const removed = readdirSync(dir).filter((f) => f.endsWith(".svg") && !keep.has(f));
  for (const f of removed) rmSync(path.join(dir, f));
  const sizes = [...out.values()].map((s) => Buffer.byteLength(s));
  console.log(
    `diagrams: ${diagrams.length} fences, ${unique.length} unique, ${out.size} assets (${written} written, ${removed.length} removed), largest ${Math.max(...sizes)} B`,
  );
}

if (import.meta.main) await main();
