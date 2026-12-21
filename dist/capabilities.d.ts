import type { AgentAdapter } from "./agents/adapter.ts";
import type { DispatchConfig } from "./config.ts";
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
export declare const CAPABILITY_IDS: readonly ["edit-code", "run-checks", "environment-values", "mcp-tools", "research", "test-first", "governance", "correct-ci", "review-revisions", "merge"];
export type CapabilityId = (typeof CAPABILITY_IDS)[number];
export type CapabilitySupport = "enforced" | "client-settings" | "acknowledged-unenforced" | "unsupported" | "not-applicable";
export interface Capability {
    id: CapabilityId;
    /** The configured choice: `on`/`off`, or the mode (`observe`, `correct`, `authorized`…). */
    requested: string;
    locked: boolean;
    agents: {
        agent: string;
        support: CapabilitySupport;
    }[];
    /** Names and counts only. */
    detail: Record<string, string | number | boolean | string[] | null>;
}
export declare function capabilitiesOf(config: DispatchConfig, key: string, adapters: {
    get(id: string): AgentAdapter | null | undefined;
}, checks: readonly DeclaredCheck[] | null): Capability[];
