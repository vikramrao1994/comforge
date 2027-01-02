/**
 * The adoption catalog: what a repository can adopt, for which agents and languages, and the
 * package versions each capability needs. One source for `comforge doctor` (capability ids and
 * prerequisites) and the website's setup prompt generator (which shows a capability only once its
 * required versions are released, so the site never promises what npm does not have).
 *
 * Test-driven development is opt-in: its entries are in no profile (`optIn`), so neither the
 * recommended nor the minimal setup includes them; only an explicit choice does, and even then the
 * policy stays off until the owner merges `workflow.tdd` to the base branch.
 */
export declare const ADOPTION_CATALOG_SCHEMA = "comforge-adoption-catalog/v1";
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
    /** Only an explicit choice includes it: never in a profile, never recommended. */
    readonly optIn?: true;
    /** What must be true before it works, in plain words. */
    readonly prerequisites: readonly string[];
    /** The guide, relative to the repository root. */
    readonly docs: string;
}
export declare const CAPABILITY_IDS: readonly ["validation", "agent-skills", "architecture", "hygiene", "security", "policy-governance", "knowledge", "mcp", "agent-hooks", "governed-delivery", "tdd", "tdd-recovery", "tdd-focused-runs"];
export type CapabilityId = (typeof CAPABILITY_IDS)[number];
export declare const ADOPTION_AGENTS: readonly AdoptionAgent[];
export declare const ADOPTION_LANGUAGES: readonly AdoptionLanguage[];
export declare const ADOPTION_CAPABILITIES: readonly AdoptionCapability[];
/**
 * The three ways in (issue #241). A path is a starting point, not a product and not a permission:
 * `comforge onboarding plan --profile <id>` proposes its files, and each later path keeps what an
 * earlier one set up. Which capabilities a path plans is `PROFILE_CAPABILITIES` (onboardingPlan.ts).
 */
export interface AdoptionPath {
    readonly id: "assurance" | "connected" | "factory";
    readonly label: string;
    readonly summary: string;
    readonly capabilities: readonly CapabilityId[];
}
export declare const ADOPTION_PATHS: readonly AdoptionPath[];
/** Commands a generated prompt names only once their version is on npm. */
export declare const ADOPTION_COMMANDS: readonly {
    readonly id: "audit" | "onboarding" | "orient";
    readonly requires: Readonly<Record<string, string>>;
}[];
export declare const capability: (id: CapabilityId) => AdoptionCapability;
