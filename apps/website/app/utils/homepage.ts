/**
 * The homepage's own words and its pure derivations from the generated facts (`useSite`,
 * data/benchmarks.json). `pages/index.vue` only places them; the visuals read recorded evidence
 * themselves (docs/contributing/website-frontend.md#homepage).
 *
 * The page tells one story (#239): a governed software factory of your own. Its parts, the five questions of its
 * quality control, how to take up a part of it, the agents it connects, real runs to step through, the rules, what was
 * measured, the optional Studio, and the way in. Each chapter is a heading, one sentence and one visual; the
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

/** What the generator reads from the recorded model and the recorded run (lib/assurance.ts). */
export interface Outcomes {
  model: { id: string; bounds: string; engine: string; packages: string; source: string; broken: { property: string; steps: unknown[] }; fixed: { states: number } };
  run: { failed: { commit: string; findings: number }; passed: { commit: string }; checks: number; pullRequest: number; source: string };
}
/** The evidence chapter: each row one question, before a repair and after it, with what it does not say. No number is typed here. */
export function outcomesOf({ model: m, run: r }: Outcomes) {
  return [
    {
      name: "A rule, as a bounded model",
      before: { figure: `${m.broken.steps.length} steps to break it`, says: `With one guard taken out. Counterexample found: ${m.broken.property}.` },
      after: { figure: `${m.fixed.states} states, none breaks it`, says: `With the guard. Proved in all ${m.fixed.states} states of the model.` },
      limit: `A public example, broken on purpose: ${m.id}, ${m.bounds}, ${m.engine}, ${m.packages}. It proves the model within these bounds, not the code.`,
      link: { label: "Walk through it", to: "#model" },
      record: m.source,
    },
    {
      name: "A change, through its checks",
      before: { figure: `${r.failed.commit} refused`, says: `${r.failed.findings} blocking findings: nothing is published.` },
      after: { figure: `${r.passed.commit} passes`, says: `The same ${r.checks} checks pass on the repaired commit, now pull request #${r.pullRequest} for a person to review.` },
      limit: "One recorded run on a synthetic GitHub, with a scripted agent.",
      link: { label: "The transcript", to: r.source },
      record: null,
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
 * The headlines the page has had. `factory` leads since #239 R2, on the owner's request: what a team has when it runs
 * all of it. `assurance` says what makes the difference, and stands under it. `context` led from #227 R3 until then, on the owner's request: the reader's
 * agents change, and what their engineering knows does not. It is the brand headline
 * (docs/contributing/visual-identity.md#identity), shared with the README and the social card.
 * `brand` held that place from #162 until then. `independence` is the owner's positioning: vendor
 * independence, interoperability and continuity first. Those two were compared blind for
 * comprehension: two of three assessors understood `brand` sooner (it says what the product is),
 * and all three found the other stronger on independence
 * (docs/reports/homepage-006.md#revision-2-positioning).
 */
export const HEADLINES = {
  factory: ["Your agents. Your knowledge.", "Your software factory."],
  assurance: ["Build with agents.", "Verify what ships."],
  context: ["Your agents change.", "Your engineering context stays."],
  brand: ["Your agents write code.", "Comforge makes the work hold together."],
  independence: ["Your tools. Your agents.", "No lock-in."],
} as const;

/**
 * The hero. The category stays the kicker; the sentence is what the whole does, from a change to its delivery. "No lock-in" is qualified where it is said: it means
 * independence from one agent or provider and context the repository owns, not zero migration
 * cost and not universal compatibility.
 */
export const HERO = {
  kicker: "Open-source governed software factory",
  headline: HEADLINES.factory,
  /** The page's description (meta, social card) and the line under the headline. */
  summary: "Build, validate, verify and deliver software through a governed engineering lifecycle, independent of any single agent, model or harness.",
  /** What makes the difference, and who decides: two readers of the page could not say who merges (#227, R3). */
  control: [HEADLINES.assurance.join(" "), "You review and merge."],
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
  heading: "One change through the factory",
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

/**
 * The four pillars, equally visible beside the claim (issue #239, R1): assurance is what it is for, the other three
 * are what lets a team take it up and carry on. Each leads to the chapter that shows it.
 */
export const PILLARS = [
  { name: "Assurance", says: "Verify independently, with a record of each result.", to: "#capabilities" },
  { name: "Adaptability", says: "Choose your rules, checks and engines.", to: "#adaptability" },
  { name: "Interoperability", says: "Connect the agents, clients and CI you have.", to: "#connected-agents" },
  { name: "Shared knowledge", says: "Decisions and evidence outlive any session.", to: "#knowledge" },
] as const;

/**
 * The factory's parts (issue #239, R2): what each is in Comforge, whether all of it needs it, and where it is shown. A map
 * of what there is, not of what a repository must turn on.
 */
export const FACTORY = [
  { part: "Instructions", is: "Decisions and policies in your repository, specifications as its issues", need: "yours", to: "#knowledge" },
  { part: "Workers", is: "The agents you already use, one or several", need: "interchangeable", to: "#connected-agents" },
  { part: "Coordination", is: "A dispatcher on your machine, Studio to watch it", need: "optional", to: "/docs/guides/local-dispatch" },
  { part: "Quality control", is: "Architecture, security, tests, bounded models", need: "you choose which", to: "#capabilities" },
  { part: "Traceability", is: "Digests, exact commits and a record of each result", need: "with governed delivery", to: "#workflow" },
  { part: "Final decision", is: "A person reviews and merges", need: "always", to: "#governance" },
] as const;

/**
 * The five layers (components/AssuranceLayers.vue). `adoption`: whether a team that uses Comforge has it at once,
 * configures it, or leaves it out: a layer that is not set up has no result, and never a pass.
 */
export const LAYERS = [
  { id: "architecture", title: "Architecture", adoption: "with your policy", asks: "Do the imports keep the boundaries you drew? TypeScript, JavaScript, Go and Rust.", link: { label: "Architecture rules", to: "#validation" } },
  { id: "security", title: "Security and permissions", adoption: "with your policy", asks: "Does the change weaken a guard, and may this client do that at all?", link: { label: "What is blocked", to: "#governance" } },
  { id: "implementation", title: "Implementation", adoption: "your own commands", asks: "Do your tests and checks pass on this exact commit?", link: { label: "Test-first evidence", to: "/docs/concepts/test-driven-development" } },
  { id: "delivery", title: "Delivery", adoption: "when you authorize it", asks: "Is what is published the commit that passed, with its record, for a person to review?", link: { label: "Step through a delivery", to: "#workflow" } },
  { id: "behavior", title: "Behavior", adoption: "optional, experimental", asks: "Is there an order of events that breaks the rule? A bounded model, asked by an engine you build.", link: { label: "Check your own rules", to: "/docs/guides/verify-your-own-models" } },
] as const;

/** Three ways to take it up (components/pages: the adaptability chapter), each whole by itself. */
export const STACKS = [
  { name: "Only the checks", with: ["Architecture", "Hygiene", "Security"], uses: "@comforge/validation as a library, or with @comforge/cli: a command for each", code: "npx comforge architecture validate", link: { label: "Enforce your architecture", to: "/docs/guides/enforce-architecture" } },
  { name: "Add a model", with: ["The checks", "Your bounded models"], uses: "@comforge/cli, @comforge/verification and an engine you build", code: "npx comforge verification check --scope consumer", link: { label: "Check your own rules", to: "/docs/guides/verify-your-own-models" } },
  { name: "Governed delivery", with: ["The checks", "Specification, evidence, pull request"], uses: "@comforge/cli, or @comforge/mcp from your client; Studio is optional", code: "npx comforge start ACME-101 --issue 12", link: { label: "Quickstart", to: "/docs/getting-started/quickstart-cli" } },
] as const;

/** The page title: the headline as one line. */
export const TITLE = HERO.headline.join(" ");

/** Each chapter's kicker, heading and lead, in page order. */
export const CHAPTERS = {
  factory: {
    kicker: "The factory",
    heading: "What a factory is made of.",
  },
  capabilities: {
    kicker: "Quality control",
    heading: "Five questions, five kinds of evidence.",
    lead: "Each picture is its own example. An unfinished layer is never a pass.",
  },
  adaptability: {
    kicker: "Adaptability",
    heading: "Compose your own factory.",
    lead: "Take one library into the CI you have, or run the whole lifecycle.",
  },
  session: {
    kicker: "Watch it work",
    heading: "The work itself, not a promise.",
    lead: "The released Studio window, then the CLI.",
    replay: "The recorded terminal session",
  },
  connected: {
    kicker: "Interoperability · MCP",
    heading: "Different agents. One engineering context.",
    lead: "Plan in one client, build in another, review from a third: each client gets only what your host grants.",
    link: { label: "MCP reference", to: "/docs/api/mcp" },
    proof: { label: "What it saved, and where it did not", to: "#proof" },
    quickstart: { label: "MCP quickstart", to: "/docs/getting-started/quickstart-mcp" },
    paths: "Which client takes which path, and how far it was verified",
  },
  knowledge: {
    kicker: "Shared knowledge",
    heading: "Change the harness. Keep the knowledge.",
    lead: "Decisions, specifications, policies and evidence stay in your repository and its records. Compatible tools need no earlier conversation.",
    found: "Found and cited, not remembered.",
    search: "Search is lexical and works offline. A host can add semantic ranking.",
    link: { label: "Find past decisions", to: "/docs/guides/find-decisions" },
    hybrid: { label: "Hybrid retrieval", to: "/docs/guides/hybrid-retrieval" },
    recipe: { label: "The recipe", to: "/docs/recipes/12-knowledge-retrieval" },
    demo: { label: "A recorded fallback", to: "/docs/demos/hybrid-sdk" },
  },
  workflow: {
    kicker: "Interactive workflow",
    heading: "Step through real runs.",
    lead: "Seven scenarios, a repair and an interrupted write among them. Comforge never merges: a person does.",
    link: { label: "Every scenario, shareable", to: "/workflows#playground" },
    ledger: "An interrupted write is reconciled from its record. Comforge never resends it on its own.",
  },
  studio: {
    kicker: "Comforge Studio · developer preview",
    heading: "An optional window on the same work.",
    lead: "Approve the exact specification, follow each agent, answer its questions. Never required.",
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
  },
  validation: {
    heading: "Architecture rules, the same in every language.",
    lead: "Write a boundary once, as data. A missing fact is incomplete (exit 4), never a pass.",
    link: { label: "Enforce your architecture", to: "/docs/guides/enforce-architecture" },
  },
  proof: {
    kicker: "Evidence",
    heading: "Evidence over promises.",
    lead: "Independent checks expose failures, verify repairs, and bind their results to the work.",
    efficiency: "Engineering efficiency: one exploratory campaign",
    efficiencyLead: "It measured less repeated context and rework; another found no saving. Neither says that anything is correct.",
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
