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

/** The hero's one command: the quickstart's first line, verbatim, without its trailing comment. */
export function firstCommand(quickstart: string): string {
  return (quickstart.split("\n")[0] ?? "").replace(/\s+#.*$/, "");
}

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
 * The hero. The headline is the brand headline (docs/contributing/visual-identity.md#identity),
 * shared with the README and the social card since #162; the category stays the kicker. The
 * sentence names what the harness gives an agent, in the order the page then shows it.
 */
export const HERO = {
  kicker: "Open-source engineering harness for coding agents",
  headline: ["Your agents write code.", "Comforge makes the work hold together."] as const,
  summary:
    "Your repository's decisions as context, its rules enforced by code, and pull requests opened only for the exact commit that passed. For the coding agents you already use.",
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
    lead: "Plan in one application. Build in another. Review from anywhere. Every client works on the same repository records, through MCP or the CLI; your host decides what each may do.",
    link: { label: "MCP reference", to: "/docs/api/mcp" },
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
    link: { label: "Method, data and limits", to: "/benchmarks" },
    negative: { label: "The end-to-end campaign that found no saving", to: "/docs/benchmarks/e2e-001-diagnosis" },
  },
  start: {
    kicker: "Get started",
    heading: "Your repository. Your agents. Your rules.",
    lead: "Start read-only: no GitHub credential, no configuration. Add governed changes when you choose an authorization mode.",
  },
};

/** Progressive disclosure: the ways further in, at the end of the page. */
export const DEEPER = [
  { label: "Quickstart", to: "/docs/getting-started/quickstart-cli" },
  { label: "MCP server", to: "/docs/getting-started/quickstart-mcp" },
  { label: "Recipes", to: "/docs/recipes" },
  { label: "Architecture", to: "/architecture" },
  { label: "Case study", to: "/showcase#case-study" },
  { label: "Known limitations", to: "/docs/troubleshooting/known-limitations" },
];

/**
 * Where an agent's access holds (#165): the local CLI on its own checkout, a remote MCP host's
 * read-only principal, or a principal the host authorized to write. Different paths, different
 * permissions; none of them is the others'. Words of docs/reference/mcp.md (profiles, executing
 * tools) and docs/concepts/tool-call-enforcement.md.
 */
export const LANES = [
  { id: "local", label: "Local CLI and hook", detail: "start, verify, deliver, enforce" },
  { id: "read", label: "MCP host, read-only", detail: "knowledge and evidence" },
  { id: "write", label: "MCP host, authorized", detail: "specifications, files, reviews, if granted" },
] as const;
export type LaneId = (typeof LANES)[number]["id"];

const verifiedOf = (name: (typeof CLIENTS)[number]["name"]) => CLIENTS.find((c) => c.name === name)?.verified ?? "untested";

/**
 * The clients the chapter can select, each with the paths it uses and how far that was verified
 * (the verification is CLIENTS', so it has one owner). A path a client can use is not a
 * permission it has: the host's principal decides that.
 */
export const CONNECTED_CLIENTS = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    to: "/docs/recipes/17-remote-http-mcp",
    lanes: ["read", "write"] as LaneId[],
    through: "Remote MCP over HTTP, via a host you run and authenticate; nothing runs locally.",
    verified: `${verifiedOf("ChatGPT")}: files read as embedded resources; images dropped, links not fetched`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    to: "/integrations/claude-code",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and the tool-call hook, in its own checkout.",
    verified: verifiedOf("Claude Code"),
  },
  {
    id: "codex",
    name: "Codex",
    to: "/integrations/codex",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and the tool-call hook, in its own checkout.",
    verified: `${verifiedOf("Codex")}, macOS, an alpha build`,
  },
  {
    id: "opencode",
    name: "OpenCode",
    to: "/integrations/opencode",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and its plugin, in its own checkout.",
    verified: verifiedOf("OpenCode"),
  },
  {
    id: "host",
    name: "Your own host",
    to: "/docs/api/mcp",
    lanes: ["read", "write"] as LaneId[],
    through: "Your server, with the SDK: your authentication maps each caller to a principal with its profiles and repositories.",
    verified: verifiedOf("Any MCP client"),
  },
] as const;

/**
 * The hero's constellation (#165): the repository at the centre, the records an agent works with
 * on the inner orbit, the ways in on the outer one. Each node links to the chapter that shows it;
 * angles in degrees, 0 at three o'clock, clockwise.
 */
export const CONSTELLATION = {
  records: [
    { label: "Decisions", to: "#knowledge", angle: 200 },
    { label: "Rules", to: "#governance", angle: 270 },
    { label: "Evidence", to: "#workflow", angle: 340 },
    { label: "Artifacts", to: "#artifacts", angle: 20 },
    { label: "Pull requests", to: "#workflow", angle: 160 },
  ],
  paths: [
    { label: "MCP · HTTP", to: "#connected-agents", angle: 235 },
    { label: "MCP · stdio", to: "#connected-agents", angle: 305 },
    { label: "CLI", to: "#connected-agents", angle: 90 },
  ],
} as const;
