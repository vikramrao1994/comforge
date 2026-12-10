/**
 * The adoption catalog: what a repository can adopt, for which agents and languages, and the
 * package versions each capability needs. One source for `comforge doctor` (capability ids and
 * prerequisites) and the website's setup prompt generator (which shows a capability only once its
 * required versions are released, so the site never promises what npm does not have).
 *
 * Test-driven development is deliberately absent: it is never recommended or set up by onboarding.
 */

export const ADOPTION_CATALOG_SCHEMA = "comforge-adoption-catalog/v1";

export type AgentId = "claude-code" | "codex" | "opencode" | "other";
export type LanguageId = "go" | "typescript" | "javascript" | "rust" | "python";
export type ProfileId = "recommended" | "minimal" | "custom";

export interface AdoptionAgent {
  readonly id: AgentId;
  readonly label: string;
  /** `comforge agent install --client <id>` exists for it (skills, MCP entry, hooks). */
  readonly integration: boolean;
  readonly note: string;
}

export interface AdoptionLanguage {
  readonly id: LanguageId;
  readonly label: string;
  /** `comforge init` proposes validation commands from the repository's own files. */
  readonly validation: string;
  /** An architecture analyzer reads it. */
  readonly architecture: boolean;
}

export interface AdoptionCapability {
  readonly id: CapabilityId;
  readonly label: string;
  readonly summary: string;
  /** The public capability in docs/capabilities.json it belongs to. */
  readonly catalog: string;
  /** Minimum versions of the packages it needs. */
  readonly requires: Readonly<Record<string, string>>;
  /** Agents it works with; `any` works with every agent that runs shell commands. */
  readonly agents: readonly AgentId[] | "any";
  /** Languages it applies to; `any` is language-independent. */
  readonly languages: readonly LanguageId[] | "any";
  /** Setup profiles that include it by default. */
  readonly profiles: readonly Exclude<ProfileId, "custom">[];
  /** What must be true before it works, in plain words. */
  readonly prerequisites: readonly string[];
  /** The guide, relative to the repository root. */
  readonly docs: string;
}

export const CAPABILITY_IDS = [
  "validation",
  "agent-skills",
  "architecture",
  "hygiene",
  "security",
  "policy-governance",
  "knowledge",
  "mcp",
  "agent-hooks",
  "governed-delivery",
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export const ADOPTION_AGENTS: readonly AdoptionAgent[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    integration: true,
    note: "skills, an MCP entry and an optional tool-call hook",
  },
  {
    id: "codex",
    label: "Codex",
    integration: true,
    note: "skills, an MCP entry and an optional tool-call hook",
  },
  {
    id: "opencode",
    label: "OpenCode",
    integration: true,
    note: "skills, an MCP entry and an optional plugin hook",
  },
  {
    id: "other",
    label: "Another coding agent",
    integration: false,
    note: "uses the comforge CLI directly; no skills, MCP entry or hook is installed for it",
  },
];

export const ADOPTION_LANGUAGES: readonly AdoptionLanguage[] = [
  {
    id: "go",
    label: "Go",
    validation: "a gofmt check, go vet and go test",
    architecture: true,
  },
  {
    id: "typescript",
    label: "TypeScript",
    validation: "the lint, typecheck and test scripts in package.json",
    architecture: true,
  },
  {
    id: "javascript",
    label: "JavaScript",
    validation: "the lint and test scripts in package.json",
    architecture: false,
  },
  { id: "rust", label: "Rust", validation: "cargo test", architecture: true },
  { id: "python", label: "Python", validation: "pytest", architecture: false },
];

const CLI = "@comforge/cli";
const VALIDATION = "@comforge/validation";

export const ADOPTION_CAPABILITIES: readonly AdoptionCapability[] = [
  {
    id: "validation",
    label: "Validation commands",
    summary:
      "The repository's own checks, proposed from its files and run on the exact committed head.",
    catalog: "setup",
    requires: { [CLI]: "0.20.0" },
    agents: "any",
    languages: "any",
    profiles: ["minimal", "recommended"],
    prerequisites: ["the toolchain the commands run is installed"],
    docs: "docs/getting-started/onboarding.md",
  },
  {
    id: "agent-skills",
    label: "Agent skills",
    summary: "Task-shaped instructions that tell the agent when and how to use Comforge.",
    catalog: "setup",
    requires: { [CLI]: "0.18.0" },
    agents: ["claude-code", "codex", "opencode"],
    languages: "any",
    profiles: ["minimal", "recommended"],
    prerequisites: [],
    docs: "docs/getting-started/quickstart-cli.md",
  },
  {
    id: "architecture",
    label: "Architecture rules",
    summary:
      "Domain boundaries and cycles over a static dependency graph, from a starting policy that records today's imports.",
    catalog: "repository-policy",
    requires: { [CLI]: "0.20.0", [VALIDATION]: "0.7.0" },
    agents: "any",
    languages: ["go", "typescript", "rust"],
    profiles: ["recommended"],
    prerequisites: ["@comforge/validation installed next to the CLI"],
    docs: "docs/guides/enforce-architecture.md",
  },
  {
    id: "hygiene",
    label: "Repository hygiene",
    summary: "Protected files that must not disappear and a size limit, as an editable policy.",
    catalog: "repository-policy",
    requires: { [CLI]: "0.20.0", [VALIDATION]: "0.7.0" },
    agents: "any",
    languages: "any",
    profiles: ["recommended"],
    prerequisites: ["@comforge/validation installed next to the CLI"],
    docs: "docs/guides/enforce-architecture.md",
  },
  {
    id: "security",
    label: "Agent security policy",
    summary:
      "Refuses changes that weaken agent permissions, CI checks, validation commands or secrets handling, judged by the trusted base's policy.",
    catalog: "security",
    requires: { [CLI]: "0.20.0", [VALIDATION]: "0.7.0" },
    agents: "any",
    languages: "any",
    profiles: ["recommended"],
    prerequisites: [
      "@comforge/validation installed next to the CLI",
      "the policy merged to the base branch before it judges changes",
    ],
    docs: "docs/guides/secure-agent-changes.md",
  },
  {
    id: "policy-governance",
    label: "Policy change governance",
    summary:
      "Classifies every policy change against the trusted base as tightened, relaxed, mixed or unknown; relaxations need the owner's approval.",
    catalog: "security",
    requires: { [CLI]: "0.20.0", [VALIDATION]: "0.7.0" },
    agents: "any",
    languages: "any",
    profiles: ["recommended"],
    prerequisites: ["the security policy on the base branch includes a policy-change rule"],
    docs: "docs/guides/govern-policy-changes.md",
  },
  {
    id: "knowledge",
    label: "Decision search",
    summary:
      "Searches the repository's committed decisions and reports before the agent starts work.",
    catalog: "knowledge",
    requires: { [CLI]: "0.8.0", "@comforge/knowledge": "0.1.0" },
    agents: "any",
    languages: "any",
    profiles: ["recommended"],
    prerequisites: [
      "@comforge/knowledge installed next to the CLI",
      "committed Markdown decisions or docs",
    ],
    docs: "docs/guides/find-decisions.md",
  },
  {
    id: "mcp",
    label: "MCP server",
    summary: "Read-only Comforge tools in the agent, reading the trusted configuration.",
    catalog: "governed-writes",
    requires: { [CLI]: "0.18.0", "@comforge/mcp": "0.12.0" },
    agents: ["claude-code", "codex", "opencode"],
    languages: "any",
    profiles: [],
    prerequisites: [
      "a package.json that pins @comforge/mcp (agent install --mcp)",
      "comforge.config.json merged to the base branch",
    ],
    docs: "docs/getting-started/quickstart-mcp.md",
  },
  {
    id: "agent-hooks",
    label: "Tool-call hook",
    summary:
      "Denies direct git push, GitHub writes and package publication before the agent runs them.",
    catalog: "security",
    requires: { [CLI]: "0.18.0" },
    agents: ["claude-code", "codex", "opencode"],
    languages: "any",
    profiles: [],
    prerequisites: [
      "a package.json with @comforge/cli installed (the hook runs node_modules/.bin/comforge-hook)",
    ],
    docs: "docs/concepts/tool-call-enforcement.md",
  },
  {
    id: "governed-delivery",
    label: "Governed delivery",
    summary:
      "Specification issues, isolated checkouts, exact-head validation and pull requests written only with the owner's authorization.",
    catalog: "governed-writes",
    requires: { [CLI]: "0.18.0" },
    agents: "any",
    languages: "any",
    profiles: [],
    prerequisites: [
      "a GitHub repository",
      "comforge.config.json merged to the base branch",
      "the owner sets security.authorization",
      "a fine-grained token for that repository where GitHub commands run",
    ],
    docs: "docs/guides/govern-writes.md",
  },
];

export const capability = (id: CapabilityId): AdoptionCapability =>
  ADOPTION_CAPABILITIES.find((c) => c.id === id) as AdoptionCapability;
