import type { LanguageId } from "../adoption.ts";
import { type AgentClient } from "../agentAssets.ts";
import { type LocalState } from "../localState.ts";
import { type Choices, type OnboardingPlan, type OnboardingProfile, type PlanCapability, type SkillSummary } from "../onboardingPlan.ts";
import { type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
import { type ValidationLoader } from "./validation.ts";
/**
 * `comforge onboarding inspect|plan|apply`: one reviewed plan over what `init`, `agent install` and
 * `doctor` already compute. inspect and plan write nothing and run nothing of the repository.
 *
 * apply never takes content from the plan file: it computes the plan again from the repository, and
 * writes only when the two are the same to the byte. A moved HEAD, another checkout, an edited
 * input, another CLI version or an edited plan file therefore all refuse as `stale`.
 */
export declare const ONBOARDING_ACTIONS: readonly ["inspect", "plan", "apply"];
export type OnboardingAction = (typeof ONBOARDING_ACTIONS)[number];
/** Agents whose own files are in the repository. Skills written by Comforge do not count as evidence. */
export declare function detectAgents(root: string): AgentClient[];
/** The directory each chosen agent's skills go to; OpenCode reads the other two clients' as well. */
export declare function skillDirs(agents: readonly AgentClient[]): {
    dir: string;
    agents: AgentClient[];
}[];
/** One word per agent: all current, some missing or older, or none. */
export declare function skillSummary(root: string, agents: readonly AgentClient[]): Partial<Record<AgentClient, SkillSummary>>;
export declare function inspectOnboarding(rt: Runtime, options?: {
    resolvable?: (specifier: string) => boolean;
}): CommandResult;
export interface PlanOptions {
    choices: Choices;
    validationLoader?: ValidationLoader;
    resolvable?: (specifier: string) => boolean;
}
/** The plan, and beside it the exact texts it stands for: they never travel in the plan file. */
export interface ComputedPlan {
    plan: OnboardingPlan;
    writes: {
        path: string;
        before: string | null;
        after: string;
    }[];
    state: LocalState;
}
export declare function computePlan(rt: Runtime, options: PlanOptions): Promise<ComputedPlan>;
export interface ChoiceOptions {
    profile: OnboardingProfile;
    capabilities?: readonly PlanCapability[];
    agents?: readonly AgentClient[];
    languages?: readonly LanguageId[];
    baseBranch?: string;
    askRemote?: boolean;
}
interface Injected {
    validationLoader?: ValidationLoader;
    resolvable?: (specifier: string) => boolean;
}
/** `from`: a receipt another session made. Only its choices are used; the rest is compared. */
export declare function planOnboarding(rt: Runtime, o: (ChoiceOptions | {
    from: string;
}) & Injected): Promise<CommandResult>;
export declare function applyOnboarding(rt: Runtime, o: ({
    plan: string;
} | ({
    expectDigest: string;
} & ChoiceOptions)) & {
    execute: boolean;
    validationLoader?: ValidationLoader;
    resolvable?: (specifier: string) => boolean;
    /** Tests: called before each write, to fail or interfere at that point. */
    beforeWrite?: (path: string) => void;
}): Promise<CommandResult>;
export declare function renderOnboarding(result: Record<string, unknown>): string;
export {};
