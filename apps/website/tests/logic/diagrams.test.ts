import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ASSET_DIR,
  assetPath,
  assetUrl,
  BUDGET_EXCEPTIONS,
  budgetFor,
  budgetKey,
  compareRenderings,
  DIAGRAM_TYPES,
  type Diagram,
  decodeXml,
  diagramBlock,
  diagramDigest,
  findDiagrams,
  GEOMETRY_TOLERANCE,
  LIMITS,
  replaceDiagrams,
  sourceProblems,
  svgProblems,
  svgSize,
  THEMES,
} from "../../lib/diagrams";
import { BUDGETS, budgetProblems, diagramProblems } from "../../scripts/check-output";
import { generate, placeDiagrams, plainText } from "../../scripts/sync";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ACC = "  accTitle: A title\n  accDescr: What the diagram shows, in words.\n";
const fence = (body: string, lang = "mermaid", ticks = "```") =>
  `${ticks}${lang}\n${body}${ticks}\n`;
const one = (body: string) => findDiagrams(fence(body), "docs/x.md")[0] as Diagram;

describe("finding diagrams with the Markdown parser", () => {
  const md = [
    "# Title",
    "",
    "## Flow",
    "",
    fence(`flowchart LR\n${ACC}  A --> B\n`),
    "## Sequence",
    "",
    fence(`sequenceDiagram\n${ACC}  A->>B: hi\n`),
    fence(`stateDiagram-v2\n${ACC}  [*] --> S\n`),
    fence(`xychart-beta\n${ACC}  bar [1, 2]\n`),
    "An ordinary fence:",
    "",
    fence("const x = 1;\n", "ts"),
    "An example that shows a Mermaid fence as text, nested in a longer fence:",
    "",
    fence(fence("flowchart LR\n  A --> B\n"), "markdown", "````"),
    "- a list item",
    "",
    "  ```mermaid",
    "  flowchart LR",
    "    A --> B",
    "  ```",
    "",
    fence(`flowchart LR\n${ACC}  A --> B\n`),
  ].join("\n");
  const found = findDiagrams(md, "docs/x.md");

  it("finds every mermaid fence and nothing else, with its line, type and heading", () => {
    expect(found.map((d) => [d.kind, d.heading, d.topLevel])).toEqual([
      ["flowchart", "Flow", true],
      ["sequenceDiagram", "Sequence", true],
      ["stateDiagram-v2", "Sequence", true],
      ["xychart-beta", "Sequence", true],
      ["flowchart", "Sequence", false],
      ["flowchart", "Sequence", true],
    ]);
    expect(found[0]?.line).toBe(5);
    expect(md.slice(found[0]?.start, found[0]?.end)).toMatch(/^```mermaid\n[\s\S]*```$/);
  });

  it("reads the accessible title and description from the source", () => {
    expect(found[0]?.title).toBe("A title");
    expect(found[0]?.description).toBe("What the diagram shows, in words.");
    const block = one(
      "flowchart LR\n  accTitle: T\n  accDescr {\n    Two\n    lines\n  }\n  A --> B\n",
    );
    expect(block.description).toBe("Two lines");
  });

  it("names a duplicate diagram by the same digest, so it renders once", () => {
    expect(found[0]?.digest).toBe(found[5]?.digest);
    expect(found[0]?.digest).not.toBe(found[1]?.digest);
  });

  it("refuses a diagram inside a list (the site renders top-level diagrams)", () => {
    expect(sourceProblems(found[4] as Diagram).join()).toMatch(/docs\/x\.md:\d+: .*inside a list/);
  });
});

describe("the digest names exactly what decides the picture", () => {
  it("is stable, ignores line endings and trailing blanks, and changes with the source", () => {
    const a = diagramDigest("flowchart LR\n  A --> B");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(diagramDigest("flowchart LR\r\n  A --> B  \n\n")).toBe(a);
    expect(diagramDigest("flowchart LR\n  A --> C")).not.toBe(a);
  });
  it("names one asset per theme inside docs/assets/mermaid, and nothing else", () => {
    const d = diagramDigest("flowchart LR\n  A --> B");
    expect(assetPath(d, "light")).toBe(`${ASSET_DIR}/${d.slice(0, 16)}-light.svg`);
    expect(assetUrl(d, "dark")).toBe(`/docs-assets/mermaid/${d.slice(0, 16)}-dark.svg`);
    expect(() => assetPath("../../etc/passwd", "light")).toThrow(/not a diagram digest/);
    expect(() => assetPath(`${d.slice(0, 63)}/`, "light")).toThrow();
  });
});

describe("untrusted diagram source", () => {
  const ok = `flowchart LR\n${ACC}  A["Policy<br/>rules"] --> B`;
  it("accepts a supported diagram with an accessible title and description", () => {
    expect(sourceProblems(one(ok))).toEqual([]);
  });
  it.each([
    ["a directive", `%%{init: {"securityLevel": "loose"}}%%\n${ok}`, /directive/],
    ["front-matter configuration", `---\nconfig:\n  theme: dark\n---\n${ok}`, /front-matter|type/],
    ["a click callback", `${ok}\n  click A callback`, /click or call/],
    ["a javascript: link", `${ok}\n  click A "javascript:alert(1)"`, /URL scheme/],
    ["an external URL", `${ok}\n  C["see https://example.com"]`, /URL/],
    ["an HTML element", `${ok}\n  C["<img src=x onerror=alert(1)>"]`, /HTML other than/],
    ["a script element", `${ok}\n  C["<script>alert(1)</script>"]`, /HTML other than/],
    ["its own styles", `${ok}\n  style A fill:#f00`, /palette/],
    ["a class definition", `${ok}\n  classDef hot fill:#f00`, /palette/],
    ["a ::: class", `${ok}\n  C:::hot`, /:::/],
    ["a ';' that ends the statement", `${ok}\n  A --> C: one; two`, /';'/],
    ["an unsupported type", `pie\n${ACC}  "a" : 1`, /not supported/],
    ["no accessible title", "flowchart LR\n  accDescr: d\n  A --> B", /no accTitle/],
    ["no accessible description", "flowchart LR\n  accTitle: t\n  A --> B", /no accDescr/],
    ["too many lines", `${ok}\n${"  A --> B\n".repeat(LIMITS.lines)}`, /lines/],
    ["too many bytes", `${ok}\n  A["${"x".repeat(LIMITS.bytes)}"]`, /bytes/],
  ])("refuses %s, naming the file and line", (_name, body, why) => {
    const problems = sourceProblems(one(body));
    expect(problems.join("\n")).toMatch(why);
    expect(problems[0]).toMatch(/^docs\/x\.md:1: mermaid diagram /);
  });
  it("allows ';' in quotes and in the accessibility lines, which Mermaid reads to the line's end", () => {
    const body = `flowchart LR\n  accTitle: T\n  accDescr: one; two\n  A["a; b"] --> B`;
    expect(sourceProblems(one(body))).toEqual([]);
  });
});

describe("the rendered SVG allowlist", () => {
  const svg = (inner: string, attrs = "") =>
    `<svg xmlns="http://www.w3.org/2000/svg" id="m" width="100" height="50" viewBox="0 0 100 50" role="img" aria-labelledby="t"${attrs}><title id="t">T</title>${inner}</svg>`;
  const good = svg(
    '<style>#m .node rect{fill: rgb(1, 2, 3);}#m [id$="-arrowhead"] path{fill: red;}</style><defs><marker id="a"><path d="M0 0"/></marker></defs><g class="node"><rect x="1" y="1" width="9" height="9" marker-end="url(#a)"/><text x="1" y="1"><tspan>Label &amp; more</tspan></text></g>',
  );
  it("accepts what the renderer writes, and reads its size", () => {
    expect(svgProblems(good)).toEqual([]);
    expect(svgSize(good)).toEqual({ width: 100, height: 50 });
  });
  it.each([
    ["a script", svg("<script>alert(1)</script>"), /<script>/],
    ["foreignObject", svg("<foreignObject><div>x</div></foreignObject>"), /<foreignObject>/],
    ["an event handler", svg('<rect onload="alert(1)"/>'), /attribute onload/],
    ["an external image", svg('<image href="https://example.com/x.png"/>'), /<image>/],
    ["a link", svg('<a href="javascript:alert(1)"><text>x</text></a>'), /<a>|attribute href/],
    ["a use of another file", svg('<use href="other.svg#x"/>'), /<use>/],
    ["an external url() in an attribute", svg('<rect fill="url(https://x/y#z)"/>'), /unsafe value/],
    ["a reference to a missing id", svg('<rect fill="url(#nope)"/>'), /missing id #nope/],
    ["@import in CSS", svg("<style>@import url(https://x/y.css);</style>"), /unsafe CSS/],
    ["a CSS url()", svg("<style>#m{background:url(/etc/passwd)}</style>"), /unsafe CSS/],
    ["a CSS escape", svg("<style>#m{background:\\75 rl(x)}</style>"), /unsafe CSS/],
    ["a comment", svg("<!-- x -->"), /comment/],
    [
      "a doctype or entity",
      `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${good}`,
      /start|comment/,
    ],
    ["a path in an attribute value", svg('<rect style="behavior: url(x.htc)"/>'), /unsafe value/],
    ["unbalanced markup", svg("<g><rect/>"), /unbalanced|unclosed/],
    ["a stray bracket", svg("<text>a > b</text>"), /stray angle bracket/],
    // XML decodes character references before CSS reads the value: checks run on the decoded text.
    [
      "an encoded url() in an attribute",
      svg('<rect style="fill:&#117;rl(https://x/y)"/>'),
      /unsafe value/,
    ],
    [
      "a hex-encoded url() in CSS",
      svg("<style>#m{background:&#x75;rl(https://x/y)}</style>"),
      /unsafe CSS/,
    ],
    ["an encoded @import", svg("<style>@&#105;mport 'https://x/y.css';</style>"), /unsafe CSS/],
    ["an encoded javascript: value", svg('<rect class="j&#97;vascript:x"/>'), /unsafe value/],
    ["an encoded backslash", svg("<style>#m{background:&#92;75 rl(x)}</style>"), /unsafe CSS/],
    ["an undeclared entity", svg("<text>&nbsp;</text>"), /entity &nbsp; is not allowed/],
    [
      "an unterminated reference",
      svg('<rect class="a&#117"/>'),
      /unterminated character reference/,
    ],
    ["an out-of-range reference", svg("<text>&#0;</text>"), /invalid character reference/],
  ])("refuses %s", (_name, bad, why) => {
    expect(svgProblems(bad).join("\n")).toMatch(why);
  });
  it("accepts the five predefined entities and numeric references in text", () => {
    expect(
      svgProblems(
        svg("<text>a &lt; b &gt; c &amp; &quot;d&quot; &apos;e&apos; &#8594; &#x2192;</text>"),
      ),
    ).toEqual([]);
    expect(decodeXml("&#x75;rl &amp; &gt;")).toBe("url & >");
  });
  it("holds an SVG to the diagram's budget", () => {
    const big = svg(`<path d="${"M0 0 ".repeat(LIMITS.svgBytes / 5)}"/>`);
    expect(svgProblems(big).join()).toMatch(/over the 35000-byte budget/);
    expect(svgProblems(big, 1_000_000)).toEqual([]);
  });
});

describe("the page block", () => {
  const d = one(
    `flowchart LR\n  accTitle: A "quoted" title\n  accDescr: Line: two\n  A["has \`\`\` inside"] --> B`,
  );
  const block = diagramBlock(d, { width: 300.4, height: 99.6 });
  it("passes props as YAML strings, keeps the source verbatim in a longer fence", () => {
    expect(block).toMatch(/^::docs-diagram\n---\ntitle: "A \\"quoted\\" title"\n/);
    expect(block).toContain("width: 300\nheight: 100\n---\n````text\nflowchart LR");
    expect(block.endsWith("\n````\n::")).toBe(true);
  });
  it("replaces only the fences, leaving every other byte", () => {
    const md = `before\n\n${fence(`flowchart LR\n${ACC}  A --> B\n`)}\nafter ${"`x`"}\n`;
    const [found] = findDiagrams(md, "docs/x.md") as [Diagram];
    expect(replaceDiagrams(md, [{ d: found, block: "BLOCK" }])).toBe(
      `before\n\nBLOCK\n\nafter \`x\`\n`,
    );
  });
});

describe("the build check (scripts/sync.ts placeDiagrams)", () => {
  const md = `# T\n\n${fence(`flowchart LR\n${ACC}  A --> B\n`)}`;
  const [d] = findDiagrams(md, "docs/x.md") as [Diagram];
  const good = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5" viewBox="0 0 10 5" role="img"><rect width="10" height="5"/></svg>\n`;
  const assets = (map: Record<string, string>) => ({
    read: (rel: string) => map[rel] ?? null,
    list: () => Object.keys(map),
  });
  const both = { [assetPath(d.digest, "light")]: good, [assetPath(d.digest, "dark")]: good };
  const run = (map: Record<string, string>, sources = [{ source: "docs/x.md", md }]) => {
    const a = assets(map);
    return placeDiagrams(sources, a.read, a.list);
  };

  it("places a diagram whose assets are committed and allowlisted", () => {
    const r = run(both);
    expect(r.problems.filter((p) => !p.includes("budget exception"))).toEqual([]);
    expect(r.blocks.get("docs/x.md")?.[0]?.block).toContain(assetUrl(d.digest, "dark"));
  });
  it("fails on a missing asset with the fence's line and the command that renders it", () => {
    const r = run({ [assetPath(d.digest, "light")]: good });
    expect(r.problems).toContain(
      `docs/x.md:3: mermaid diagram has no rendered dark asset ${assetPath(d.digest, "dark")}: run \`bun run diagrams\` in apps/website and commit docs/assets/mermaid/`,
    );
    expect(r.blocks.size).toBe(0);
  });
  it("fails on an asset that fails the allowlist (a sanitizer failure is never shipped)", () => {
    const r = run({
      ...both,
      [assetPath(d.digest, "dark")]: good.replace("<rect", "<script/><rect"),
    });
    expect(r.problems.join()).toMatch(
      /docs\/x\.md:3: .*-dark\.svg element <script> is not allowed/,
    );
  });
  it("fails on an asset no fence names (a stale rendering)", () => {
    const r = run({ ...both, [`${ASSET_DIR}/0000000000000000-light.svg`]: good });
    expect(r.problems.join()).toMatch(/0000000000000000-light\.svg is not named by any diagram/);
  });
  it("fails on a source the site refuses, before looking for assets", () => {
    const bad = `# T\n\n${fence(`flowchart LR\n${ACC}  click A "javascript:alert(1)"\n`)}`;
    const r = run({}, [{ source: "docs/x.md", md: bad }]);
    expect(r.problems.join()).toMatch(/docs\/x\.md:3: mermaid diagram uses click or call/);
    expect(r.problems.join()).not.toMatch(/no rendered/);
  });
  it("fails on a budget exception that matches no diagram", () => {
    const a = assets(both);
    const got = placeDiagrams([{ source: "docs/x.md", md }], a.read, a.list, {
      "docs/gone.md · A removed diagram": { bytes: 40_000 },
    });
    expect(got.problems.join()).toMatch(/budget exception .* matches no diagram/);
  });
});

describe("the repository's diagrams", () => {
  const { files, problems } = generate();
  const committed = readdirSync(path.join(REPO, ASSET_DIR));
  const docs = (readdirSync(path.join(REPO, "docs"), { recursive: true }) as string[])
    .filter((f) => f.endsWith(".md"))
    .map((f) => `docs/${f}`)
    .sort();
  const all = docs.flatMap((f) => findDiagrams(readFileSync(path.join(REPO, f), "utf8"), f));
  const budgets = new Map(
    all.flatMap((d) => THEMES.map((t) => [path.basename(assetPath(d.digest, t)), budgetFor(d)])),
  );

  it("build with no problems, and every fence became a diagram block", () => {
    expect(problems).toEqual([]);
    const content = [...files].filter(([k]) => k.startsWith("content/")).map(([, v]) => v);
    // No fence is left for a reader to see as code; an example nested in a longer fence (the
    // website guide shows one) is text, not a diagram.
    expect(content.flatMap((md) => findDiagrams(md, "generated"))).toEqual([]);
    // One block per fence in docs/, however many there are (counts are not hardcoded).
    expect(content.join("\n").match(/^::docs-diagram$/gm)?.length).toBe(all.length);
  });
  it("are every fence in docs/, each of a supported type, and keep the diagrams rendered first", () => {
    for (const d of all) expect(DIAGRAM_TYPES, `${d.source}:${d.line}`).toContain(d.kind);
    // The seven diagrams of docs-rendering-001 stay; later docs may add more, never silently drop one.
    const kinds = all.map((d) => `${d.source}:${d.kind}`);
    for (const k of [
      "docs/benchmarks/guided-integration-001.md:xychart-beta",
      "docs/concepts/architecture.md:sequenceDiagram",
      "docs/concepts/architecture.md:stateDiagram-v2",
      "docs/concepts/artifact-exchange.md:flowchart",
      "docs/concepts/repository-policy.md:flowchart",
    ])
      expect(kinds).toContain(k);
    expect(kinds.filter((k) => k === "docs/concepts/architecture.md:flowchart")).toHaveLength(2);
  });
  it("are committed as light and dark SVGs that pass the allowlist and their budgets", () => {
    // Exactly the assets the fences name: two themes per distinct diagram, no orphan.
    const expected = new Set(
      all.flatMap((d) => THEMES.map((t) => path.basename(assetPath(d.digest, t)))),
    );
    expect(new Set(committed)).toEqual(expected);
    for (const f of committed) {
      const svg = readFileSync(path.join(REPO, ASSET_DIR, f), "utf8");
      expect(budgets.has(f), f).toBe(true);
      expect(svgProblems(svg.trimEnd(), budgets.get(f)), f).toEqual([]);
      expect(svg, f).toMatch(/<title[^>]*>[^<]{5,}<\/title><desc[^>]*>[^<]{20,}<\/desc>/);
      expect(svg, f).not.toMatch(/animation|@keyframes|foreignObject|data-/);
    }
  });
  it("hold every diagram to the 35 000-byte documentation budget; an exception may only raise it", () => {
    expect(LIMITS.svgBytes).toBe(35_000);
    for (const d of all) expect(budgetFor(d), budgetKey(d)).toBeGreaterThanOrEqual(LIMITS.svgBytes);
    for (const [key, e] of Object.entries(BUDGET_EXCEPTIONS))
      expect(e.bytes, `${key} would lower its diagram's allowance`).toBeGreaterThan(
        LIMITS.svgBytes,
      );
  });
  it("index their accessible text for search, never their source", () => {
    const index = JSON.parse(files.get("public/search-index.json") as string) as {
      id: string;
      text: string;
    }[];
    const page = index.find((p) => p.id === "/docs/concepts/artifact-exchange");
    expect(page?.text).toContain("How artifacts move between people and agents.");
    expect(page?.text).not.toContain("flowchart LR");
    expect(plainText("a\n```mermaid\nflowchart LR\n```\nb")).toBe("a b");
  });
});

describe("the output check (scripts/check-output.ts diagramProblems)", () => {
  const img = (theme: string, alt = "T") =>
    `<img class="docs-diagram__${theme}" src="/docs-assets/mermaid/0123456789abcdef-${theme}.svg" alt="${alt}">`;
  it("flags a fence shown as code, as the site did before this change", () => {
    const before =
      '<pre class="group font-mono language-mermaid shiki"><code>flowchart LR</code></pre>';
    expect(diagramProblems(before).problems).toEqual(["shows raw Mermaid source as code"]);
  });
  it("does not flag text that only mentions the class", () => {
    expect(
      diagramProblems("<code>&lt;pre class=&quot;language-mermaid&quot;&gt;</code>").problems,
    ).toEqual([]);
  });
  it("needs both themes' images, each with an accessible name", () => {
    const fig = (inner: string) => `<figure class="docs-diagram">${inner}</figure>`;
    expect(diagramProblems(fig(img("light") + img("dark")))).toEqual({ count: 1, problems: [] });
    expect(diagramProblems(fig(img("light"))).problems).toEqual([
      "diagram 1 has no dark image from docs-assets/mermaid",
    ]);
    expect(diagramProblems(fig(img("light") + img("dark", ""))).problems).toEqual([
      "diagram 1 has an image without an accessible name",
    ]);
  });
});

describe("a committed asset is checked against a fresh rendering", () => {
  const r = (label: string, x = "10", fill = "#0f172a") =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><rect x="${x}" y="2" width="31.1" height="9" fill="${fill}"/><text transform="translate(38.5, 21.1)">${label}</text></svg>`;
  it("accepts the identical bytes and layout that moved within the tolerance", () => {
    expect(compareRenderings(r("Plan"), r("Plan"))).toEqual({ ok: true, delta: 0 });
    const moved = compareRenderings(r("Plan", "10"), r("Plan", "13.5"));
    expect(moved).toEqual({ ok: true, delta: 3.5 });
  });
  it.each([
    ["a changed label", r("Plan"), r("Pwned")],
    ["a changed colour", r("Plan"), r("Plan", "10", "#0f170a")],
    ["an added element", r("Plan"), r("Plan").replace("</svg>", '<circle r="1"/></svg>')],
  ])("refuses %s", (_n, committed, fresh) => {
    const got = compareRenderings(committed, fresh);
    expect(got.ok).toBe(false);
  });
  it("refuses layout that moved further than the tolerance", () => {
    const got = compareRenderings(r("Plan", "10"), r("Plan", String(10 + GEOMETRY_TOLERANCE + 1)));
    expect(got).toMatchObject({ ok: false, reason: expect.stringMatching(/over the/) });
  });
});

describe("the output budgets (scripts/check-output.ts budgetProblems)", () => {
  const at = { ...BUDGETS };
  it("are the owner's ceilings from the #145 amendment, the search index's from #236 and the WebGPU island's from #227", () => {
    expect(BUDGETS).toEqual({
      largestChunkGzip: 250_000,
      totalJsGzip: 900_000,
      searchIndexGzip: 270_000,
      homeDocumentGzip: 35_000,
      gpuIslandGzip: 76_800,
    });
  });
  it("pass a build exactly at every ceiling", () => {
    expect(budgetProblems(at)).toEqual([]);
  });
  it.each(
    Object.keys(BUDGETS) as (keyof typeof BUDGETS)[],
  )("fail a build one byte over %s, and only that one", (key) => {
    const got = budgetProblems({ ...at, [key]: BUDGETS[key] + 1 });
    expect(got).toHaveLength(1);
    expect(got[0]).toContain(`exceeds ${BUDGETS[key]}`);
  });
});
