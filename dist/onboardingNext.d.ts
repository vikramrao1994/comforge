/**
 * What can happen next with a setup, from here: which places this session can write, one status, one
 * next action with its exact arguments, and a receipt another session can carry on from. Pure: the
 * facts come in from `commands/onboarding.ts`.
 *
 * None of it is part of what is reviewed. It depends on who asks (a coding agent's sandbox, a terminal), so
 * it stands beside the plan and outside its digest, and `apply` never reads it.
 */
import { z } from "zod";
import type { OnboardingState } from "./diagnostics.ts";
import { type Choices, type OnboardingPlan } from "./onboardingPlan.ts";
export declare const CONTINUATION_SCHEMA = "comforge-onboarding-continuation/v1";
export declare const SESSION_HOSTS: readonly ["codex", "claude-code", "opencode"];
export interface Session {
    /** The coding agent this command runs under, as its own environment says; null: none is seen. */
    readonly host: (typeof SESSION_HOSTS)[number] | null;
    /** restricted: the agent says its commands run in a sandbox. unknown: nothing says so. */
    readonly sandbox: "restricted" | "unknown";
    /** harness: what may be done is also the agent's permission rules to say. local: no agent is seen. */
    readonly authority: "harness" | "local";
}
/** By the names of variables the agents set for their commands. No value of a secret is looked at. */
export declare function sessionOf(env: Readonly<Record<string, string | undefined>>): Session;
export declare const protectedBy: (session: Session, rel: string) => boolean;
export interface Place {
    readonly path: string;
    /** Found by asking, never by trying. unknown is not writable. */
    readonly status: "writable" | "protected" | "unknown";
    readonly reasonCode: "ACCESS_GRANTED" | "ACCESS_DENIED" | "HOST_PROTECTS" | "NOT_KNOWN";
}
export declare const SETUP_STATUSES: readonly ["ready-read-only", "plan-ready", "awaiting-owner-decision", "ready-to-apply-local", "assisted-required", "applied-local-draft", "awaiting-trusted-baseline", "awaiting-authorization", "ready-governed", "stale", "conflict", "unavailable", "refused"];
export type SetupStatus = (typeof SETUP_STATUSES)[number];
/** Doctor's own state in these words: a projection, never a second opinion. */
export declare const statusOfState: (state: OnboardingState) => SetupStatus;
export declare function planStatus(plan: Pick<OnboardingPlan, "operations" | "unresolved">, places: readonly Place[], state: OnboardingState): SetupStatus;
/** For a POSIX shell. Everything that is not plainly safe is quoted; nothing is ever evaluated here. */
export declare const shellWord: (word: string) => string;
export interface NextAction {
    readonly id: string;
    /** agent: this session may do it. developer: a person does, in a terminal of their own or in Studio. owner: a decision about the repository. */
    readonly by: "agent" | "developer" | "owner";
    /** What has to have happened first, or null. A plan or a receipt is never that. */
    readonly after: string | null;
    readonly what: string;
    /** The exact arguments, one string each; null where no command does it. */
    readonly argv: readonly string[] | null;
    /** The same, quoted for a POSIX shell. */
    readonly command: string | null;
    /** The step after it. */
    readonly followedBy: string | null;
}
export declare const action: (a: Omit<NextAction, "command">) => NextAction;
/** The flags that make the same plan again. Every value is from a closed set or a checked name. */
export declare function choiceArgs(c: Choices): string[];
export declare const applyArgs: (program: readonly string[], plan: OnboardingPlan) => string[];
export declare function planNext(status: SetupStatus, plan: OnboardingPlan, places: readonly Place[], program: readonly string[]): NextAction;
/**
 * What another session needs to carry on, and nothing else: no file content, no path of this computer, no
 * chat. It proves nothing and grants nothing. The receiver takes the choices from it, makes the plan
 * again from its own checkout, and compares.
 */
export declare const ContinuationSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-onboarding-continuation/v1">;
    repository: z.ZodObject<{
        stableId: z.ZodString;
        checkoutIdentity: z.ZodString;
        head: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
    generator: z.ZodObject<{
        cli: z.ZodString;
        validation: z.ZodString;
    }, z.core.$strict>;
    planDigest: z.ZodString;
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
    answered: z.ZodArray<z.ZodEnum<{
        agents: "agents";
        "base-branch": "base-branch";
        profile: "profile";
    }>>;
    open: z.ZodArray<z.ZodString>;
    scope: z.ZodArray<z.ZodString>;
    conflicts: z.ZodArray<z.ZodString>;
    capabilities: z.ZodArray<z.ZodEnum<{
        "agent-skills": "agent-skills";
        architecture: "architecture";
        "governed-delivery": "governed-delivery";
        hygiene: "hygiene";
        mcp: "mcp";
        security: "security";
        validation: "validation";
    }>>;
    status: z.ZodEnum<{
        "applied-local-draft": "applied-local-draft";
        "assisted-required": "assisted-required";
        "awaiting-authorization": "awaiting-authorization";
        "awaiting-owner-decision": "awaiting-owner-decision";
        "awaiting-trusted-baseline": "awaiting-trusted-baseline";
        conflict: "conflict";
        "plan-ready": "plan-ready";
        "ready-governed": "ready-governed";
        "ready-read-only": "ready-read-only";
        "ready-to-apply-local": "ready-to-apply-local";
        refused: "refused";
        stale: "stale";
        unavailable: "unavailable";
    }>;
    authorization: z.ZodLiteral<"none: a receipt is not an approval">;
}, z.core.$strict>;
export type Continuation = z.infer<typeof ContinuationSchema>;
export declare const continuationOf: (plan: OnboardingPlan, status: SetupStatus) => Continuation;
