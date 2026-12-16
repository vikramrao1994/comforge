/**
 * `bun tooling/brand/brand.ts [--check]` — writes the Comforge brand SVGs in docs/assets/brand/
 * from this one source, or (`--check`) fails when a committed file differs from it.
 *
 * The wordmark is drawn as monoline stroke paths, not text, so it renders identically without
 * any installed font. The social preview's tagline is text (system sans stack); its PNG is
 * rasterized from the SVG by `bun tooling/brand/social.ts` (needs agent-browser, not run in CI).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Not Bun's import.meta.dir: the website's unit tests (Node) import PALETTE from here.
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/assets/brand");

/**
 * The one palette of every generated asset (brand, diagrams, charts, demos) and of the website's
 * theme (apps/website/app/assets/css/main.css): restrained slate, aligned with the owner's design
 * system (review M22–M28 on #85). Contrast ≥ 4.5:1 for every text pairing, ≥ 3:1 for marks.
 * `warning` is semantic only: a chart bar where Comforge costs more (a counterexample).
 */
export const PALETTE = {
  light: {
    ink: "#0f172a",
    muted: "#475569",
    accent: "#1f2937",
    onAccent: "#ffffff",
    canvas: "#ffffff",
    surface: "#f8fafc",
    border: "#e2e8f0",
    line: "#64748b",
    neutral: "#94a3b8",
    warning: "#b45309",
    people: { fill: "#fff8e6", stroke: "#b45309" },
  },
  dark: {
    ink: "#f8fafc",
    muted: "#94a3b8",
    accent: "#e2e8f0",
    onAccent: "#0f172a",
    canvas: "#0f172a",
    surface: "#1e293b",
    border: "#334155",
    line: "#94a3b8",
    neutral: "#64748b",
    warning: "#f59e0b",
    people: { fill: "#2b2111", stroke: "#d97706" },
  },
} as const;

const STROKE = 3.4;

/** The mark: an accent tile with a prompt chevron and cursor bar. 40×40. */
function mark(x: number, y: number, s: { accent: string; onAccent: string }) {
  return [
    `<rect x="${x}" y="${y}" width="40" height="40" rx="9" fill="${s.accent}"/>`,
    `<path d="M${x + 12} ${y + 12.5} L${x + 20} ${y + 20} L${x + 12} ${y + 27.5} M${x + 23} ${y + 27.5} H${x + 29}" fill="none" stroke="${s.onAccent}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`,
  ].join("");
}

/** "comforge" in geometric monoline lowercase; x-height 10→30, baseline 30. Width ≈ 187. */
function wordmark(ox: number, oy: number, ink: string) {
  const p = (d: string) =>
    d.replace(/([XY])([-\d.]+)/g, (_, axis: string, n: string) =>
      String(Number(n) + (axis === "X" ? ox : oy)),
    );
  // Coordinates are written with X/Y prefixes so the offset can be applied, then stripped.
  const d = [
    // c
    "MX17.07 Y12.93 A10 10 0 1 0 X17.07 Y27.07",
    // o
    "MX33 Y10 A10 10 0 1 1 X32.99 Y10 Z",
    // m
    "MX49 Y10 VY30 MX49 Y16 A6 6 0 0 1 X61 Y16 VY30 MX61 Y16 A6 6 0 0 1 X73 Y16 VY30",
    // f
    "MX91 Y3.2 A7 7 0 0 0 X83 Y9 VY30 MX78.5 Y12 HX89",
    // o
    "MX107 Y10 A10 10 0 1 1 X106.99 Y10 Z",
    // r
    "MX123 Y10 VY30 MX123 Y19 A9 9 0 0 1 X133.5 Y10.4",
    // g
    "MX149 Y10 A10 10 0 1 1 X148.99 Y10 Z MX159 Y10 VY31 A8 8 0 0 1 X144 Y35.5",
    // e
    "MX165 Y20 HX185 A10 10 0 1 0 X182.07 Y27.07",
  ]
    .map(p)
    .join(" ");
  return `<path d="${d.replace(/[XY]/g, "")}" fill="none" stroke="${ink}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function logo(scheme: "light" | "dark") {
  const s = PALETTE[scheme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="48" viewBox="0 0 250 48" role="img" aria-labelledby="t"><title id="t">Comforge</title>${mark(2, 4, s)}${wordmark(58, 4, s.ink)}</svg>\n`;
}

function markOnly() {
  const s = PALETTE.light;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" role="img" aria-labelledby="t"><title id="t">Comforge</title>${mark(2, 2, s)}</svg>\n`;
}

const SANS = `ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

/** GitHub social preview, 1280×640 (GitHub's recommended size), dark. */
function social() {
  const s = PALETTE.dark;
  const scale = 3;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" role="img" aria-labelledby="t"><title id="t">Comforge — Your agents write code. Comforge makes the work hold together.</title>
<rect width="1280" height="640" fill="${s.canvas}"/>
<rect x="0" y="0" width="1280" height="6" fill="${s.accent}"/>
<g transform="translate(120 104) scale(${scale})">${mark(0, 0, s)}${wordmark(56, 0, s.ink)}</g>
<text x="120" y="332" fill="${s.ink}" font-family="${SANS}" font-size="56" font-weight="600">Your agents write code.</text>
<text x="120" y="400" fill="${s.ink}" font-family="${SANS}" font-size="56" font-weight="600">Comforge makes the work hold together.</text>
<text x="120" y="462" fill="${s.muted}" font-family="${SANS}" font-size="28">An open-source engineering harness for the agents you already use</text>
<text x="120" y="560" fill="${s.accent}" font-family="${MONO}" font-size="26">npm install --save-dev @comforge/cli @comforge/knowledge</text>
</svg>
`;
}

export const FILES: Record<string, () => string> = {
  "comforge-logo-light.svg": () => logo("light"),
  "comforge-logo-dark.svg": () => logo("dark"),
  "comforge-mark.svg": markOnly,
  "social-preview.svg": social,
};

/** Problems with the committed brand files (empty when they match this source). */
export function checkBrand(): string[] {
  const problems: string[] = [];
  for (const [name, make] of Object.entries(FILES)) {
    const file = path.join(OUT, name);
    if (!existsSync(file) || readFileSync(file, "utf8") !== make())
      problems.push(
        `docs/assets/brand/${name} differs from tooling/brand/brand.ts: run bun tooling/brand/brand.ts`,
      );
  }
  if (!existsSync(path.join(OUT, "social-preview.png")))
    problems.push(
      "docs/assets/brand/social-preview.png is missing: run bun tooling/brand/social.ts",
    );
  return problems;
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const problems = checkBrand();
    for (const p of problems) console.log(p);
    process.exit(problems.length ? 1 : 0);
  }
  for (const [name, make] of Object.entries(FILES)) writeFileSync(path.join(OUT, name), make());
  console.log(`wrote ${Object.keys(FILES).length} files to docs/assets/brand`);
}
