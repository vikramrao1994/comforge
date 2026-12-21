/**
 * The homepage's own words and its pure derivations from the generated facts (`useSite`,
 * data/benchmarks.json). `pages/index.vue` only places them; the visuals read recorded evidence
 * themselves (docs/contributing/website-frontend.md#homepage).
 *
 * The page tells one story in six chapters (#203): the claim and the work itself, the agents it
 * connects through one repository, real runs to step through, the optional Studio, the rules and
 * what was measured, and the way in. Each chapter is a heading, one sentence and one visual; the
 * depth is behind a disclosure or in the docs it links.
 */

/**
 * One entry per client, linked to its integration page: what Comforge sets up, and how far that
 * was verified, in the words of the table in docs/integrations/README.md#what-was-verified.
 * Writing a client's configuration is not support; "verified" names what was actually run.
 */
export const CLIENTS = [
  { name: "Claude Code", to: "/integrations/claude-code", note: "skills, MCP, hook", verified: "registration" },
  { name: "Codex", to: "/integrations/codex", note: "skills, MCP, hook", verified: "live sessions" },
  { name: "OpenCode", to: "/integrations/opencode", note: "skills, MCP, plugin", verified: "live sessions" },
  { name: "ChatGPT", to: "/integrations", note: "remote HTTP MCP", verified: "deployed host" },
  { name: "Cursor", to: "/integrations/cursor", note: "MCP", verified: "untested" },
  { name: "Any MCP client", to: "/integrations/generic", note: "stdio or HTTP", verified: "SDK client, CI" },
] as const;

/** A generated percentage with a typographic minus. */
const signed = (s: string | undefined) => (s ?? "").replace("-", "−");

export interface Figure {
  label: string;
  value: string;
  note: string;
}

/**
 * The proof chapter: each figure under the wording of its record in the claim register
 * (data/claims.json), so a figure never loses its condition.
 */
export function measuredFigures(values: Record<string, string>, conditions: Record<string, string>): Figure[] {
  return [
    { label: "Tokens", value: signed(values["guided.tokens.C"]), note: conditions["guided.tokens.C"] ?? "" },
    { label: "Elapsed time", value: signed(values["guided.wall.C"]), note: conditions["guided.wall.C"] ?? "" },
    { label: "Cost", value: signed(values["guided.cost.C"]), note: conditions["guided.cost.C"] ?? "" },
    {
      label: "Blind quality (1–5)",
      value: `${values["guided.quality.A"]}→${values["guided.quality.C"]}`,
      note: `${conditions["guided.quality.A"]} → guided`,
    },
  ];
}

/** What the generator records about the benchmark campaign (data/benchmarks.json, `guided`). */
export interface Campaign {
  setup: { client: string; model: string; arms: Record<string, string> };
  tasks: Record<string, unknown>;
  status: string;
  date: string;
  execution: { completed: number };
}

/** The proof's method: comparator, sample and status, every value from the campaign's record. */
export function campaignMethod(c: Campaign): { term: string; detail: string }[] {
  const arm = (k: string) => (c.setup.arms[k] ?? "").replace(/^[a-z]+: /, "");
  return [
    { term: "Compared", detail: `guided against vanilla: ${arm("A")}.` },
    {
      term: "Sample",
      detail: `${c.execution.completed} accepted ${c.setup.client} sessions on ${c.setup.model}, ${Object.keys(c.tasks).length} tasks, ${c.date}.`,
    },
    { term: "Status", detail: `${c.status}. No significance is claimed; cost is a cache-neutral estimate, not a bill.` },
  ];
}

/**
 * The hero's two candidate headlines (#165, revision 2). `brand` is the brand headline
 * (docs/contributing/visual-identity.md#identity), shared with the README and the social card
 * since #162. `independence` is the owner's positioning: vendor independence, interoperability
 * and continuity first. Both were compared blind for comprehension: two of three assessors
 * understood the brand headline sooner (it says what the product is), and all three found the
 * other stronger on independence. So the brand headline leads and the positioning line stands
 * directly under it (docs/reports/homepage-006.md#revision-2-positioning).
 */
export const HEADLINES = {
  brand: ["Your agents write code.", "Comforge makes the work hold together."],
  independence: ["Your tools. Your agents.", "No lock-in."],
} as const;

/**
 * The hero. The category stays the kicker; the sentence is the promise in the order the page
 * then shows it (connect, carry, ship). "No lock-in" is qualified where it is said: it means
 * independence from one agent or provider and context the repository owns, not zero migration
 * cost and not universal compatibility.
 */
export const HERO = {
  kicker: "Open-source engineering harness for coding agents",
  headline: HEADLINES.brand,
  /** The owner's positioning, as the line directly under the headline. */
  promise: HEADLINES.independence.join(" "),
  /** The page's description (meta, social card); the line under the promise on the page. */
  summary: "Connect your existing engineering tools, carry context across agents and ship with confidence.",
  qualifier: "No lock-in to one agent or provider: your context lives in your repository. Not zero migration cost, not universal compatibility.",
  /**
   * The hero's picture is a capture of Comforge Studio (#190, #203): one optional interface, a
   * developer preview, and the caption says both, so nobody reads it as a requirement or as a
   * finished product.
   */
  desktop: {
    label: "Studio preview",
    to: "/desktop",
    caption: "Comforge Studio, optional and local, a developer preview. The CLI and MCP do the same work.",
  },
};

/** The page title: the headline as one line. */
export const TITLE = HERO.headline.join(" ");

/** Each chapter's kicker, heading and lead, in page order. */
export const CHAPTERS = {
  session: {
    kicker: "Watch it work",
    heading: "The work itself, not a promise.",
    lead: "The released Studio window, then the CLI in a session CI re-records on every change.",
    replay: "The recorded terminal session",
  },
  connected: {
    kicker: "Connected agents · MCP",
    heading: "Different agents. One engineering context.",
    lead: "Plan in one client, build in another, review from a third: each client gets only what your host grants.",
    link: { label: "MCP reference", to: "/docs/api/mcp" },
    proof: { label: "What it saved, and where it did not", to: "#proof" },
    quickstart: { label: "MCP quickstart", to: "/docs/getting-started/quickstart-mcp" },
    knowledge: "How a session finds what your team decided",
    paths: "Which client takes which path, and how far it was verified",
  },
  knowledge: {
    heading: "Every session starts with what your team decided.",
    lead: "Agents search committed decisions and reports, then cite the one section that matters, with its path, lines and commit.",
    link: { label: "Find past decisions", to: "/docs/guides/find-decisions" },
  },
  workflow: {
    kicker: "Interactive workflow",
    heading: "Step through real runs.",
    lead: "Six scenarios from recorded runs, a blocked change and an interrupted write among them. Comforge never merges: a person does.",
    link: { label: "Every scenario, shareable", to: "/workflows#playground" },
    ledger: "Interrupted writes settle from the ledger, never twice.",
  },
  studio: {
    kicker: "Comforge Studio · developer preview",
    heading: "An optional window on the same work.",
    lead: "Approve the exact specification, follow each agent, answer its questions. Local, and never required.",
    link: { label: "Download and verify", to: "/desktop#download" },
  },
  governance: {
    kicker: "Governance",
    heading: "Rules your agents can't talk their way past.",
    lead: "Code decides every permission. Instructions guide; they never authorize.",
    link: { label: "The security model", to: "/security" },
  },
  policy: {
    heading: "A policy change is reviewed before it is written.",
    lead: "The published engine judges each edit: stricter, the same, or relaxed.",
    caption: "A policy edit, previewed with the engine's verdict before anything is written.",
    link: { label: "Set up a repository", to: "/docs/getting-started/onboarding" },
    tdd: { label: "Test-first, and where it applies", to: "/docs/concepts/test-driven-development" },
  },
  validation: {
    heading: "Architecture rules, the same in every language.",
    lead: "Write a boundary once, as data. A missing fact is incomplete (exit 4), never a pass.",
    link: { label: "Enforce your architecture", to: "/docs/guides/enforce-architecture" },
  },
  proof: {
    kicker: "Measured",
    heading: "Evidence over promises.",
    lead: "One exploratory campaign measured less repeated context and rework; another found no saving.",
    link: { label: "Method, data and limits", to: "/benchmarks" },
    negative: { label: "The campaign that found no saving", to: "/docs/benchmarks/e2e-001-diagnosis" },
  },
  start: {
    kicker: "Get started",
    heading: "Your repository. Your agents. Your rules.",
    lead: "Start read-only: no GitHub credential, no configuration. Add governed changes when you choose an authorization mode.",
    portable: "Nothing is locked away: decisions are Markdown in your repository; specifications and reviews are GitHub issues and comments.",
    adopt: { label: "Adopt work already under way", to: "/docs/demos/adopt-existing-work" },
  },
};

/** Progressive disclosure: the ways further in, at the end of the page. */
export const DEEPER = [
  { label: "Workflows", to: "/workflows" },
  { label: "Quickstart", to: "/docs/getting-started/quickstart-cli" },
  { label: "MCP server", to: "/docs/getting-started/quickstart-mcp" },
  { label: "Recipes", to: "/docs/recipes" },
  { label: "Architecture", to: "/architecture" },
  { label: "Case study", to: "/workflows#case-study" },
  { label: "Known limitations", to: "/docs/troubleshooting/known-limitations" },
];
