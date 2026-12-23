import { createHash } from "node:crypto";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";
import { AgentId, Sha64 } from "./model.js";
/**
 * 0.9.0 (issue #216, R2): which model, effort and token limits one launch uses. A person chooses
 * from what the adapter's client documents and what the trusted local configuration allows; the
 * choice is bound into the job's authorization and checked again at the launch. It selects, it
 * never permits: no command, tool, secret, delivery or launch count comes from a profile.
 *
 * Whether an account may use a model is not known here (`access: "unknown"`): only the client's
 * own run can tell, and nothing is called available without that.
 */
export const ModelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,79}$/, "a model name");
const Tokens = z.number().int().min(1024).max(1_000_000);
export const LaunchProfileSchema = z
    .object({
    client: AgentId,
    /** Absent: the client's own default (the account's, or the configured one). */
    modelId: ModelId.optional(),
    effort: z
        .string()
        .regex(/^[a-z]{2,12}$/)
        .optional(),
    budget: z
        .object({ maxOutputTokens: Tokens.optional(), maxThinkingTokens: Tokens.optional() })
        .strict()
        .optional(),
    source: z.enum(["repository-default", "owner-selection"]),
    /** What the choice was made from (`profileOptions`): a change needs a new authorization. */
    capabilityDigest: Sha64,
})
    .strict();
export const PROFILE_REFUSALS = [
    "profile-client-unknown",
    "profile-model-unsupported",
    "profile-model-pinned",
    "profile-model-not-allowed",
    "profile-effort-unsupported",
    "profile-budget-unsupported",
    "profile-needs-one-agent",
];
export class ProfileRefusal extends Error {
    reason;
    constructor(reason, message) {
        super(message);
        this.name = "ProfileRefusal";
        this.reason = reason;
    }
}
/** What may be chosen for one client now: its documented options within the trusted configuration. */
export function profileOptions(config, adapter) {
    const support = adapter.capabilities.profile;
    const entry = config.agents.clients[adapter.id] ?? {};
    const list = entry.models ?? null;
    const policy = list ? "list" : entry.model ? "pinned" : "any";
    const facts = {
        client: adapter.id,
        title: adapter.title,
        model: {
            selection: support?.model ? "supported" : "unsupported",
            default: entry.model ?? null,
            policy: policy,
            allowed: list ? [...list] : entry.model ? [entry.model] : [],
            aliases: [...(support?.aliases ?? [])],
            access: "unknown",
        },
        efforts: [...(support?.efforts ?? [])],
        budget: {
            maxOutputTokens: support?.budget.maxOutputTokens
                ? "advisory-per-response"
                : "unsupported",
            maxThinkingTokens: support?.budget.maxThinkingTokens
                ? "advisory-per-response"
                : "unsupported",
        },
    };
    const capabilityDigest = createHash("sha256")
        .update(canonicalJson({ ...facts, minVersion: adapter.minVersion }))
        .digest("hex");
    return { ...facts, capabilityDigest };
}
export const asksForProfile = (r) => r !== undefined && Object.values(r).some((v) => v !== undefined);
/**
 * The profile a request makes, or a typed refusal. A model the configuration pins is never
 * overridden silently, and an option a client does not document is refused, never dropped.
 */
export function resolveProfile(config, adapter, request) {
    const o = profileOptions(config, adapter);
    const refuse = (reason, message) => {
        throw new ProfileRefusal(reason, message);
    };
    if (request.modelId !== undefined) {
        if (o.model.selection === "unsupported")
            refuse("profile-model-unsupported", `${adapter.title} takes no model from the dispatcher`);
        if (!ModelId.safeParse(request.modelId).success)
            refuse("profile-model-not-allowed", "that is not a model name");
        if (o.model.policy !== "any" && !o.model.allowed.includes(request.modelId))
            refuse(o.model.policy === "pinned" ? "profile-model-pinned" : "profile-model-not-allowed", o.model.policy === "pinned"
                ? `the configuration pins ${o.model.default} for ${adapter.title}; list the models it may use in agents.clients.${adapter.id}.models`
                : `the configuration allows ${o.model.allowed.join(", ")} for ${adapter.title}`);
    }
    if (request.effort !== undefined && !o.efforts.includes(request.effort))
        refuse("profile-effort-unsupported", o.efforts.length > 0
            ? `${adapter.title} takes the efforts ${o.efforts.join(", ")}`
            : `${adapter.title} takes no effort from the dispatcher`);
    for (const k of ["maxOutputTokens", "maxThinkingTokens"])
        if (request[k] !== undefined && o.budget[k] === "unsupported")
            refuse("profile-budget-unsupported", `${adapter.title} has no documented ${k} setting`);
    const budget = {
        ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
        ...(request.maxThinkingTokens !== undefined
            ? { maxThinkingTokens: request.maxThinkingTokens }
            : {}),
    };
    return LaunchProfileSchema.parse({
        client: adapter.id,
        ...(request.modelId !== undefined ? { modelId: request.modelId } : {}),
        ...(request.effort !== undefined ? { effort: request.effort } : {}),
        ...(Object.keys(budget).length > 0 ? { budget } : {}),
        source: asksForProfile(request) ? "owner-selection" : "repository-default",
        capabilityDigest: o.capabilityDigest,
    });
}
/**
 * Whether an approved profile still holds: the same client, options and configuration, and a
 * choice they allow. Anything else needs a new authorization.
 */
export function profileHolds(config, adapter, profile) {
    if (profile.client !== adapter.id)
        return false;
    if (profileOptions(config, adapter).capabilityDigest !== profile.capabilityDigest)
        return false;
    try {
        resolveProfile(config, adapter, {
            ...(profile.modelId !== undefined ? { modelId: profile.modelId } : {}),
            ...(profile.effort !== undefined ? { effort: profile.effort } : {}),
            ...(profile.budget ?? {}),
        });
        return true;
    }
    catch (error) {
        if (error instanceof ProfileRefusal)
            return false;
        throw error;
    }
}
/** The variables a profile's limits set, by the adapter's own fixed names. */
export function profileEnvironment(adapter, profile) {
    const env = {};
    const names = adapter.capabilities.profile?.budget ?? {};
    for (const k of ["maxOutputTokens", "maxThinkingTokens"]) {
        const value = profile?.budget?.[k];
        const name = names[k];
        if (value !== undefined && name)
            env[name] = String(value);
    }
    return env;
}
