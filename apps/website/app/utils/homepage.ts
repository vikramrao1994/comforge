/**
 * The homepage's own words and its pure derivations from the generated facts (`useSite`,
 * data/benchmarks.json). `pages/index.vue` only places them; the visuals read recorded evidence
 * themselves (docs/contributing/website-frontend.md#homepage).
 *
 * The page tells one story in eight chapters (#162, #165): the claim, a recorded session, the
 * agents it connects, then what makes it work (context, rules, delivery), the measured proof and
 * the way in. Each chapter is a heading, one or two sentences and one visual; the depth is in the
 * docs it links.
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
  summary: "Connect your existing engineering tools, carry context across agents and ship with confidence.",
  qualifier:
    "No lock-in to one agent or provider: your context lives in your repository. Not a promise of zero migration cost or universal compatibility.",
  /**
   * The hero's picture is a capture of the desktop application (#190). The application is one
   * optional interface, a developer preview, and the caption says both, so that nobody reads the
   * picture as a requirement or as a finished product.
   */
  desktop: {
    label: "Desktop preview",
    to: "/desktop",
    caption: "The desktop application's inbox: what needs you comes first. Optional, local, and a developer preview; the CLI and MCP do the same work.",
  },
};

/** The page title: the headline as one line. */
export const TITLE = HERO.headline.join(" ");

/** Each chapter's kicker, heading and lead, in page order. */
export const CHAPTERS = {
  session: {
    kicker: "A recorded session",
    heading: "Don't take our word for it. Watch the work.",
    lead: "Context found, a bad change blocked, the agent's fix, a verified pull request. Real output of the published CLI, re-recorded by CI on every change.",
  },
  connected: {
    kicker: "Connected agents · MCP",
    heading: "Different agents. One engineering context.",
    lead: "Plan in one application. Build in another. Review from anywhere, without re-entering context: the work lives with your repository; each client gets only what your host grants.",
    link: { label: "MCP reference", to: "/docs/api/mcp" },
    proof: { label: "What it saved, and where it did not", to: "#proof" },
    quickstart: { label: "MCP quickstart", to: "/docs/getting-started/quickstart-mcp" },
  },
  knowledge: {
    kicker: "Repository intelligence",
    heading: "Every session starts with what your team decided.",
    lead: "Agents search your committed decisions and reports, then cite the one section that matters, with the path, the lines and the commit it came from.",
    link: { label: "Find past decisions", to: "/docs/guides/find-decisions" },
  },
  governance: {
    kicker: "Governance",
    heading: "Rules your agents can't talk their way past.",
    lead: "Code decides every permission. Instructions guide; they never authorize. Pick an operation to see what stops it and where that holds.",
    link: { label: "The security model", to: "/security" },
  },
  policy: {
    heading: "A policy change is reviewed before it is written.",
    lead: "The published engine judges each edit: stricter, the same, or relaxed. Test-first evidence is an optional policy, on runners that support it.",
    link: { label: "Set up a repository", to: "/docs/getting-started/onboarding" },
    tdd: { label: "Test-first, and where it applies", to: "/docs/concepts/test-driven-development" },
  },
  validation: {
    heading: "Architecture rules, the same in every language.",
    lead: "Write a boundary once, as data. A missing fact is incomplete (exit 4), never a pass.",
    link: { label: "Enforce your architecture", to: "/docs/guides/enforce-architecture" },
  },
  delivery: {
    kicker: "Delivery",
    heading: "From a specification to a pull request you can trust.",
    lead: "Each stage leaves evidence bound to one commit. Comforge never merges: a person does.",
    link: { label: "The workflow, stage by stage", to: "/showcase" },
  },
  proof: {
    kicker: "Measured",
    heading: "Evidence over promises.",
    lead: "Continuity should mean less repeated context and rework. One exploratory campaign measured it; another found no saving.",
    link: { label: "Method, data and limits", to: "/benchmarks" },
    negative: { label: "The end-to-end campaign that found no saving", to: "/docs/benchmarks/e2e-001-diagnosis" },
  },
  start: {
    kicker: "Get started",
    heading: "Your repository. Your agents. Your rules.",
    lead: "Start read-only: no GitHub credential, no configuration. Add governed changes when you choose an authorization mode.",
    portable:
      "Nothing is locked away: decisions are Markdown in your repository; specifications and reviews are GitHub issues and comments.",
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
  { label: "Case study", to: "/showcase#case-study" },
  { label: "Known limitations", to: "/docs/troubleshooting/known-limitations" },
];
