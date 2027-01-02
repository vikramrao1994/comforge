import { z } from "zod";
import type { AgentClient } from "./agentAssets.ts";
import type { CapabilityReport, OnboardingState } from "./diagnostics.ts";
export declare const INSPECTION_SCHEMA = "comforge-onboarding-inspection/v1";
export declare const PLAN_SCHEMA = "comforge-onboarding-plan/v1";
export declare const APPLY_SCHEMA = "comforge-onboarding-apply/v1";
export declare const ONBOARDING_PROFILES: readonly ["assurance", "connected", "factory", "custom", "minimal"];
export type OnboardingProfile = (typeof ONBOARDING_PROFILES)[number];
/** What a plan can propose a local file for. Everything else is a named next step. */
export declare const PLAN_CAPABILITIES: readonly ["validation", "architecture", "hygiene", "security", "agent-skills", "mcp", "governed-delivery"];
export type PlanCapability = (typeof PLAN_CAPABILITIES)[number];
export declare const PROFILE_CAPABILITIES: Record<Exclude<OnboardingProfile, "custom">, readonly PlanCapability[]>;
/** Never in a profile and never proposed: each is the owner's own, separate decision. */
export declare const OPT_INS: readonly [{
    readonly id: "tdd";
    readonly label: "Test-first cycles";
    readonly command: "comforge init --tdd off (a preview; the mode is the owner's)";
}, {
    readonly id: "model-checking";
    readonly label: "Bounded model checking";
    readonly command: "comforge verification doctor";
}, {
    readonly id: "agent-hooks";
    readonly label: "Tool-call hook";
    readonly command: "comforge agent install --client <client> --hooks (observe first)";
}, {
    readonly id: "dispatcher";
    readonly label: "Local dispatcher";
    readonly command: "comforge dispatch doctor (nothing else here needs it)";
}];
/**
 * detected: files show it. configured: a setting names it. available: it can be added. active: in
 * force here. trusted: on the base branch, as last fetched. unknown and unsupported say so.
 */
export declare const OBSERVATION_STATUSES: readonly ["detected", "configured", "available", "active", "trusted", "unknown", "unsupported"];
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];
export interface Observation {
    readonly kind: "language" | "workspace" | "validation" | "ci" | "docs" | "policy" | "agent" | "skills" | "mcp" | "hook";
    readonly id: string;
    readonly status: ObservationStatus;
    readonly reasonCode: string;
    /** Paths inside the repository, never absolute ones and never a value from a file. */
    readonly evidence: readonly string[];
    readonly prerequisites: readonly string[];
    readonly action: string | null;
}
/** The recommended profile: always one the person confirms, never `factory` on a guess. */
export declare function recommendProfile(observations: readonly Observation[]): {
    profile: "assurance" | "connected" | "factory";
    reasonCode: string;
    reason: string;
};
export declare const ChoicesSchema: z.ZodObject<{
    profile: z.ZodEnum<{
        assurance: "assurance";
        connected: "connected";
        custom: "custom";
        factory: "factory";
        minimal: "minimal";
    }>;
    capabilities: z.ZodArray<z.ZodEnum<{
        "agent-skills": "agent-skills";
        architecture: "architecture";
        "governed-delivery": "governed-delivery";
        hygiene: "hygiene";
        mcp: "mcp";
        security: "security";
        validation: "validation";
    }>>;
    agents: z.ZodArray<z.ZodEnum<{
        "claude-code": "claude-code";
        codex: "codex";
        opencode: "opencode";
    }>>;
    noAgents: z.ZodBoolean;
    languages: z.ZodArray<z.ZodEnum<{
        go: "go";
        javascript: "javascript";
        python: "python";
        rust: "rust";
        typescript: "typescript";
    }>>;
    baseBranch: z.ZodNullable<z.ZodString>;
    baseBranchSource: z.ZodNullable<z.ZodEnum<{
        owner: "owner";
        remote: "remote";
    }>>;
}, z.core.$strict>;
export type Choices = z.infer<typeof ChoicesSchema>;
export declare const OperationSchema: z.ZodObject<{
    path: z.ZodString;
    kind: z.ZodEnum<{
        add: "add";
        conflict: "conflict";
        keep: "keep";
        suggest: "suggest";
    }>;
    capability: z.ZodEnum<{
        "agent-skills": "agent-skills";
        architecture: "architecture";
        "governed-delivery": "governed-delivery";
        hygiene: "hygiene";
        mcp: "mcp";
        security: "security";
        validation: "validation";
    }>;
    reasonCode: z.ZodString;
    rationale: z.ZodString;
    beforeDigest: z.ZodNullable<z.ZodString>;
    afterDigest: z.ZodNullable<z.ZodString>;
    bytes: z.ZodNullable<z.ZodNumber>;
    diff: z.ZodNullable<z.ZodObject<{
        text: z.ZodString;
        truncated: z.ZodBoolean;
    }, z.core.$strict>>;
    command: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type Operation = z.infer<typeof OperationSchema>;
export declare const PlanSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-onboarding-plan/v1">;
    repository: z.ZodObject<{
        stableId: z.ZodString;
        checkoutIdentity: z.ZodString;
        head: z.ZodNullable<z.ZodString>;
        base: z.ZodObject<{
            branch: z.ZodString;
            status: z.ZodEnum<{
                ambiguous: "ambiguous";
                confirmed: "confirmed";
                inferred: "inferred";
                unknown: "unknown";
            }>;
            commit: z.ZodNullable<z.ZodString>;
            configDigest: z.ZodNullable<z.ZodString>;
        }, z.core.$strict>;
    }, z.core.$strict>;
    generator: z.ZodObject<{
        cli: z.ZodString;
        validation: z.ZodString;
    }, z.core.$strict>;
    choices: z.ZodObject<{
        profile: z.ZodEnum<{
            assurance: "assurance";
            connected: "connected";
            custom: "custom";
            factory: "factory";
            minimal: "minimal";
        }>;
        capabilities: z.ZodArray<z.ZodEnum<{
            "agent-skills": "agent-skills";
            architecture: "architecture";
            "governed-delivery": "governed-delivery";
            hygiene: "hygiene";
            mcp: "mcp";
            security: "security";
            validation: "validation";
        }>>;
        agents: z.ZodArray<z.ZodEnum<{
            "claude-code": "claude-code";
            codex: "codex";
            opencode: "opencode";
        }>>;
        noAgents: z.ZodBoolean;
        languages: z.ZodArray<z.ZodEnum<{
            go: "go";
            javascript: "javascript";
            python: "python";
            rust: "rust";
            typescript: "typescript";
        }>>;
        baseBranch: z.ZodNullable<z.ZodString>;
        baseBranchSource: z.ZodNullable<z.ZodEnum<{
            owner: "owner";
            remote: "remote";
        }>>;
    }, z.core.$strict>;
    capabilities: z.ZodArray<z.ZodEnum<{
        "agent-skills": "agent-skills";
        architecture: "architecture";
        "governed-delivery": "governed-delivery";
        hygiene: "hygiene";
        mcp: "mcp";
        security: "security";
        validation: "validation";
    }>>;
    inputs: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        digest: z.ZodNullable<z.ZodString>;
        link: z.ZodBoolean;
    }, z.core.$strict>>;
    operations: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        kind: z.ZodEnum<{
            add: "add";
            conflict: "conflict";
            keep: "keep";
            suggest: "suggest";
        }>;
        capability: z.ZodEnum<{
            "agent-skills": "agent-skills";
            architecture: "architecture";
            "governed-delivery": "governed-delivery";
            hygiene: "hygiene";
            mcp: "mcp";
            security: "security";
            validation: "validation";
        }>;
        reasonCode: z.ZodString;
        rationale: z.ZodString;
        beforeDigest: z.ZodNullable<z.ZodString>;
        afterDigest: z.ZodNullable<z.ZodString>;
        bytes: z.ZodNullable<z.ZodNumber>;
        diff: z.ZodNullable<z.ZodObject<{
            text: z.ZodString;
            truncated: z.ZodBoolean;
        }, z.core.$strict>>;
        command: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
    unresolved: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        question: z.ZodString;
        action: z.ZodString;
    }, z.core.$strict>>;
    optIns: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        command: z.ZodString;
    }, z.core.$strict>>;
    notes: z.ZodArray<z.ZodString>;
    next: z.ZodArray<z.ZodString>;
    planDigest: z.ZodString;
    guide: z.ZodOptional<z.ZodUnknown>;
}, z.core.$strict>;
export type OnboardingPlan = z.infer<typeof PlanSchema>;
/** Covers the whole plan but the digest itself and the guide: no part of what is reviewed can change unnoticed. */
export declare const planDigest: (plan: Omit<OnboardingPlan, "planDigest">) => string;
export declare function capabilitiesOf(choices: Choices): readonly PlanCapability[];
/**
 * The lines that differ, as `-` and `+` with two lines around them. One changed region from the first
 * to the last difference: exact, linear, and enough for files that only gain settings.
 */
export declare function boundedDiff(before: string | null, after: string, max?: number): {
    text: string;
    truncated: boolean;
};
export declare const STAGES: readonly ["discover", "configure", "connect", "verify"];
export type StageId = (typeof STAGES)[number];
export interface Stage {
    readonly id: StageId;
    /** done: read to be so. open: something is left. skipped: not part of the chosen profile. */
    readonly state: "done" | "open" | "skipped" | "unknown";
    readonly reasonCode: string;
    readonly detail: string;
}
/** edited: all there, and at least one is the owner's own text. */
export type SkillSummary = "current" | "edited" | "incomplete" | "missing";
export declare function stagesOf(input: {
    /** Setup files that are not on the base branch as they are here. */
    draft?: readonly string[];
    configureDetail?: string;
    onboarding: OnboardingState;
    capabilities: readonly Pick<CapabilityReport, "id" | "status">[];
    profile: OnboardingProfile | null;
    selected: readonly PlanCapability[];
    agents: readonly AgentClient[];
    skills: Partial<Record<AgentClient, SkillSummary>>;
}): Stage[];
