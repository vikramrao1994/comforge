import { z } from "zod";
import type { SpecificationVerification } from "./specification.ts";
/**
 * Publisher provenance of a published specification. Pure: no I/O, no environment, no clock.
 *
 * Integrity and provenance are two different facts, and a digest only ever carries the first.
 * `verifyPublishedSpecification` says the title and delimited body still hash to the digest the
 * marker records — nothing more. The digest is unkeyed, so anyone who can open an issue in the
 * repository can write a marker whose digest matches their own text; a matching digest therefore
 * says "this text has not changed since it was published", never "a publisher the owner trusts
 * published it". This module adds the second fact and keeps it separate from the first:
 *
 *   - **integrity**: the marker's digest and whether the issue still hashes to it;
 *   - **provenance**: the account or app the forge authenticated as the issue's author, weighed
 *     against a policy pinned in trusted code or configuration;
 *   - **authority**: neither of the above. Execution is an owner's separate, signed decision, and
 *     an accepted provenance never becomes one.
 *
 * What is trusted and what is not:
 *
 *   - Every `PublisherIdentity` field comes from the tracker API's own representation of the
 *     issue, read through the caller's credential. None of it is parsed out of the issue body, a
 *     marker, a comment, a label, a review or an artifact; a publisher an issue claims in its own
 *     text is not an input here at all.
 *   - `repositoryId` and `issue` come from the caller's trusted read as well, so the same marker
 *     republished in another repository or under another number does not verify (replay).
 *   - A policy is the owner's: a trusted base revision of the repository's committed
 *     configuration, or settings pinned locally by the person running the dispatcher. A task
 *     branch, an issue or an agent can never add a publisher, because nothing read from them
 *     reaches `PublisherPolicy`.
 *
 * Identity preference. A login is renameable and, once released, reusable, so a login-only match
 * is reported as such (`matchedBy: "login"`, `strength: "weak"`) and is accepted only when the
 * policy opts into it with `allowLogins`. The immutable numeric account id of the author, and the
 * numeric id of the app an issue was created through, are preferred wherever the provider gives
 * them. A policy that pins both an id and a login refuses an identity whose id is pinned under a
 * different login and whose login is pinned under a different id: a same-name, different-identity
 * account never inherits the pinned one's trust.
 *
 * Attribution. GitHub reports three publishing shapes, and the result keeps them apart rather
 * than flattening them into "the author": a person (`user`), a bot account (`bot`), and an
 * integration acting for somebody, which GitHub reports as a normal author plus
 * `performed_via_github_app` (`delegated-app`; `app` when the author is the app's own bot
 * account). A delegated publication is matched on whichever of the two the policy pins, and the
 * result always says which, so an owner who pins only the app does not silently also trust every
 * person who can drive it, and vice versa.
 */
/** The schema of a provenance result. A different shape is a new `/vN`, never a new field's meaning. */
export declare const PROVENANCE_SCHEMA: "comforge-specification-provenance/v1";
/**
 * How a repository's publisher policy is applied.
 *
 * - `enforce`: only a pinned publisher is accepted; anything else, and an identity the provider
 *   would not state, is refused (fail closed).
 * - `observe`: the same verdict is computed and reported, and nothing is refused for it. The
 *   migration setting for a repository whose specifications predate publisher pinning: an owner
 *   reads the recorded verdicts, pins what is genuinely theirs, then moves to `enforce`.
 * - `disabled`: provenance is not weighed at all. Reported as `unverified`, never as trusted.
 */
export declare const PUBLISHER_POLICY_MODES: readonly ["enforce", "observe", "disabled"];
export type PublisherPolicyMode = (typeof PUBLISHER_POLICY_MODES)[number];
/** Why a provenance was not accepted. A closed set: every path shares these exact reasons. */
export declare const PROVENANCE_REFUSALS: readonly [
/** The issue carries no published specification marker. */
"specification-missing", 
/** The marker is there and the current title or body no longer hash to its digest. */
"specification-changed", 
/** The read is of another repository or another issue than the one being verified. */
"specification-mismatch", 
/** The provider stated no account id, app id or login: nothing can be weighed. */
"publisher-unverifiable", 
/** A known identity that the policy does not pin. */
"publisher-not-pinned", 
/** An identity the policy pins and then revokes; a revocation always wins. */
"publisher-revoked", 
/** Only the login matched, and the policy does not accept a login as proof of identity. */
"publisher-login-only", 
/** An identity whose id and login are both pinned, but to each other's counterpart. */
"publisher-identity-conflict", 
/** `enforce` with nothing pinned: there is no trust to verify against. */
"policy-empty"];
export type ProvenanceRefusal = (typeof PROVENANCE_REFUSALS)[number];
/** Which field of the identity the policy matched. */
export declare const PUBLISHER_MATCHES: readonly ["account-id", "app-id", "login", "none"];
export type PublisherMatch = (typeof PUBLISHER_MATCHES)[number];
/** How a publication is attributed, kept apart rather than flattened into "the author". */
export declare const PUBLISHER_ATTRIBUTIONS: readonly ["user", "bot", "app", "delegated-app", "unknown"];
export type PublisherAttribution = (typeof PUBLISHER_ATTRIBUTIONS)[number];
/** The verdict on the publisher alone, independent of the specification's integrity. */
export type PublisherTrust = "trusted" | "untrusted" | "unverified";
/**
 * Who the tracker API says published an issue. Every field is the provider's own, read through
 * the caller's credential; `null` means the provider stated nothing, never "anyone".
 */
export interface PublisherIdentity {
    /** The provider's immutable numeric account id of the author. Preferred over `login`. */
    accountId: number | null;
    /** The author's login as it reads now. Renameable and reusable: weak identity. */
    login: string | null;
    /** The provider's account type verbatim (`User`, `Bot`, `Organization`). */
    accountType: string | null;
    /** Numeric id of the app the issue was created through, when the provider stated one. */
    appId: number | null;
    /** That app's slug. Renameable like a login: weak identity. */
    appSlug: string | null;
    /** The provider's association claim (`OWNER`, `MEMBER`, `NONE`). Attribution, never authority. */
    association: string | null;
}
/**
 * The publishers a repository's owner pins, and how the policy is applied. Supplied from a
 * trusted base revision or owner-pinned local settings; never from a task branch, an issue, a
 * comment, an artifact or an agent.
 */
export interface PublisherPolicy {
    mode: PublisherPolicyMode;
    /** Immutable numeric account ids allowed to publish. */
    accountIds: readonly number[];
    /** Numeric ids of apps whose publications are allowed. */
    appIds: readonly number[];
    /** Logins allowed, weighed only when `allowLogins` is true. */
    logins: readonly string[];
    /** App slugs allowed, weighed only when `allowLogins` is true. */
    appSlugs: readonly string[];
    /**
     * Whether a login or an app slug alone may establish identity. False (the default) accepts only
     * an immutable id, so a renamed or recreated account cannot inherit a pinned name's trust.
     */
    allowLogins: boolean;
    /** Account ids refused from now on, wherever they are pinned. Revocation only narrows. */
    revokedAccountIds: readonly number[];
    /** App ids refused from now on. */
    revokedAppIds: readonly number[];
    /** Logins and app slugs refused from now on. */
    revokedLogins: readonly string[];
}
/**
 * The one validator for a repository's publisher policy. Shared by every consumer that reads one,
 * so a dispatcher's local settings and a host's composition cannot drift into two dialects of it.
 * Unknown keys are refused, not ignored; every list has a bound.
 */
export declare const PublisherPolicySchema: z.ZodObject<{
    mode: z.ZodDefault<z.ZodEnum<{
        disabled: "disabled";
        enforce: "enforce";
        observe: "observe";
    }>>;
    accountIds: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    appIds: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    logins: z.ZodDefault<z.ZodArray<z.ZodString>>;
    appSlugs: z.ZodDefault<z.ZodArray<z.ZodString>>;
    allowLogins: z.ZodDefault<z.ZodBoolean>;
    revokedAccountIds: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    revokedAppIds: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    revokedLogins: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type PublisherPolicyInput = z.input<typeof PublisherPolicySchema>;
/** A policy that weighs nothing: what a repository without one gets, reported as `unverified`. */
export declare const UNPINNED_PUBLISHER_POLICY: PublisherPolicy;
/**
 * The verified provenance of one published specification: integrity, publisher and policy, each
 * recorded separately so a reader can tell which of them held. `accepted` is the only field a
 * caller should gate on, and it is still not an execution grant.
 */
export interface SpecificationProvenance {
    readonly schema: typeof PROVENANCE_SCHEMA;
    /** `owner/name` of the repository the specification was read from (the caller's trusted read). */
    readonly repository: string;
    /** The provider's immutable numeric repository id. Binds the result against replay elsewhere. */
    readonly repositoryId: number;
    readonly issue: number;
    /** The marker's ticket, or null when there is no marker. Untrusted text, reported verbatim. */
    readonly ticketId: string | null;
    /** The marker's digest, or null when there is no marker. */
    readonly digest: string | null;
    /** Whether the current title and delimited body still hash to `digest`. Integrity only. */
    readonly digestMatches: boolean;
    readonly publisher: PublisherIdentity;
    readonly attribution: PublisherAttribution;
    readonly trust: PublisherTrust;
    readonly matchedBy: PublisherMatch;
    /** How strong the matched identity is: an id is `strong`, a login `weak`, no match `none`. */
    readonly strength: "strong" | "weak" | "none";
    readonly policyMode: PublisherPolicyMode;
    /** Integrity and provenance both hold under a policy that enforces them. */
    readonly accepted: boolean;
    /** Why not, from the closed set; null when `accepted`. */
    readonly reason: ProvenanceRefusal | null;
}
/**
 * The integrity facts of one published specification: exactly the three fields of
 * `verifyPublishedSpecification`'s answer that a trust decision reads. A full
 * `SpecificationVerification` is assignable to it, and so is the same marker read through any
 * other trusted path (a dispatcher's tracker port), which need not carry the digest scheme.
 */
export type SpecificationIntegrity = Pick<SpecificationVerification, "ticketId" | "digest" | "digestMatches">;
export interface ProvenanceInput {
    /** The caller's trusted read of the repository the issue was read from. */
    repository: string;
    repositoryId: number;
    issue: number;
    /** What `verifyPublishedSpecification` returned for that issue; null when it carries no marker. */
    verification: SpecificationIntegrity | null;
    /** Who the tracker API says published it. */
    publisher: PublisherIdentity;
    /** The owner's pinned policy for this repository. */
    policy: PublisherPolicy;
    /**
     * What the caller already holds and the read must agree with: a job's recorded repository id,
     * issue and specification digest. A read of another repository, another issue or a changed
     * specification is refused rather than silently rebound.
     */
    expect?: {
        repositoryId?: number;
        issue?: number;
        digest?: string;
    };
}
/**
 * Verifies a published specification's integrity and its publisher independently. Both are bound
 * to the repository and issue the caller actually read, and `accepted` is true only when every
 * part held under a policy that enforces it.
 *
 * It decides nothing else: a true result is an admissible specification, not an authorization to
 * launch, deliver, sign or publish anything. Those stay with the owner's signed grant.
 */
export declare function verifySpecificationProvenance(input: ProvenanceInput): SpecificationProvenance;
/**
 * One line for an event, a log or a report: the verdict and how it was reached, with no key
 * material, no credential and no issue text. A login is included only when it was the match, so a
 * record never implies a name was trusted when an id was.
 */
export declare function describeProvenance(p: SpecificationProvenance): string;
