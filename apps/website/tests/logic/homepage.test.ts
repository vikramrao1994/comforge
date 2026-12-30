import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONNECTED_CLIENTS, LANES, SHARED } from "../../app/utils/connected";
import {
  CHAPTERS,
  CLIENTS,
  campaignMethod,
  DEEPER,
  FACTORY,
  HEADLINES,
  HERO,
  LAYERS,
  measuredFigures,
  PILLARS,
  STACKS,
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
  ...HERO.control,
  HERO.qualifier,
  ...Object.values(CHAPTERS).flatMap((c) => [
    "kicker" in c ? c.kicker : "",
    c.heading,
    "lead" in c ? c.lead : "",
  ]),
].join(" ");

describe("homepage content (utils/homepage.ts)", () => {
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
  it("leads with the factory, says under it what decides what ships, and what kind of thing Comforge is", () => {
    expect(HERO.headline).toEqual(HEADLINES.factory);
    expect(HEADLINES.factory).toEqual(["Your agents. Your knowledge.", "Your software factory."]);
    expect(HEADLINES.assurance).toEqual(["Build with agents.", "Verify what ships."]);
    // Four pillars, each with a chapter of its own.
    expect(PILLARS.map((x) => [x.name, x.to])).toEqual([
      ["Assurance", "#capabilities"],
      ["Adaptability", "#adaptability"],
      ["Interoperability", "#connected-agents"],
      ["Shared knowledge", "#knowledge"],
    ]);
    // What is optional says so, and nothing that is off is called a pass.
    expect(LAYERS.find((l) => l.id === "behavior")?.adoption).toMatch(/optional, experimental/);
    expect(CHAPTERS.capabilities.lead).toMatch(/never a pass/);
    expect(HEADLINES.context).toEqual(["Your agents change.", "Your engineering context stays."]);
    // The headline before it and the positioning line stay on record.
    expect(HEADLINES.brand).toEqual([
      "Your agents write code.",
      "Comforge makes the work hold together.",
    ]);
    expect(HEADLINES.independence).toEqual(["Your tools. Your agents.", "No lock-in."]);
    expect(TITLE).toBe(HERO.headline.join(" "));
    expect(HERO.kicker).toBe("Open-source governed software factory");
    // A map, not a list of what must be on: what is optional says so, and a person always decides.
    expect(FACTORY.find((f) => f.part === "Coordination")?.need).toBe("optional");
    expect(FACTORY.at(-1)).toMatchObject({ is: "A person reviews and merges", need: "always" });
    // The three ways in, early: Studio is one of them, optional and a preview.
    expect(HERO.surfaces.map((s) => s.label)).toEqual([
      "CLI",
      "MCP server",
      "Studio, optional preview",
    ]);
    // What enforces a rule, and who merges, are on the first screen.
    expect(HERO.control).toEqual([
      "Build with agents. Verify what ships.",
      "You review and merge.",
    ]);
  });
  it("shows only commands and packages that the guide beside them has", () => {
    for (const x of STACKS) {
      const page = readFileSync(path.resolve(__dirname, `../../../..${x.link.to}.md`), "utf8");
      // The command and its subcommand; a ticket's number is the reader's.
      expect(page, x.name).toContain(x.code.split(" ").slice(0, 3).join(" "));
      for (const p of x.uses.match(/@comforge\/\w+/g) ?? [])
        if (p !== "@comforge/mcp") expect(page, `${x.name}: ${p}`).toContain(p);
      // `npx comforge` is the CLI's: a stack that shows it names the package that has it.
      expect(x.uses).toContain("@comforge/cli");
    }
  });
  it("qualifies no lock-in where it is said: independence and portable context, not zero cost", () => {
    expect(HERO.qualifier).toMatch(/one agent or provider/);
    expect(HERO.qualifier).toMatch(/your context lives in your repository/);
    expect(HERO.qualifier).toMatch(/Not zero migration cost, not universal compatibility/);
  });
  it("ties the proof to continuity without a universal claim, and adoption to portability", () => {
    expect(CHAPTERS.proof.efficiencyLead).toMatch(/less repeated context and rework/);
    expect(CHAPTERS.proof.efficiencyLead).toMatch(
      /another found no saving\. Neither says that anything is correct/,
    );
    expect(CHAPTERS.proof.lead).not.toMatch(/token|cost|faster|saving/i);
    expect(CHAPTERS.start.portable).toMatch(/Markdown in your repository/);
    expect(CHAPTERS.start.adopt.to).toBe("/docs/demos/adopt-existing-work");
  });
  it("keeps the copy short and free of claims the evidence cannot carry", () => {
    // The page's own words, apart from the recorded evidence its visuals show (#162: 50–65%
    // fewer words than the 2,040 measured on the base). #203 cut what the page shows by default
    // (the visuals' evidence moved behind disclosures), measured on the rendered page.
    expect(copy.split(/\s+/).filter(Boolean).length).toBeLessThan(330);
    for (const lead of Object.values(CHAPTERS).map((c) => ("lead" in c ? c.lead : "")))
      expect(lead.split(/\s+/).length).toBeLessThanOrEqual(30);
    for (const word of [
      "autonomous",
      "hands-off",
      "automatically secure",
      "formally verified",
      "certified",
      "compliant",
      "AI-native",
      "enterprise",
      "guarantee",
      "sandbox",
      "secure by",
      "100%",
    ])
      expect(copy.toLowerCase()).not.toContain(word.toLowerCase());
    // What Comforge does not do is said where it matters.
    expect(CHAPTERS.workflow.lead).toMatch(/never merges/);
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
    expect(LANES.find((l) => l.id === "write")?.label).toMatch(/if granted/);
    // An untested client is listed as untested, on the read path only.
    expect(CONNECTED_CLIENTS.find((c) => c.id === "cursor")).toMatchObject({
      verified: "untested",
      lanes: ["read"],
    });
  });
  it("shows what agents share through the repository, each linked to its chapter, and what they never share", () => {
    expect(SHARED.reused.map((r) => r.id)).toEqual([
      "decisions",
      "policies",
      "specifications",
      "evidence",
    ]);
    for (const r of SHARED.reused)
      expect(r.to).toMatch(/^#(knowledge|governance|artifacts|workflow)$/);
    expect(SHARED.own.detail).toMatch(
      /Nothing shares a secret or passes an authorization between agents/,
    );
  });
  it("says MCP in the chapter's kicker and keeps its lead within the limit", () => {
    expect(CHAPTERS.connected.kicker).toMatch(/MCP/);
    expect(CHAPTERS.connected.heading).toBe("Different agents. One engineering context.");
    expect(CHAPTERS.connected.lead).toMatch(
      /^Plan in one client, build in another, review from a third:/,
    );
    expect(CHAPTERS.connected.lead).toMatch(/each client gets only what your host grants/);
  });
});
