/**
 * The homepage's own words and its pure derivations from the generated facts (`useSite`,
 * data/benchmarks.json). `pages/index.vue` only places them; the visuals read recorded evidence
 * themselves (docs/contributing/website-frontend.md#homepage).
 *
 * The page tells one story (#203, #227 R3): one repository whose context stays while the agents change,
 * what that makes possible, the agents it connects, real runs to step through, the rules, the optional
 * Studio, what was measured, and the way in. Each chapter is a heading, one sentence and one visual; the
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
 * The headlines the page has had. `context` leads since #227 R3, on the owner's request: the reader's
 * agents change, and what their engineering knows does not. It is the brand headline
 * (docs/contributing/visual-identity.md#identity), shared with the README and the social card.
 * `brand` held that place from #162 until then. `independence` is the owner's positioning: vendor
 * independence, interoperability and continuity first. Those two were compared blind for
 * comprehension: two of three assessors understood `brand` sooner (it says what the product is),
 * and all three found the other stronger on independence
 * (docs/reports/homepage-006.md#revision-2-positioning).
 */
export const HEADLINES = {
  context: ["Your agents change.", "Your engineering context stays."],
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
  headline: HEADLINES.context,
  /** The page's description (meta, social card) and the line under the headline. */
  summary: "Connect coding agents, knowledge and governed delivery.",
  /** The rest of the promise, where there is room for it: a small phone shows the scene instead (#227, R5). */
  keep: "Keep your tools, your rules and your work.",
  /** Who decides, in one line: two readers of the page could not say who merges (#227, R3). */
  control: ["Comforge delivers only what your checks passed.", "You review and merge."],
  /** The three ways in, said early: Studio is one of them and never required. */
  clients: "Works with, and how far each was verified:",
  surfaces: [
    { label: "CLI", to: "/docs/getting-started/quickstart-cli" },
    { label: "MCP server", to: "/docs/getting-started/quickstart-mcp" },
    { label: "Studio, optional preview", to: "/desktop" },
  ],
  qualifier: "No lock-in to one agent or provider: your context lives in your repository and its GitHub issues. Not zero migration cost, not universal compatibility.",
};

/**
 * The hero's scene (components/RepositoryContextScene.vue): what the repository keeps, the same in every
 * step, and which of it each recorded step uses.
 */
export const CONTEXT = {
  heading: "One engineering context",
  repository: "Stays in your repository",
  marked: "marked: used in this step",
  uses: {
    plan: ["specifications"],
    build: ["specifications"],
    stop: ["policies", "evidence"],
    return: ["policies"],
    verify: ["evidence"],
    deliver: ["specifications", "evidence"],
  } as Record<string, string[]>,
} as const;

/** The six capability blocks (components/CapabilityScenes.vue): each drawn by the scene of its id. */
export const CAPABILITIES = [
  { id: "context", title: "Shared context", link: { label: "Connected agents", to: "#connected-agents" } },
  { id: "governed", title: "Governed changes", link: { label: "What is blocked", to: "#governance" } },
  { id: "intelligence", title: "Repository intelligence", link: { label: "Architecture rules", to: "#validation" } },
  { id: "delivery", title: "Verified delivery", link: { label: "Step through a delivery", to: "#workflow" } },
  { id: "recovery", title: "Recoverable work", link: { label: "Interrupted delivery", to: "/workflows?scenario=recovery#playground" } },
  { id: "interoperability", title: "Interoperability", link: { label: "Every integration", to: "/integrations" } },
] as const;

/** The page title: the headline as one line. */
export const TITLE = HERO.headline.join(" ");

/** Each chapter's kicker, heading and lead, in page order. */
export const CHAPTERS = {
  capabilities: {
    kicker: "What it does",
    heading: "One repository. Many ways to work.",
    lead: "What agents may read, change and deliver, and what stops them.",
  },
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
    ledger: "An interrupted write is reconciled from its record. Comforge never resends it on its own.",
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
  { label: "Quickstart", to: "/docs/getting-started/quickstart-cli" },
  { label: "MCP server", to: "/docs/getting-started/quickstart-mcp" },
  { label: "Recipes", to: "/docs/recipes" },
  { label: "Case study", to: "/workflows#case-study" },
  { label: "Known limitations", to: "/docs/troubleshooting/known-limitations" },
];
