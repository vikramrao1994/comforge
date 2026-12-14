import { describe, expect, it } from "vitest";
import {
  CLIENTS,
  DEEPER,
  firstCommand,
  HERO,
  LIFECYCLE,
  LIFECYCLE_LINKS,
  LIFECYCLE_SCOPE,
  MCP,
  measuredFigures,
  VALIDATION_FLOW,
} from "../../app/utils/homepage";
import {
  LANGUAGE_STATE_LABEL,
  languageRows,
  publishedLanguageList,
} from "../../app/utils/validation";

// Fixtures in the shape scripts/sync.ts generates: these tests run before the site is synced.
const values = {
  "guided.tokens.C": "-35.5%",
  "guided.wall.C": "-27.6%",
  "guided.cost.C": "-34.4%",
  "guided.quality.A": "3.83",
  "guided.quality.C": "4.25",
};
const conditions = {
  "guided.tokens.C": "input-equivalent tokens, guided vs vanilla",
  "guided.wall.C": "harness wall clock, guided vs vanilla",
  "guided.cost.C": "hypothetical cache-neutral cost, guided vs vanilla",
  "guided.quality.A": "mean blind quality, vanilla",
};

describe("homepage content (utils/homepage.ts)", () => {
  it("takes the hero's command from the quickstart's first line, without its comment", () => {
    expect(firstCommand("npm i a b   # or: bun add\nnpx comforge x")).toBe("npm i a b");
    expect(firstCommand("")).toBe("");
  });
  it("keeps all four figures, each under its claim-register condition", () => {
    const figures = measuredFigures(values, conditions);
    expect(figures.map((f) => f.label)).toEqual([
      "Tokens",
      "Elapsed time",
      "Cost",
      "Blind quality (1–5)",
    ]);
    for (const f of figures) {
      expect(f.value).not.toBe("");
      expect(f.note).not.toBe("");
      expect(f.value).not.toMatch(/^-/); // a typographic minus, never a hyphen
    }
    expect(figures[3]?.note).toMatch(/→ guided$/);
  });
  it("links every client and every way further in", () => {
    expect(CLIENTS.map((c) => c.name)).toEqual([
      "Claude Code",
      "Codex",
      "OpenCode",
      "ChatGPT",
      "Cursor",
      "Any MCP client",
    ]);
    for (const l of [...CLIENTS, ...DEEPER]) expect(l.to).toMatch(/^\//);
  });
  it("uses the brand headline and says what kind of thing Comforge is", () => {
    // The brand headline is shared with the README and the social card
    // (docs/contributing/visual-identity.md#identity).
    expect(HERO.headline).toBe("Give your coding agents more than a codebase.");
    expect(HERO.kicker).toMatch(/engineering harness/i);
    expect(HERO.summary).toMatch(/coding agents you already use/);
    expect(HERO.summary).toMatch(/optional/); // test-first is never presented as mandatory
    for (const word of ["AI-native", "enterprise", "reliable", "guarantee"])
      expect(HERO.summary.toLowerCase()).not.toContain(word.toLowerCase());
  });
  it("draws the lifecycle in order, with its boundaries beside it", () => {
    expect(LIFECYCLE.steps.map((s) => s.label)).toEqual([
      "Understand",
      "Specify",
      "Implement",
      "Verify",
      "Deliver",
      "Review",
      "Preserve",
    ]);
    const step = (label: string) => LIFECYCLE.steps.find((s) => s.label === label)?.detail ?? "";
    expect(step("Implement")).toMatch(/if you opt in/);
    expect(step("Verify")).toMatch(/exact commit/);
    expect(step("Review")).toMatch(/person .*merges; Comforge never merges/);
    expect(step("Preserve")).toMatch(/reconciled, not resent/);
    expect(LIFECYCLE.note).toMatch(/hooks recognize/);
    expect(LIFECYCLE.note).toMatch(/isolation/);
    expect(LIFECYCLE_SCOPE.isNot).toMatch(/Not a coding agent, a sandbox or a hosted platform/);
    expect(LIFECYCLE_LINKS.map((l) => l.to)).toContain("/docs/guides/run-test-first");
    for (const l of LIFECYCLE_LINKS) expect(l.to).toMatch(/^\/docs\//);
  });
  it("says what the MCP server adds, with what is opt-in, untried and not offered beside it", () => {
    expect(MCP.heading).toBe("Your engineering workflow, wherever your agents work.");
    // What ships leads; the two opt-in extensions share one item that carries their caveat.
    expect(MCP.uses.map((u) => u.title)).toEqual([
      "Connect your agents",
      "Review with evidence",
      "Build it into your own server",
      "Opt in: Review Dashboard and Tasks",
    ]);
    // Each use links the reference section that qualifies it; nothing is a fabricated route.
    expect(MCP.uses.map((u) => u.link.to)).toEqual([
      "/docs/getting-started/quickstart-mcp",
      "/docs/api/mcp#tools",
      "/docs/api/mcp#programmatic-entry-points",
      "/docs/api/mcp#protocol-eras",
    ]);
    const use = (title: string) => MCP.uses.find((u) => u.title === title)?.detail ?? "";
    const optIn = use("Opt in: Review Dashboard and Tasks");
    expect(optIn).toMatch(/Review Dashboard \(--apps\)/);
    expect(optIn).toMatch(/Tasks \(--tasks\)/);
    expect(optIn).toMatch(
      /Each needs a client that supports it, and Tasks a host allowed to run checks/,
    );
    expect(optIn).toMatch(/off by default/);
    expect(optIn).toMatch(/no client we tried does yet/);
    expect(use("Build it into your own server")).toMatch(
      /a write still needs the repository's own authorization/,
    );
    expect(MCP.boundary).toMatch(/It is not a sandbox/);
    expect(MCP.boundary).toMatch(/No tool takes a command from the caller/);
    expect(MCP.links.map((l) => l.to)).toEqual([
      "/docs/troubleshooting/known-limitations",
      "/docs/reports/mcp-modernization-001#m3-interoperability-and-the-cost-of-the-extensions",
    ]);
    // Facts come from the generator: no version, protocol date or figure typed into the copy, and
    // no promise the evidence does not carry.
    const copy = JSON.stringify(MCP);
    expect(copy).not.toMatch(/\d+\.\d+\.\d+|20\d\d-\d\d-\d\d|%/);
    for (const word of [
      "every client",
      "any client",
      "all clients",
      "revolutionary",
      "seamless",
      "AI-native",
    ])
      expect(copy.toLowerCase()).not.toContain(word.toLowerCase());
  });
  it("draws the validation schematic from source through normalized facts to the rules, with security apart", () => {
    expect(VALIDATION_FLOW.steps.map((s) => s.label)).toEqual([
      "Source",
      "Normalized facts",
      "Architecture and hygiene rules",
    ]);
    expect(VALIDATION_FLOW.note).toMatch(/Security does not read the graph/);
  });
});

describe("language states (utils/validation.ts)", () => {
  const langs = [
    { label: "TypeScript / JavaScript", status: "published", analysis: "a" },
    { label: "Rust (bounded)", status: "published", analysis: "b" },
    { label: "Go", status: "published", analysis: "c" },
    { label: "Python", status: "planned", analysis: "d" },
  ];
  it("words each state once, and ends with the supplied-graph path", () => {
    const rows = languageRows(langs);
    expect(rows.map((r) => r.state)).toEqual([
      "published",
      "published",
      "published",
      "planned",
      "your graph",
    ]);
    expect(rows.at(-1)?.note).toMatch(/comforge-dependency-graph\/v1/);
    expect(rows.filter((r) => r.published)).toHaveLength(3);
    expect(languageRows([{ label: "X", status: "experimental", analysis: "" }])[0]?.state).toBe(
      "experimental",
    );
    expect(LANGUAGE_STATE_LABEL.implemented).toBe("implemented, not released");
  });
  it("names only published languages in the fallback, in prose", () => {
    expect(publishedLanguageList(langs)).toBe("TypeScript, Rust (bounded) and Go");
    expect(publishedLanguageList(langs.slice(0, 1))).toBe("TypeScript");
  });
});
