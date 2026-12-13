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
