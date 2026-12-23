import { Buffer } from "node:buffer";
import { z } from "zod";
import { type Candidate, type Reason } from "./model.ts";
import { type LaunchProfile } from "./profiles.ts";
/**
 * Dispatch authorization: the owner's decision that one exact unit of work may be run by a local
 * agent. It is a separate authority from the lifecycle's write authorization (operator mode or
 * owner-signed grants): it permits launching an agent in a governed checkout, never a GitHub
 * write. Delivery still needs the lifecycle's own authorization, checked by `deliver` itself.
 *
 * Two sources, and nothing else:
 *
 * - **signed**: canonical JSON signed with an owner Ed25519 key over
 *   `comforge-dispatch-authorization/v1\n<canonical JSON>`, verified against the keys the
 *   dispatcher's owner pinned for the repository (`signers`), or without pins the owner-grant
 *   keys of the repository's committed configuration (base revision). It may be handed to the
 *   dispatcher as a file or posted on the specification issue: the signature, not the place, is
 *   what makes it the owner's. Nonce, expiry (at most 7 days), launch budget and local
 *   revocation bound it.
 * - **local**: `comforge dispatch authorize` run by a person on the dispatcher's machine, binding
 *   the exact candidate. Like the lifecycle's operator mode it is policy, not enforcement: the
 *   agent hooks deny the command to agents, and the trusted dispatch configuration must allow it.
 *
 * A label, a bot's authorship, comment text, an advisory review, a published specification or
 * its digest is never an authorization.
 */
export declare const MAX_AUTHORIZATION_LIFETIME_MS: number;
export declare const CLOCK_SKEW_MS: number;
export declare const MAX_LAUNCHES = 3;
export declare const DELIVERY_MODES: readonly ["none", "draft", "ready"];
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
export declare const AuthorizationSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-authorization/v1">;
    authorizationId: z.ZodString;
    nonce: z.ZodString;
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    ticket: z.ZodString;
    issue: z.ZodNumber;
    specDigest: z.ZodString;
    kind: z.ZodEnum<{
        initial: "initial";
        revision: "revision";
    }>;
    revision: z.ZodOptional<z.ZodObject<{
        pullRequest: z.ZodNumber;
        reviewedHead: z.ZodString;
        reviewDigest: z.ZodString;
    }, z.core.$strict>>;
    agents: z.ZodArray<z.ZodString>;
    maxLaunches: z.ZodNumber;
    delivery: z.ZodEnum<{
        draft: "draft";
        none: "none";
        ready: "ready";
    }>;
    issuedAt: z.ZodString;
    expiresAt: z.ZodString;
    jobId: z.ZodOptional<z.ZodString>;
    inputs: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        sha256: z.ZodString;
        bytes: z.ZodNumber;
        filename: z.ZodString;
        purpose: z.ZodEnum<{
            input: "input";
            reference: "reference";
        }>;
        on: z.ZodObject<{
            kind: z.ZodEnum<{
                issue: "issue";
                "pull-request": "pull-request";
            }>;
            number: z.ZodNumber;
        }, z.core.$strict>;
        required: z.ZodBoolean;
    }, z.core.$strict>>>;
    secrets: z.ZodOptional<z.ZodObject<{
        scope: z.ZodString;
        names: z.ZodArray<z.ZodString>;
        verify: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    policy: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    followUp: z.ZodOptional<z.ZodObject<{
        ci: z.ZodBoolean;
        reviews: z.ZodBoolean;
        rounds: z.ZodNumber;
        launches: z.ZodNumber;
        expiresAt: z.ZodString;
        reviewers: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    deferrals: z.ZodOptional<z.ZodArray<z.ZodString>>;
    profile: z.ZodOptional<z.ZodObject<{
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
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Authorization = z.infer<typeof AuthorizationSchema>;
export declare const EnvelopeSchema: z.ZodObject<{
    authorization: z.ZodUnknown;
    keyId: z.ZodString;
    signature: z.ZodString;
}, z.core.$strict>;
export type AuthorizationEnvelope = z.infer<typeof EnvelopeSchema>;
export interface TrustedKey {
    keyId: string;
    publicKeyPem: string;
}
/** How an accepted authorization is recorded on a job. */
export type AuthorizationSource = {
    kind: "signed";
    keyId: string;
    envelopeDigest: string;
    via: "file" | "issue-comment";
} | {
    kind: "local";
    approvedAt: string;
}
/**
 * 0.7.0: a round authorized from a follow-up budget: `root` is the job whose grant carries it.
 * Never signed by itself and never accepted from outside: the dispatcher derives it.
 */
 | {
    kind: "follow-up";
    via: "follow-up";
    root: string;
    parentAuthorizationId: string;
    round: number;
    derivedAt: string;
};
export interface AcceptedAuthorization {
    authorization: Authorization;
    source: AuthorizationSource;
    launchesUsed: number;
}
export declare class AuthorizationRefusal extends Error {
    readonly reason: Reason;
    readonly detail: Record<string, unknown>;
    constructor(reason: Reason, message: string, detail?: Record<string, unknown>);
}
export declare const signingBytes: (authorization: Authorization) => Buffer;
/** The SHA-256 of an envelope's canonical form: its identity in records and replay checks. */
export declare const envelopeDigestOf: (envelope: unknown) => string;
/**
 * Verifies an envelope's form, key and signature, and its lifetime at `now`. Binding to a
 * candidate is `bindAuthorization`; replay (nonce) and launch accounting are the store's.
 */
export declare function verifyEnvelope(raw: unknown, trusted: readonly TrustedKey[], now: Date, 
/** 0.4.0: verify form, key and signature only; the caller checks the lifetime itself. */
options?: {
    ignoreLifetime?: boolean;
}): {
    authorization: Authorization;
    keyId: string;
    envelopeDigest: string;
};
export declare function checkLifetime(a: Authorization, now: Date): void;
/**
 * Checks that an authorization names exactly this candidate: repository (name and id), ticket,
 * issue, specification digest, kind, and for a revision the pull request, reviewed head and
 * review digest. Then that it is live: not expired, not revoked, launches left, agent allowed.
 * Run at acceptance, again before every launch and again before delivery.
 */
export declare function bindAuthorization(accepted: AcceptedAuthorization, candidate: Candidate, context: {
    now: Date;
    revoked: readonly string[];
    agent?: string;
    /** False for the recheck before delivery: only a launch spends (and needs) a launch. */
    launches?: boolean;
}): void;
/** The authorization a local `authorize` builds for one candidate (never signed, never sent). */
export declare function localAuthorization(candidate: Candidate, options: {
    authorizationId: string;
    nonce: string;
    agents: readonly string[];
    maxLaunches: number;
    delivery: DeliveryMode;
    now: Date;
    hours: number;
    /** 0.5.0 (issue #178): the secret scope the person authorizing saw (names and digest only). */
    secrets?: {
        scope: string;
        names: readonly string[];
        verify?: readonly string[];
    };
    /** 0.7.0 (issue #198): the effective policy digest per agent the person authorizing saw. */
    policy?: Readonly<Record<string, string>>;
    /** 0.7.0 (issue #198, second revision): a follow-up budget the person authorizing chose. */
    followUp?: import("./followUp.ts").FollowUpGrant;
    /** 0.7.0: an exact expiry (a follow-up round ends with its budget), instead of `hours`. */
    expiresAt?: Date;
    /** 0.8.0 (issue #206 R1): the checks the owner defers to themselves (declared deferrable). */
    deferrals?: readonly string[];
    /** 0.9.0 (issue #216, R2): the model, effort and limits the person chose. */
    profile?: LaunchProfile;
}): Authorization;
/** The marker of a signed authorization posted as an issue comment. */
export declare const COMMENT_MARKER = "comforge-dispatch-authorization:v1";
/**
 * Extracts envelopes from a comment body: a fenced `json` block preceded by the marker comment.
 * The text around it is ignored; what is extracted is still only a candidate for `verifyEnvelope`.
 */
export declare function envelopesInComment(body: string): unknown[];
/**
 * Signs an authorization with the owner's Ed25519 private key: run by the owner, on the owner's
 * machine. The dispatcher never holds or reads a private key, and no agent environment carries one.
 */
export declare function signAuthorization(authorization: Authorization, privateKeyPem: string): AuthorizationEnvelope;
