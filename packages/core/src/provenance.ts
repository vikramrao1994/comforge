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
export const PROVENANCE_SCHEMA = "comforge-specification-provenance/v1" as const;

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
export const PUBLISHER_POLICY_MODES = ["enforce", "observe", "disabled"] as const;
export type PublisherPolicyMode = (typeof PUBLISHER_POLICY_MODES)[number];

/** Why a provenance was not accepted. A closed set: every path shares these exact reasons. */
export const PROVENANCE_REFUSALS = [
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
  "policy-empty",
] as const;
export type ProvenanceRefusal = (typeof PROVENANCE_REFUSALS)[number];

/** Which field of the identity the policy matched. */
export const PUBLISHER_MATCHES = ["account-id", "app-id", "login", "none"] as const;
export type PublisherMatch = (typeof PUBLISHER_MATCHES)[number];

/** How a publication is attributed, kept apart rather than flattened into "the author". */
export const PUBLISHER_ATTRIBUTIONS = ["user", "bot", "app", "delegated-app", "unknown"] as const;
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

/** A login or app slug: the provider's own alphabet, bounded, never a pattern. */
const Login = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/, "a login or slug");
const ProviderId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/**
 * The one validator for a repository's publisher policy. Shared by every consumer that reads one,
 * so a dispatcher's local settings and a host's composition cannot drift into two dialects of it.
 * Unknown keys are refused, not ignored; every list has a bound.
 */
export const PublisherPolicySchema = z
  .object({
    mode: z.enum(PUBLISHER_POLICY_MODES).default("enforce"),
    accountIds: z.array(ProviderId).max(32).default([]),
    appIds: z.array(ProviderId).max(32).default([]),
    logins: z.array(Login).max(32).default([]),
    appSlugs: z.array(Login).max(32).default([]),
    allowLogins: z.boolean().default(false),
    revokedAccountIds: z.array(ProviderId).max(256).default([]),
    revokedAppIds: z.array(ProviderId).max(256).default([]),
    revokedLogins: z.array(Login).max(256).default([]),
  })
  .strict()
  .superRefine((p, ctx) => {
    const named =
      p.accountIds.length +
      p.appIds.length +
      (p.allowLogins ? p.logins.length + p.appSlugs.length : 0);
    if (p.mode === "enforce" && named === 0)
      ctx.addIssue({
        code: "custom",
        message:
          "an enforcing publisher policy pins at least one account or app id (or a login with allowLogins)",
      });
    if (!p.allowLogins && (p.logins.length > 0 || p.appSlugs.length > 0))
      ctx.addIssue({
        code: "custom",
        message:
          "logins and appSlugs are only weighed with allowLogins: set it, or pin ids instead",
      });
  });
export type PublisherPolicyInput = z.input<typeof PublisherPolicySchema>;

/** A policy that weighs nothing: what a repository without one gets, reported as `unverified`. */
export const UNPINNED_PUBLISHER_POLICY: PublisherPolicy = Object.freeze({
  mode: "disabled",
  accountIds: Object.freeze([]) as readonly number[],
  appIds: Object.freeze([]) as readonly number[],
  logins: Object.freeze([]) as readonly string[],
  appSlugs: Object.freeze([]) as readonly string[],
  allowLogins: false,
  revokedAccountIds: Object.freeze([]) as readonly number[],
  revokedAppIds: Object.freeze([]) as readonly number[],
  revokedLogins: Object.freeze([]) as readonly string[],
});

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
export type SpecificationIntegrity = Pick<
  SpecificationVerification,
  "ticketId" | "digest" | "digestMatches"
>;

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

const attributionOf = (p: PublisherIdentity): PublisherAttribution => {
  const bot = p.accountType !== null && p.accountType.toLowerCase() === "bot";
  if (p.appId !== null || p.appSlug !== null) return bot ? "app" : "delegated-app";
  if (bot) return "bot";
  if (p.accountId !== null || p.login !== null) return "user";
  return "unknown";
};

const lowered = (values: readonly string[]) => values.map((v) => v.toLowerCase());

/** The publisher's verdict alone: no integrity, no issue, no repository. */
function weighPublisher(
  publisher: PublisherIdentity,
  policy: PublisherPolicy,
): { trust: PublisherTrust; matchedBy: PublisherMatch; reason: ProvenanceRefusal | null } {
  if (policy.mode === "disabled") return { trust: "unverified", matchedBy: "none", reason: null };

  const revokedNames = new Set(lowered(policy.revokedLogins));
  const revoked =
    (publisher.accountId !== null && policy.revokedAccountIds.includes(publisher.accountId)) ||
    (publisher.appId !== null && policy.revokedAppIds.includes(publisher.appId)) ||
    (publisher.login !== null && revokedNames.has(publisher.login.toLowerCase())) ||
    (publisher.appSlug !== null && revokedNames.has(publisher.appSlug.toLowerCase()));
  if (revoked) return { trust: "untrusted", matchedBy: "none", reason: "publisher-revoked" };

  const named =
    policy.accountIds.length +
    policy.appIds.length +
    (policy.allowLogins ? policy.logins.length + policy.appSlugs.length : 0);
  if (named === 0) return { trust: "untrusted", matchedBy: "none", reason: "policy-empty" };

  if (
    publisher.accountId === null &&
    publisher.appId === null &&
    publisher.login === null &&
    publisher.appSlug === null
  )
    return { trust: "untrusted", matchedBy: "none", reason: "publisher-unverifiable" };

  const idMatch =
    publisher.accountId !== null && policy.accountIds.includes(publisher.accountId)
      ? ("account-id" as const)
      : publisher.appId !== null && policy.appIds.includes(publisher.appId)
        ? ("app-id" as const)
        : null;

  // A pinned login that names another account, or a pinned id that is published under another
  // login, is a same-name/different-identity collision: refuse rather than guess which is meant.
  const loginPinned =
    (publisher.login !== null && lowered(policy.logins).includes(publisher.login.toLowerCase())) ||
    (publisher.appSlug !== null &&
      lowered(policy.appSlugs).includes(publisher.appSlug.toLowerCase()));
  const idPinnedElsewhere =
    idMatch === null &&
    ((publisher.accountId !== null && policy.accountIds.length > 0) ||
      (publisher.appId !== null && policy.appIds.length > 0));
  if (loginPinned && idPinnedElsewhere)
    return { trust: "untrusted", matchedBy: "none", reason: "publisher-identity-conflict" };

  if (idMatch !== null) return { trust: "trusted", matchedBy: idMatch, reason: null };

  // A name matched and nothing else: trusted only if the policy accepts a name as identity, and
  // reported as the near miss it is otherwise (the schema refuses such a policy, but the type
  // allows one, so the verdict says which of the two it was).
  if (loginPinned)
    return policy.allowLogins
      ? { trust: "trusted", matchedBy: "login", reason: null }
      : { trust: "untrusted", matchedBy: "none", reason: "publisher-login-only" };
  return { trust: "untrusted", matchedBy: "none", reason: "publisher-not-pinned" };
}

/**
 * Verifies a published specification's integrity and its publisher independently. Both are bound
 * to the repository and issue the caller actually read, and `accepted` is true only when every
 * part held under a policy that enforces it.
 *
 * It decides nothing else: a true result is an admissible specification, not an authorization to
 * launch, deliver, sign or publish anything. Those stay with the owner's signed grant.
 */
export function verifySpecificationProvenance(input: ProvenanceInput): SpecificationProvenance {
  const { publisher, policy, verification } = input;
  const weighed = weighPublisher(publisher, policy);
  const base: Omit<SpecificationProvenance, "accepted" | "reason"> = {
    schema: PROVENANCE_SCHEMA,
    repository: input.repository,
    repositoryId: input.repositoryId,
    issue: input.issue,
    ticketId: verification?.ticketId ?? null,
    digest: verification?.digest ?? null,
    digestMatches: verification?.digestMatches === true,
    publisher,
    attribution: attributionOf(publisher),
    trust: weighed.trust,
    matchedBy: weighed.matchedBy,
    strength:
      weighed.matchedBy === "login"
        ? ("weak" as const)
        : weighed.matchedBy === "none"
          ? ("none" as const)
          : ("strong" as const),
    policyMode: policy.mode,
  };
  const refuse = (reason: ProvenanceRefusal): SpecificationProvenance =>
    Object.freeze({ ...base, accepted: false, reason });

  // Identity first: a read of the wrong repository or issue is never weighed any further, so the
  // same marker republished elsewhere, or an answer about another issue, cannot be rebound here.
  const expect = input.expect ?? {};
  if (expect.repositoryId !== undefined && expect.repositoryId !== input.repositoryId)
    return refuse("specification-mismatch");
  if (expect.issue !== undefined && expect.issue !== input.issue)
    return refuse("specification-mismatch");
  if (verification === null) return refuse("specification-missing");
  if (!verification.digestMatches) return refuse("specification-changed");
  if (expect.digest !== undefined && expect.digest !== verification.digest)
    return refuse("specification-changed");

  // `observe` records the same verdict and refuses nothing for it; `disabled` weighs nothing.
  if (policy.mode !== "enforce") return Object.freeze({ ...base, accepted: true, reason: null });
  if (weighed.reason !== null) return refuse(weighed.reason);
  return Object.freeze({ ...base, accepted: true, reason: null });
}

/**
 * One line for an event, a log or a report: the verdict and how it was reached, with no key
 * material, no credential and no issue text. A login is included only when it was the match, so a
 * record never implies a name was trusted when an id was.
 */
export function describeProvenance(p: SpecificationProvenance): string {
  const who =
    p.matchedBy === "account-id"
      ? `account ${p.publisher.accountId}`
      : p.matchedBy === "app-id"
        ? `app ${p.publisher.appId}`
        : p.matchedBy === "login"
          ? `login ${p.publisher.login ?? p.publisher.appSlug ?? "?"}`
          : "no pinned publisher";
  const verdict = p.accepted ? "accepted" : `refused (${p.reason})`;
  return `${p.repository}#${p.issue}: ${verdict}; integrity ${
    p.digestMatches ? "verified" : "unverified"
  }; publisher ${p.trust} by ${who}; policy ${p.policyMode}; attribution ${p.attribution}`;
}
