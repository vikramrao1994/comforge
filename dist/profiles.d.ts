import { z } from "zod";
import type { AgentAdapter } from "./agents/adapter.ts";
import type { DispatchConfig } from "./config.ts";
/**
 * 0.9.0 (issue #216, R2): which model, effort and token limits one launch uses. A person chooses
 * from what the adapter's client documents and what the trusted local configuration allows; the
 * choice is bound into the job's authorization and checked again at the launch. It selects, it
 * never permits: no command, tool, secret, delivery or launch count comes from a profile.
 *
 * Whether an account may use a model is not known here (`access: "unknown"`): only the client's
 * own run can tell, and nothing is called available without that.
 */
export declare const ModelId: z.ZodString;
export declare const LaunchProfileSchema: z.ZodObject<{
    client: z.ZodString;
    modelId: z.ZodOptional<z.ZodString>;
    effort: z.ZodOptional<z.ZodString>;
    budget: z.ZodOptional<z.ZodObject<{
        maxOutputTokens: z.ZodOptional<z.ZodNumber>;
        maxThinkingTokens: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    source: z.ZodEnum<{
        "owner-selection": "owner-selection";
        "repository-default": "repository-default";
    }>;
    capabilityDigest: z.ZodString;
}, z.core.$strict>;
export type LaunchProfile = z.infer<typeof LaunchProfileSchema>;
/** What an adapter's client documents it accepts for a launch. Declared in the adapter's code. */
export interface ProfileSupport {
    /** The client takes a model by a documented flag. */
    model: boolean;
    /** Names the client documents as aliases; never a statement about the account. */
    aliases: readonly string[];
    /** Effort levels its documented option takes; empty: it has none. */
    efforts: readonly string[];
    /**
     * Token limits and the documented variable that sets each. They bound one response, so they are
     * advisory for a run: no client here has a hard limit on a run's total tokens.
     */
    budget: Readonly<Partial<Record<"maxOutputTokens" | "maxThinkingTokens", string>>>;
}
export declare const PROFILE_REFUSALS: readonly ["profile-client-unknown", "profile-model-unsupported", "profile-model-pinned", "profile-model-not-allowed", "profile-effort-unsupported", "profile-budget-unsupported", "profile-needs-one-agent"];
export type ProfileRefusalCode = (typeof PROFILE_REFUSALS)[number];
export declare class ProfileRefusal extends Error {
    readonly reason: ProfileRefusalCode;
    constructor(reason: ProfileRefusalCode, message: string);
}
type Adapter = Pick<AgentAdapter, "id" | "title" | "minVersion" | "capabilities">;
export interface ProfileOptions {
    client: string;
    title: string;
    model: {
        selection: "supported" | "unsupported";
        /** The configuration's own model for this client; null: the account's default. */
        default: string | null;
        /** `pinned`: only the default. `list`: only `allowed`. `any`: any name the client takes. */
        policy: "pinned" | "list" | "any";
        allowed: string[];
        aliases: string[];
        access: "unknown";
    };
    efforts: string[];
    budget: Record<"maxOutputTokens" | "maxThinkingTokens", "advisory-per-response" | "unsupported">;
    capabilityDigest: string;
}
/** What may be chosen for one client now: its documented options within the trusted configuration. */
export declare function profileOptions(config: DispatchConfig, adapter: Adapter): ProfileOptions;
export interface ProfileRequest {
    modelId?: string;
    effort?: string;
    maxOutputTokens?: number;
    maxThinkingTokens?: number;
}
export declare const asksForProfile: (r: ProfileRequest | undefined) => boolean;
/**
 * The profile a request makes, or a typed refusal. A model the configuration pins is never
 * overridden silently, and an option a client does not document is refused, never dropped.
 */
export declare function resolveProfile(config: DispatchConfig, adapter: Adapter, request: ProfileRequest): LaunchProfile;
/**
 * Whether an approved profile still holds: the same client, options and configuration, and a
 * choice they allow. Anything else needs a new authorization.
 */
export declare function profileHolds(config: DispatchConfig, adapter: Adapter, profile: LaunchProfile): boolean;
/** The variables a profile's limits set, by the adapter's own fixed names. */
export declare function profileEnvironment(adapter: Pick<AgentAdapter, "capabilities">, profile: LaunchProfile | undefined): Record<string, string>;
export {};
