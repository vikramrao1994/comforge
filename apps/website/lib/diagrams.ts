/**
 * Mermaid diagrams in the docs: the one owner of what a diagram fence is, which sources are
 * accepted, how a rendered asset is named and checked, and what the site writes in place of the
 * fence. Pure: no file system, no browser. `renderer/render.ts` renders the accepted sources to SVG
 * (a browser is needed for text layout, so it is not part of the build); `scripts/sync.ts` checks
 * the committed assets and replaces each fence when it builds the site, so the Cloudflare build
 * needs neither Mermaid nor a browser.
 *
 * The Markdown fence stays the only source: GitHub renders it, the site renders the committed SVG
 * named by the digest of everything that decides the picture (source, Mermaid version, the
 * configuration of both themes, the post-processing). A changed source names an asset that does
 * not exist yet, so the build fails until `bun run diagrams` renders it; a stale picture cannot
 * ship.
 */
import { createHash } from "node:crypto";
import type { Code, Heading, Nodes } from "mdast";
import { toString as mdastText } from "mdast-util-to-string";
import { PALETTE } from "../../../tooling/brand/brand";
import { parseMarkdown } from "./markdown";

/** The renderer's pinned Mermaid (renderer/package.json); render.ts refuses any other version. */
export const MERMAID_VERSION = "12.4.1";
/** Bump when render.ts's post-processing changes what it writes: every digest changes with it. */
export const POSTPROCESS_VERSION = 1;
/** Where the assets live, repository-relative; the site serves docs/assets/ at /docs-assets/. */
export const ASSET_DIR = "docs/assets/mermaid";
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/**
 * The diagram types the corpus uses. Another type is refused until it is rendered, checked against
 * the SVG allowlist and themed on purpose: a new type is a change of its own, not a surprise.
 */
export const DIAGRAM_TYPES = ["flowchart", "sequenceDiagram", "stateDiagram-v2", "xychart-beta"];

/** Bounds on untrusted input: Mermaid's layout cost grows with the source. */
export const LIMITS = { bytes: 8_000, lines: 120, renderMs: 20_000, svgBytes: 35_000 } as const;

/** Fonts every reader's system has metric-compatible versions of, so labels fit their boxes. */
export const FONT = "Arial, Helvetica, 'Liberation Sans', sans-serif";

/**
 * Diagrams allowed over the per-SVG budget, each with its reason. Keyed by source file and
 * accessible title; an exception that matches no diagram fails the build. The budget was 10 240 B
 * (the visual identity's 10 KB) with one exception at 16 384 B; the owner's amendment on #145 made
 * it 35 000 B for documentation diagrams, so that exception, now below the general budget, was
 * removed rather than left to lower its diagram's allowance.
 */
export const BUDGET_EXCEPTIONS: Record<string, { bytes: number; why: string }> = {};

export function budgetKey(d: Pick<Diagram, "source" | "title">): string {
  return `${d.source} · ${d.title}`;
}

/** The byte budget of one diagram's SVG. */
export function budgetFor(d: Pick<Diagram, "source" | "title">): number {
  return BUDGET_EXCEPTIONS[budgetKey(d)]?.bytes ?? LIMITS.svgBytes;
}

export interface Diagram {
  /** Repository-relative Markdown file. */
  source: string;
  /** 1-based line and column of the opening fence. */
  line: number;
  column: number;
  /** Offsets of the whole fence (opening to closing) in the file. */
  start: number;
  end: number;
  text: string;
  kind: string;
  title: string;
  description: string;
  /** The nearest heading above the fence, for reports. */
  heading: string;
  /** False when the fence sits inside a list, quote or other container. */
  topLevel: boolean;
  digest: string;
}

/** Both themes' Mermaid configuration. Part of every digest: a palette change re-renders. */
export function mermaidConfig(theme: Theme): Record<string, unknown> {
  const p = PALETTE[theme];
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    darkMode: theme === "dark",
    deterministicIds: true,
    deterministicIDSeed: "comforge",
    htmlLabels: false,
    maxTextSize: LIMITS.bytes,
    maxEdges: 200,
    fontFamily: FONT,
    // Directives are refused in the source; this also stops any key from being overridden.
    secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "htmlLabels"],
    // Labels wrap at spaces within this width; a narrower one breaks words like package names.
    flowchart: { htmlLabels: false, useMaxWidth: false, padding: 12, wrappingWidth: 320 },
    sequence: { useMaxWidth: false, mirrorActors: false },
    state: { useMaxWidth: false },
    xyChart: { useMaxWidth: false, width: 720, height: 420 },
    themeVariables: {
      fontFamily: FONT,
      fontSize: "15px",
      darkMode: theme === "dark",
      background: p.canvas,
      primaryColor: p.surface,
      primaryTextColor: p.ink,
      primaryBorderColor: p.line,
      secondaryColor: p.surface,
      secondaryTextColor: p.ink,
      secondaryBorderColor: p.line,
      tertiaryColor: p.canvas,
      tertiaryTextColor: p.ink,
      tertiaryBorderColor: p.border,
      lineColor: p.line,
      textColor: p.ink,
      mainBkg: p.surface,
      nodeBorder: p.line,
      clusterBkg: p.canvas,
      clusterBorder: p.border,
      titleColor: p.ink,
      edgeLabelBackground: p.canvas,
      // Sequence diagrams.
      actorBkg: p.surface,
      actorBorder: p.line,
      actorTextColor: p.ink,
      actorLineColor: p.neutral,
      signalColor: p.ink,
      signalTextColor: p.ink,
      labelBoxBkgColor: p.surface,
      labelBoxBorderColor: p.line,
      labelTextColor: p.ink,
      loopTextColor: p.ink,
      noteBkgColor: p.surface,
      noteBorderColor: p.border,
      noteTextColor: p.muted,
      activationBkgColor: p.border,
      activationBorderColor: p.line,
      // State diagrams.
      stateBkg: p.surface,
      stateLabelColor: p.ink,
      transitionColor: p.line,
      transitionLabelColor: p.ink,
      specialStateColor: p.accent,
      innerEndBackground: p.accent,
      compositeBackground: p.canvas,
      altBackground: p.surface,
      // Charts: one series, drawn in the action colour.
      xyChart: {
        backgroundColor: p.canvas,
        titleColor: p.ink,
        xAxisLabelColor: p.muted,
        xAxisTitleColor: p.ink,
        xAxisTickColor: p.line,
        xAxisLineColor: p.line,
        yAxisLabelColor: p.muted,
        yAxisTitleColor: p.ink,
        yAxisTickColor: p.line,
        yAxisLineColor: p.line,
        plotColorPalette: p.accent,
      },
    },
  };
}

/** The digest that names a diagram's assets: everything that decides the picture. */
export function diagramDigest(text: string): string {
  const inputs = {
    renderer: `mermaid@${MERMAID_VERSION}`,
    postprocess: POSTPROCESS_VERSION,
    config: Object.fromEntries(THEMES.map((t) => [t, mermaidConfig(t)])),
    text: normalizeSource(text),
  };
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
}

/** Line endings and trailing blanks do not change a diagram, so they do not change its name. */
export function normalizeSource(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

/** Repository-relative path of one theme's asset; only the digest varies, so it cannot escape. */
export function assetPath(digest: string, theme: Theme): string {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error(`not a diagram digest: ${digest}`);
  return `${ASSET_DIR}/${digest.slice(0, 16)}-${theme}.svg`;
}

/** The site URL of an asset (docs/assets/ is copied to /docs-assets/). */
export function assetUrl(digest: string, theme: Theme): string {
  return `/docs-assets/${assetPath(digest, theme).slice("docs/assets/".length)}`;
}

function accLine(text: string, key: "accTitle" | "accDescr"): string {
  const one = text.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, "m"));
  if (one) return one[1].trim();
  const block = text.match(new RegExp(`^\\s*${key}\\s*\\{([\\s\\S]*?)\\}`, "m"));
  return block ? block[1].replace(/\s+/g, " ").trim() : "";
}

/** Every Mermaid fence in a Markdown file, found with the Markdown parser (GFM), not a pattern. */
export function findDiagrams(md: string, source: string): Diagram[] {
  // A diagram fence's info string is "mermaid": a doc without the word has none.
  if (!md.includes("mermaid")) return [];
  const tree = parseMarkdown(md);
  const out: Diagram[] = [];
  let heading = "";
  const visit = (node: Nodes, topLevel: boolean) => {
    if (node.type === "heading") heading = mdastText(node as Heading);
    if (node.type === "code" && (node as Code).lang === "mermaid") {
      const code = node as Code;
      const text = normalizeSource(code.value);
      const first = text.split("\n").find((l) => l.trim() && !l.trim().startsWith("%%")) ?? "";
      out.push({
        source,
        line: code.position?.start.line ?? 0,
        column: code.position?.start.column ?? 0,
        start: code.position?.start.offset ?? 0,
        end: code.position?.end.offset ?? 0,
        text,
        kind: first.trim().split(/\s+/)[0] ?? "",
        title: accLine(text, "accTitle"),
        description: accLine(text, "accDescr"),
        heading,
        topLevel,
        digest: diagramDigest(text),
      });
    }
    if ("children" in node)
      for (const child of node.children as Nodes[]) visit(child, node.type === "root");
  };
  visit(tree, true);
  return out;
}

/**
 * Why a diagram's source cannot be rendered for the site, each with its location and the fix.
 * The source is untrusted: no directive or configuration, no links or callbacks, no HTML except
 * a line break, no styling (colours come from the palette), and bounded size.
 */
export function sourceProblems(d: Diagram): string[] {
  const at = `${d.source}:${d.line}`;
  const problems: string[] = [];
  const add = (m: string) => problems.push(`${at}: mermaid diagram ${m}`);
  if (!d.topLevel)
    add(
      "sits inside a list, quote or other block; the site renders top-level diagrams only (move it out of the container)",
    );
  if (!DIAGRAM_TYPES.includes(d.kind))
    add(
      `type "${d.kind}" is not supported on the site (supported: ${DIAGRAM_TYPES.join(", ")}; see docs/contributing/website.md#diagrams)`,
    );
  if (Buffer.byteLength(d.text) > LIMITS.bytes) add(`is over ${LIMITS.bytes} bytes`);
  if (d.text.split("\n").length > LIMITS.lines) add(`is over ${LIMITS.lines} lines`);
  if (!d.title) add("has no accTitle: give it a short accessible title (accTitle: …)");
  if (!d.description)
    add("has no accDescr: describe what it shows in a sentence or two (accDescr: …)");
  const rules: [RegExp, string][] = [
    [/%%\s*\{/, "uses a directive (%%{…}%%); configuration is the site's, not the source's"],
    [/^\s*---\s*$/m, "has a front-matter configuration block; configuration is the site's"],
    [/^\s*(click|call)\b/m, "uses click or call: diagrams on the site carry no links or callbacks"],
    [/\b(href|javascript|data|vbscript)\s*:/i, "contains a URL scheme; diagrams carry no links"],
    [
      /^\s*(style|classDef|class|linkStyle|cssClass)\b/m,
      "sets its own styles; colours come from the palette",
    ],
    [/:::/, "assigns a class with :::; colours come from the palette"],
    [/<(?!br\s*\/?>)[a-zA-Z!/?]/i, "contains HTML other than <br/>"],
    [/(https?:)?\/\//i, "contains a URL; diagrams carry no links"],
  ];
  for (const [re, why] of rules) if (re.test(d.text)) add(why);
  // Mermaid (and so GitHub) reads ';' as the end of a statement: the rest of a label becomes new
  // nodes or a parse error. Quoted text and the accessibility lines (read to the line's end) are
  // safe.
  const statements = d.text
    .split("\n")
    .filter((l) => !/^\s*acc(Title|Descr)\s*:/.test(l))
    .map((l) => l.replace(/"[^"]*"/g, '""'));
  if (statements.some((l) => l.includes(";")))
    add("contains ';' outside quotes, which ends the statement there (use a comma)");
  return problems;
}

// ---------------------------------------------------------------- the rendered SVG

/** Elements a rendered diagram may contain. No script, foreignObject, image, use, a or animation. */
const ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "style",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "marker",
]);

/** Attributes a rendered diagram may carry; anything else (on*, href, src, …) is refused. */
const ATTRIBUTES = new Set([
  "xmlns",
  "id",
  "class",
  "style",
  "role",
  "viewBox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "dx",
  "dy",
  "d",
  "points",
  "transform",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "opacity",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "refX",
  "refY",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "orient",
  "marker-start",
  "marker-mid",
  "marker-end",
  "preserveAspectRatio",
]);
const ARIA = /^aria-(label|labelledby|describedby|roledescription|hidden)$/;

/** CSS or attribute text that could fetch, execute or escape: refused wherever it appears. */
const UNSAFE_VALUE = [
  /url\(\s*(?!['"]?#[\w-]+['"]?\s*\))/i,
  /@import|@font-face|@namespace|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i,
  /\\/,
];

const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/**
 * The text an XML parser sees: attribute values and <style> text are decoded before CSS reads
 * them, so `&#117;rl(…)` is a url() and `@&#105;mport` an @import. Checks run on this, not on the
 * raw bytes. A named entity other than XML's five is refused (an SVG has no DTD to define one).
 */
export function decodeXml(text: string, problems: string[] = []): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][\w.-]*);?/g, (all, ref: string) => {
    if (!all.endsWith(";")) {
      problems.push(`unterminated character reference ${all}`);
      return all;
    }
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      if (!Number.isInteger(code) || code < 1 || code > 0x10ffff) {
        problems.push(`invalid character reference ${all}`);
        return "";
      }
      return String.fromCodePoint(code);
    }
    const known = PREDEFINED[ref];
    if (known === undefined) problems.push(`entity ${all} is not allowed`);
    return known ?? "";
  });
}

/**
 * Checks a rendered SVG against the allowlist: it must be one well-formed <svg> element of allowed
 * elements and attributes, with no external reference of any kind (every url() and marker points
 * at an id in the same file). An empty list means it may ship.
 */
export function svgProblems(svg: string, budget: number = LIMITS.svgBytes): string[] {
  const problems: string[] = [];
  if (!svg.startsWith("<svg ")) problems.push("does not start with <svg");
  if (!svg.trimEnd().endsWith("</svg>")) problems.push("does not end with </svg>");
  if (/<[!?]/.test(svg))
    problems.push("contains a comment, CDATA, doctype or processing instruction");
  if (Buffer.byteLength(svg) > budget)
    problems.push(`is ${Buffer.byteLength(svg)} bytes, over the ${budget}-byte budget`);
  const ids = new Set<string>();
  const refs: string[] = [];
  const stack: string[] = [];
  const tag = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[a-zA-Z][\w:-]*="[^"<]*")*)\s*(\/?)>/y;
  const attr = /\s+([a-zA-Z][\w:-]*)="([^"<]*)"/g;
  let i = 0;
  let styleText = "";
  while (i < svg.length) {
    const lt = svg.indexOf("<", i);
    if (lt < 0) break;
    const text = svg.slice(i, lt);
    if (stack.at(-1) === "style") styleText += decodeXml(text, problems);
    else {
      decodeXml(text, problems);
      if (/[<>]/.test(text)) problems.push("contains a stray angle bracket in text");
    }
    tag.lastIndex = lt;
    const m = tag.exec(svg);
    if (!m) {
      problems.push(`malformed markup at offset ${lt}`);
      break;
    }
    const [all, close, name, attrs, selfClose] = m as unknown as [
      string,
      string,
      string,
      string,
      string,
    ];
    if (!ELEMENTS.has(name)) problems.push(`element <${name}> is not allowed`);
    if (close) {
      if (stack.pop() !== name) problems.push(`unbalanced </${name}>`);
    } else {
      for (const a of attrs.matchAll(attr)) {
        const [, key, raw] = a as unknown as [string, string, string];
        const value = decodeXml(raw, problems);
        if (!ATTRIBUTES.has(key) && !ARIA.test(key))
          problems.push(`attribute ${key} on <${name}> is not allowed`);
        if (key === "id") ids.add(value);
        for (const re of UNSAFE_VALUE)
          if (re.test(value)) problems.push(`unsafe value in ${key} on <${name}>`);
        for (const r of value.matchAll(/url\(\s*['"]?#([\w-]+)/g)) refs.push(r[1] as string);
        if (key === "aria-labelledby" || key === "aria-describedby")
          refs.push(...value.split(/\s+/).filter(Boolean));
      }
      if (!selfClose) stack.push(name);
    }
    i = lt + all.length;
  }
  if (stack.length) problems.push(`unclosed <${stack.join("> <")}>`);
  for (const re of UNSAFE_VALUE) if (re.test(styleText)) problems.push("unsafe CSS in <style>");
  for (const r of styleText.matchAll(/url\(\s*['"]?#([\w-]+)/g)) refs.push(r[1] as string);
  for (const r of refs) if (!ids.has(r)) problems.push(`reference to missing id #${r}`);
  return [...new Set(problems)];
}

/** Attributes whose numbers are layout: they follow the fonts' metrics on the machine that renders. */
const GEOMETRY = new Set([
  "d",
  "points",
  "transform",
  "viewBox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "dx",
  "dy",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "refX",
  "refY",
  "markerWidth",
  "markerHeight",
]);

/** Most a geometry number may move between platforms' text metrics (observed: 4 px; docs-skill-001). */
export const GEOMETRY_TOLERANCE = 8;

/**
 * Whether `committed` is a rendering of the same source as `fresh`: byte-identical, or identical in
 * everything but the numbers of layout attributes, each within `tolerance` CSS pixels. Text,
 * elements, colours, classes, styles and every other attribute must match exactly, so a changed
 * label, colour or element is refused. Returns the largest geometry difference, or a reason.
 */
export function compareRenderings(
  committed: string,
  fresh: string,
  tolerance: number = GEOMETRY_TOLERANCE,
): { ok: true; delta: number } | { ok: false; reason: string } {
  if (committed === fresh) return { ok: true, delta: 0 };
  const split = (svg: string) => {
    const numbers: number[] = [];
    const skeleton = svg.replace(
      /(\s)([a-zA-Z][\w:-]*)="([^"]*)"/g,
      (all, sp: string, key: string, value: string) => {
        if (!GEOMETRY.has(key)) return all;
        return `${sp}${key}="${value.replace(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g, (n) => {
          numbers.push(Number(n));
          return "#";
        })}"`;
      },
    );
    return { skeleton, numbers };
  };
  const a = split(committed);
  const b = split(fresh);
  if (a.skeleton !== b.skeleton || a.numbers.length !== b.numbers.length)
    return {
      ok: false,
      reason: "differs in more than layout (text, elements, colours or attributes)",
    };
  let delta = 0;
  for (const [i, n] of a.numbers.entries())
    delta = Math.max(delta, Math.abs(n - (b.numbers[i] as number)));
  if (delta > tolerance)
    return { ok: false, reason: `layout moved ${delta} px, over the ${tolerance} px tolerance` };
  return { ok: true, delta };
}

/** The intrinsic size of a rendered SVG (its width and height attributes, in CSS pixels). */
export function svgSize(svg: string): { width: number; height: number } | null {
  const root = svg.match(/^<svg\b[^>]*>/)?.[0] ?? "";
  const w = Number(root.match(/\swidth="([\d.]+)"/)?.[1]);
  const h = Number(root.match(/\sheight="([\d.]+)"/)?.[1]);
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

// ---------------------------------------------------------------- the page

/**
 * What the site writes in place of a fence: a `docs-diagram` block (components/content/
 * DocsDiagram.vue) with both themes' assets, the accessible title and description, and the
 * original source as the block's content (shown on request, never rendered as a diagram).
 */
export function diagramBlock(d: Diagram, size: { width: number; height: number }): string {
  const longest = Math.max(0, ...[...d.text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const props = {
    title: d.title,
    description: d.description,
    light: assetUrl(d.digest, "light"),
    dark: assetUrl(d.digest, "dark"),
    width: Math.round(size.width),
    height: Math.round(size.height),
  };
  return [
    "::docs-diagram",
    "---",
    ...Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`),
    "---",
    `${fence}text`,
    d.text,
    fence,
    "::",
  ].join("\n");
}

/** Replaces each diagram fence of a file with its block; other text is left byte for byte. */
export function replaceDiagrams(md: string, blocks: { d: Diagram; block: string }[]): string {
  let out = md;
  for (const { d, block } of [...blocks].sort((a, b) => b.d.start - a.d.start))
    out = out.slice(0, d.start) + block + out.slice(d.end);
  return out;
}
