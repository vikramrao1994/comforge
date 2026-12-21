import type { AgentAdapter } from "./agents/adapter.ts";
import type { DispatchConfig } from "./config.ts";
import { commandAllowed, effectivePolicy } from "./policy.ts";
import type { DeclaredCheck } from "./readiness.ts";

/**
 * 0.8.0 (issue #206 R3): what a job of this dispatcher may do in one repository, as outcomes a
 * person chooses (edit code, run the checks, use values, research…) rather than permission syntax,
 * with each allowed agent's actual support. One contract for Studio, the CLI and remote adapters:
 * a client shows it and never decides it. Read-only, from the configuration and the declared
 * checks; names only, never a value.
 *
 * - `requested`: what the repository's configuration asks for.
 * - per agent `support`: what that client actually enforces for it (`enforced`), runs only by its
 *   own settings (`client-settings`), runs unenforced because the owner acknowledged it
 *   (`acknowledged-unenforced`), or cannot honour (`unsupported`: a launch under it is refused).
 * - `locked`: not a choice here (the job's own work, the repository's committed governance, a
 *   person's merge). Shown as required, never as a switch.
 */
export const CAPABILITY_IDS = [
  "edit-code",
  "run-checks",
  "environment-values",
  "mcp-tools",
  "research",
  "test-first",
  "governance",
  "correct-ci",
  "review-revisions",
  "merge",
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export type CapabilitySupport =
  | "enforced"
  | "client-settings"
  | "acknowledged-unenforced"
  | "unsupported"
  | "not-applicable";

export interface Capability {
  id: CapabilityId;
  /** The configured choice: `on`/`off`, or the mode (`observe`, `correct`, `authorized`…). */
  requested: string;
  locked: boolean;
  agents: { agent: string; support: CapabilitySupport }[];
  /** Names and counts only. */
  detail: Record<string, string | number | boolean | string[] | null>;
}

const SUPPORT: Record<string, CapabilitySupport> = {
  enforced: "enforced",
  inherited: "client-settings",
  "acknowledged-unenforced": "acknowledged-unenforced",
  unenforceable: "unsupported",
};

export function capabilitiesOf(
  config: DispatchConfig,
  key: string,
  adapters: { get(id: string): AgentAdapter | null | undefined },
  checks: readonly DeclaredCheck[] | null,
): Capability[] {
  const entry = config.repositories[key];
  if (!entry) return [];
  const policies = [...config.agents.allowed].sort().flatMap((id) => {
    const adapter = adapters.get(id);
    return adapter ? [effectivePolicy(config, key, adapter)] : [];
  });
  const each = (support: (p: (typeof policies)[number]) => CapabilitySupport) =>
    policies.map((p) => ({ agent: p.agent, support: support(p) }));
  const enforced = entry.agentPolicy?.mode === "enforce";
  const allowed = entry.agentPolicy?.commands ?? [];
  const runnable = (checks ?? []).filter((c) => commandAllowed([...c.run], allowed));
  const research = entry.agentPolicy?.research;
  const pass = entry.agentPolicy?.secrets?.pass ?? [];
  const phases = (phase: "agent" | "verify") =>
    pass.filter((s) => (s.phases ?? ["agent"]).includes(phase)).map((s) => s.name);
  const followUp = entry.followUp;
  return [
    {
      id: "edit-code",
      requested: "on",
      locked: true,
      agents: each(() => "enforced"),
      detail: { where: "the job's own governed checkout" },
    },
    {
      id: "run-checks",
      requested: !enforced
        ? "client-settings"
        : checks === null
          ? "unknown"
          : runnable.length === checks.length
            ? "on"
            : runnable.length === 0
              ? "off"
              : "partial",
      locked: false,
      agents: each((p) => SUPPORT[p.commands.enforcement] ?? "unsupported"),
      detail: {
        declared: checks?.map((c) => c.name) ?? null,
        allowed: checks ? runnable.map((c) => c.name) : null,
        customRules: allowed.filter(
          (rule) => !(checks ?? []).some((c) => c.run.join(" ") === rule),
        ),
      },
    },
    {
      id: "environment-values",
      requested: pass.length ? "on" : "off",
      locked: false,
      agents: each((p) =>
        pass.length === 0
          ? "not-applicable"
          : p.secrets.client === "supported"
            ? "enforced"
            : "unsupported",
      ),
      detail: { agent: phases("agent"), verify: phases("verify") },
    },
    {
      id: "mcp-tools",
      requested: Object.keys(entry.agentPolicy?.mcp ?? {}).length ? "on" : "off",
      locked: false,
      agents: each((p) =>
        p.mcp.servers.length === 0
          ? "not-applicable"
          : (SUPPORT[p.mcp.enforcement] ?? "unsupported"),
      ),
      detail: { servers: Object.keys(entry.agentPolicy?.mcp ?? {}).sort() },
    },
    {
      id: "research",
      requested: research?.webSearch || research?.webFetch ? "on" : "off",
      locked: false,
      agents: each((p) =>
        p.research ? (SUPPORT[p.research.enforcement] ?? "unsupported") : "not-applicable",
      ),
      detail: {
        webSearch: research?.webSearch === true,
        webFetch: research?.webFetch === true,
        // A tool permission: an allowed command or MCP server can still reach the network.
        networkBoundary: false,
      },
    },
    {
      id: "test-first",
      requested: entry.tdd ?? "committed",
      locked: false,
      agents: each(() => "enforced"),
      detail: { raisesOnly: true },
    },
    {
      id: "governance",
      requested: "required",
      locked: true,
      agents: each(() => "enforced"),
      detail: { source: "the repository's committed policies, from its trusted base" },
    },
    {
      id: "correct-ci",
      requested: followUp?.ci ?? "off",
      locked: false,
      agents: each(() => "enforced"),
      detail: { requiredChecks: followUp?.requiredChecks ?? [], budgetApprovedPerJob: true },
    },
    {
      id: "review-revisions",
      requested: followUp?.reviews ?? "manual",
      locked: false,
      agents: each(() => "enforced"),
      detail: { budgetApprovedPerJob: true },
    },
    {
      id: "merge",
      requested: "person",
      locked: true,
      agents: each(() => "not-applicable"),
      detail: { by: "a person, always" },
    },
  ];
}
