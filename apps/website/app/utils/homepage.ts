/**
 * The homepage's content that is not a generated fact: the clients, the schematic and the links
 * further in, plus the pure derivations from the generated facts (`useSite`). `pages/index.vue`
 * only places them (docs/contributing/website-frontend.md#homepage).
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
 * The evidence band: each figure under the wording of its record in the claim register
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

/**
 * The hero's copy. The headline is the brand headline (docs/contributing/visual-identity.md#identity),
 * shared with the README and the social card; the kicker is its category, shortened.
 */
export const HERO = {
  kicker: "Open-source engineering harness",
  headline: "Give your coding agents more than a codebase.",
  summary:
    "An engineering harness for the coding agents you already use: your repository's decisions, its architecture and security rules, optional verified tests, and pull requests opened only for the exact commit that passed.",
};

/**
 * The connected lifecycle, early on the page (#147): how the capabilities work together, as a
 * schematic of the governed path, not one recorded run. Each step names the capability that
 * carries it; the boundaries it must not be read past are in `note` and `LIFECYCLE_SCOPE`.
 */
export const LIFECYCLE = {
  caption: "One governed change, end to end",
  steps: [
    { label: "Understand", detail: "the agent searches committed decisions and cites the section" },
    { label: "Specify", detail: "a published issue; start checks its digest" },
    { label: "Implement", detail: "in its own checkout, within your rules; test-first if you opt in" },
    { label: "Verify", detail: "the exact commit, against the policy on your base branch" },
    { label: "Deliver", detail: "a governed pull request; a commit that moved is refused" },
    { label: "Review", detail: "a person reviews and merges; Comforge never merges" },
    { label: "Preserve", detail: "evidence bound to the commit; a lost write reconciled, not resent" },
  ],
  note: "Comforge acts on the calls it makes and the ones its hooks recognize in supported clients. Execution isolation, branch protection and anything run outside Comforge stay with your host and your repository settings.",
};

/** Where the lifecycle meets the agent and the repository, beside the schematic. */
export const LIFECYCLE_SCOPE = {
  is: "Your agent calls Comforge through its CLI, its MCP server or its SDK. Comforge reads the repository and the policy committed to your base branch, and records each GitHub write before it sends it.",
  isNot: "Not a coding agent, a sandbox or a hosted platform: it runs in your repository, beside the agents you already use.",
};

/** The lifecycle's guides: the optional test-first mode, the trust model and the limits. */
export const LIFECYCLE_LINKS = [
  { label: "Run an initiative test-first", to: "/docs/guides/run-test-first" },
  { label: "Authorization and trust", to: "/docs/security/authorization-and-trust" },
  { label: "Known limitations", to: "/docs/troubleshooting/known-limitations" },
];

/** How dependency facts reach the rules (a schematic); security reads other facts. */
export const VALIDATION_FLOW = {
  caption: "From source to rules",
  steps: [
    { label: "Source", detail: "one analyzer per language, or your own graph" },
    { label: "Normalized facts", detail: "one comforge-dependency-graph/v1" },
    { label: "Architecture and hygiene rules", detail: "boundaries, directions, cycles and ownership, for every language" },
  ],
  note: "Security does not read the graph: it judges the repository and the change on their own facts.",
};

/** What each check reads, beside the language list. */
export const VALIDATION_READS = [
  {
    term: "Hygiene file rules",
    detail: "Protected paths, references that must resolve, archived evidence, large or duplicate files: read from the tree and Git, not the graph.",
  },
  {
    term: "Security policy",
    detail: "Agent permissions, MCP servers, workflow permissions, secrets: judged by the policy on the trusted base, independent of the graph.",
  },
  {
    term: "Where it is enforced",
    detail: "Where you run it: a pre-commit hook, a required CI check, or the lifecycle's verify gate. An advisory CI check reports; it does not block.",
  },
];

export const VALIDATION_LINKS = [
  { label: "Block imports that break your architecture", to: "/docs/guides/enforce-architecture" },
  { label: "Repository policy", to: "/docs/concepts/repository-policy" },
  { label: "Security checks", to: "/security" },
];

/** Progressive disclosure: three ways further in that the page has not already linked. */
export const DEEPER = [
  { label: "Security model", to: "/security", note: "Code decides; instructions only guide. The controls that block, apart from the guidance that does not." },
  { label: "Architecture", to: "/architecture", note: "Three interfaces over one set of services; package boundaries enforced by tests." },
  { label: "Case study", to: "/showcase#case-study", note: "This repository is governed by its own published release, with each check listed as blocking or advisory." },
];
