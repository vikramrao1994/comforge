import { describe, expect, it } from "vitest";
import { CONNECTED_CLIENTS, CONSTELLATION, LANES } from "../../app/utils/connected";
import {
  CHAPTERS,
  CLIENTS,
  campaignMethod,
  DEEPER,
  firstCommand,
  HERO,
  measuredFigures,
  TITLE,
} from "../../app/utils/homepage";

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
const campaign = {
  setup: {
    client: "Claude Code 2.1.276",
    model: "claude-sonnet-5-5",
    arms: {
      A: "vanilla: the repository and the client's own tools, no Comforge",
      C: "guided: B plus skills",
    },
  },
  tasks: { G1: {}, G2: {}, G3: {} },
  status: "exploratory: one repetition per task and configuration",
  date: "2026-11-30",
  execution: { completed: 18 },
};

/** Every word of the page's own copy (the visuals' words are recorded evidence, not copy). */
const copy = [
  HERO.kicker,
  ...HERO.headline,
  HERO.summary,
  ...Object.values(CHAPTERS).flatMap((c) => [
    "kicker" in c ? c.kicker : "",
    c.heading,
    "lead" in c ? c.lead : "",
  ]),
].join(" ");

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
  it("states the proof's comparator, sample and status from the campaign's record", () => {
    const [compared, sample, status] = campaignMethod(campaign);
    expect(compared?.detail).toBe(
      "guided against vanilla: the repository and the client's own tools, no Comforge.",
    );
    expect(sample?.detail).toBe(
      "18 accepted Claude Code 2.1.276 sessions on claude-sonnet-5-5, 3 tasks, 2026-11-30.",
    );
    expect(status?.detail).toMatch(/^exploratory: one repetition/);
    expect(status?.detail).toMatch(/No significance is claimed/);
  });
  it("links every client, every chapter's guide and every way further in", () => {
    expect(CLIENTS.map((c) => c.name)).toEqual([
      "Claude Code",
      "Codex",
      "OpenCode",
      "ChatGPT",
      "Cursor",
      "Any MCP client",
    ]);
    const chapterLinks = Object.values(CHAPTERS).flatMap((c) =>
      "link" in c ? [c.link, ...("negative" in c ? [c.negative] : [])] : [],
    );
    for (const l of [...CLIENTS, ...DEEPER, ...chapterLinks]) expect(l.to).toMatch(/^\//);
    // The negative result is linked beside the positive one, never left out.
    expect(CHAPTERS.proof.negative.to).toBe("/docs/benchmarks/e2e-001-diagnosis");
  });
  it("leads with the issue's headline and says what kind of thing Comforge is", () => {
    expect(HERO.headline).toEqual([
      "Your agents write code.",
      "Comforge makes the work hold together.",
    ]);
    expect(TITLE).toBe("Your agents write code. Comforge makes the work hold together.");
    expect(HERO.kicker).toMatch(/engineering harness/i);
    expect(HERO.summary).toMatch(/coding agents you already use/);
  });
  it("keeps the copy short and free of claims the evidence cannot carry", () => {
    // The page's own words, apart from the recorded evidence its visuals show (#162: 50–65%
    // fewer words than the 2,040 measured on the base).
    expect(copy.split(/\s+/).filter(Boolean).length).toBeLessThan(330);
    for (const lead of Object.values(CHAPTERS).map((c) => ("lead" in c ? c.lead : "")))
      expect(lead.split(/\s+/).length).toBeLessThanOrEqual(30);
    for (const word of ["AI-native", "enterprise", "guarantee", "sandbox", "secure by", "100%"])
      expect(copy.toLowerCase()).not.toContain(word.toLowerCase());
    // What Comforge does not do is said where it matters.
    expect(CHAPTERS.delivery.lead).toMatch(/never merges/);
    expect(CHAPTERS.governance.lead).toMatch(/never authorize/);
  });
});

describe("connected agents (#165)", () => {
  it("labels each client with CLIENTS' verification, never a stronger one", () => {
    for (const c of CONNECTED_CLIENTS) {
      const own = CLIENTS.find((x) => c.verified.startsWith(x.verified));
      expect(own, c.name).toBeTruthy();
    }
    expect(CONNECTED_CLIENTS.find((c) => c.id === "chatgpt")?.verified).toMatch(
      /images dropped, links not fetched/,
    );
  });
  it("keeps the three paths apart: a remote chat client never takes the local CLI", () => {
    expect(LANES.map((l) => l.id)).toEqual(["local", "read", "write"]);
    const chatgpt = CONNECTED_CLIENTS.find((c) => c.id === "chatgpt");
    expect(chatgpt?.lanes).not.toContain("local");
    for (const c of CONNECTED_CLIENTS.filter((x) =>
      ["claude-code", "codex", "opencode"].includes(x.id),
    ))
      expect(c.lanes).toContain("local");
    expect(LANES.find((l) => l.id === "write")?.detail).toMatch(/if granted/);
  });
  it("maps every constellation node to a chapter anchor", () => {
    for (const n of [...CONSTELLATION.records, ...CONSTELLATION.paths])
      expect(n.to).toMatch(/^#[a-z-]+$/);
    for (const n of CONSTELLATION.paths) expect(n.to).toBe("#connected-agents");
  });
  it("says MCP in the chapter's kicker and keeps its lead within the limit", () => {
    expect(CHAPTERS.connected.kicker).toMatch(/MCP/);
    expect(CHAPTERS.connected.heading).toBe("Different agents. One engineering context.");
    expect(CHAPTERS.connected.lead).toMatch(
      /^Plan in one application\. Build in another\. Review from anywhere\./,
    );
  });
});
