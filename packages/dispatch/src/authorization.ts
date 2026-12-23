import { Buffer } from "node:buffer";
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { canonicalJson, keyIdFor } from "@comforge/core";
import { z } from "zod";
import { FollowUpGrantSchema, MAX_FOLLOW_UP_MS } from "./followUp.ts";
import { InputSetSchema, inputsBelongTo } from "./inputs.ts";
import {
  AgentId,
  type Candidate,
  GitHubId,
  IsoTime,
  JOB_ID,
  jobIdFor,
  Positive,
  type Reason,
  RepositoryName,
  SCHEMAS,
  Sha40,
  Sha64,
  TicketId,
  WORK_KINDS,
} from "./model.ts";
import { type LaunchProfile, LaunchProfileSchema } from "./profiles.ts";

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

export const MAX_AUTHORIZATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_LAUNCHES = 3;

export const DELIVERY_MODES = ["none", "draft", "ready"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const AuthorizationSchema = z
  .object({
    schema: z.literal(SCHEMAS.authorization),
    authorizationId: z.string().uuid(),
    nonce: z.string().regex(/^[0-9a-f]{32}$/),
    repository: RepositoryName,
    repositoryId: GitHubId,
    ticket: TicketId,
    issue: Positive,
    specDigest: Sha64,
    kind: z.enum(WORK_KINDS),
    revision: z
      .object({ pullRequest: Positive, reviewedHead: Sha40, reviewDigest: Sha64 })
      .strict()
      .optional(),
    /** The agent adapters this work may run on; at least one. */
    agents: z.array(AgentId).min(1).max(8),
    /** How many agent launches it covers, across retries; at most 3. */
    maxLaunches: z.number().int().min(1).max(MAX_LAUNCHES),
    /** What the dispatcher may ask `deliver` for: nothing, a draft, or a ready pull request. */
    delivery: z.enum(DELIVERY_MODES),
    issuedAt: IsoTime,
    expiresAt: IsoTime,
    /**
     * 0.3.0, optional: the dispatcher job this authorizes, `jobIdFor(candidate)`. Redundant with
     * the candidate's identity, which it is derived from; a host states it so the owner approves
     * the job id the dispatcher reports. Absent in every earlier authorization.
     */
    jobId: z.string().regex(JOB_ID).optional(),
    /**
     * 0.3.0, optional: the exact artifacts the agent is handed, each by id, size and SHA-256
     * (`inputs.ts`). Read and verified by the supervisor before the launch; never fetched by the
     * agent. A dispatcher before 0.3.0 refuses an authorization that names inputs (unknown key).
     */
    inputs: InputSetSchema.optional(),
    /**
     * 0.5.0 (issue #178), optional: the repository's secret scope this grant approves, by its
     * digest and the variable names in it (never a value). Absent: no secret. A repository whose
     * agent policy passes secrets refuses a grant that does not name its current scope, and a
     * changed scope needs a new grant. A dispatcher before 0.5.0 refuses it (unknown key).
     */
    secrets: z
      .object({
        scope: Sha64,
        names: z
          .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
          .min(1)
          .max(16),
        /**
         * 0.5.0 (issue #178 revision): the names also approved for the dispatcher's independent
         * verification. Absent: none (the scope must name no verification phase).
         */
        verify: z
          .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
          .max(16)
          .optional(),
      })
      .strict()
      .optional(),
    /**
     * 0.7.0 (issue #198), optional: the effective agent policy this grant approves, per agent it
     * names, by digest (`policyDigest`: commands, MCP servers, research tools, secrets, test-first
     * mode). A launch on an agent whose policy changed since is refused (`policy-changed`) and needs
     * a new grant. Absent (every earlier grant): not checked. A dispatcher before 0.7.0 refuses it.
     */
    policy: z.record(AgentId, Sha64).optional(),
    /**
     * 0.7.0 (issue #198, second revision), optional: a bounded budget of later corrective rounds
     * on the pull request this job delivers (`FollowUpGrantSchema`). Each round is authorized
     * from it, never beyond it; a revoked grant stops every round. Only an initial job's grant,
     * and only one that binds its policy, carries one. A dispatcher before 0.7.0 refuses it.
     */
    followUp: FollowUpGrantSchema.optional(),
    /**
     * 0.8.0 (issue #206 R1), optional: checks the owner defers to themselves, by name. Each must
     * be declared `defer: "owner"` by the repository's trusted configuration; verification does
     * not run them, its result is never PASS, and the job delivers a draft at most. A
     * dispatcher before 0.8.0 refuses a grant that names any.
     */
    deferrals: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9:._-]{0,63}$/))
      .min(1)
      .max(8)
      .optional(),
    /**
     * 0.9.0 (issue #216, R2), optional: the model, effort and token limits this grant approves for
     * its one agent. It selects and never permits. Checked again at the launch; a dispatcher
     * before 0.9.0 refuses a grant that names one. Absent: the configured default.
     */
    profile: LaunchProfileSchema.optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    if (a.profile && (a.agents.length !== 1 || a.agents[0] !== a.profile.client))
      ctx.addIssue({ code: "custom", message: "a launch profile is for the grant's one agent" });
    if ((a.kind === "revision") !== (a.revision !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "a revision, and only a revision, names its review",
      });
    if (new Set(a.agents).size !== a.agents.length)
      ctx.addIssue({ code: "custom", message: "duplicate agent" });
    if (a.secrets && new Set(a.secrets.names).size !== a.secrets.names.length)
      ctx.addIssue({ code: "custom", message: "a secret name is listed twice" });
    if (a.policy && Object.keys(a.policy).some((agent) => !a.agents.includes(agent)))
      ctx.addIssue({
        code: "custom",
        message: "a policy digest names an agent the grant does not",
      });
    if (a.followUp) {
      if (a.kind !== "initial" || !a.policy)
        ctx.addIssue({
          code: "custom",
          message: "a follow-up budget belongs to an initial job's grant that binds its policy",
        });
      const span = Date.parse(a.followUp.expiresAt) - Date.parse(a.issuedAt);
      if (!(span > 0 && span <= MAX_FOLLOW_UP_MS))
        ctx.addIssue({ code: "custom", message: "a follow-up budget lasts at most 7 days" });
    }
    const life = Date.parse(a.expiresAt) - Date.parse(a.issuedAt);
    if (!(life > 0 && life <= MAX_AUTHORIZATION_LIFETIME_MS))
      ctx.addIssue({
        code: "custom",
        message: "an authorization lives more than 0 and at most 7 days",
      });
  });
export type Authorization = z.infer<typeof AuthorizationSchema>;

export const EnvelopeSchema = z
  .object({
    authorization: z.unknown(),
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    signature: z.string().regex(/^[A-Za-z0-9_-]{40,200}$/),
  })
  .strict();
export type AuthorizationEnvelope = z.infer<typeof EnvelopeSchema>;

export interface TrustedKey {
  keyId: string;
  publicKeyPem: string;
}

/** How an accepted authorization is recorded on a job. */
export type AuthorizationSource =
  | { kind: "signed"; keyId: string; envelopeDigest: string; via: "file" | "issue-comment" }
  | { kind: "local"; approvedAt: string }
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

export class AuthorizationRefusal extends Error {
  readonly reason: Reason;
  readonly detail: Record<string, unknown>;
  constructor(reason: Reason, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "AuthorizationRefusal";
    this.reason = reason;
    this.detail = detail;
  }
}

const refuse = (reason: Reason, message: string, detail?: Record<string, unknown>): never => {
  throw new AuthorizationRefusal(reason, message, detail);
};

export const signingBytes = (authorization: Authorization): Buffer =>
  Buffer.from(`${SCHEMAS.authorization}\n${canonicalJson(authorization)}`, "utf8");

/** The SHA-256 of an envelope's canonical form: its identity in records and replay checks. */
export const envelopeDigestOf = (envelope: unknown): string =>
  createHash("sha256").update(canonicalJson(envelope)).digest("hex");

/**
 * Verifies an envelope's form, key and signature, and its lifetime at `now`. Binding to a
 * candidate is `bindAuthorization`; replay (nonce) and launch accounting are the store's.
 */
export function verifyEnvelope(
  raw: unknown,
  trusted: readonly TrustedKey[],
  now: Date,
  /** 0.4.0: verify form, key and signature only; the caller checks the lifetime itself. */
  options: { ignoreLifetime?: boolean } = {},
): { authorization: Authorization; keyId: string; envelopeDigest: string } {
  const envelope = EnvelopeSchema.safeParse(raw);
  if (!envelope.success)
    return refuse("authorization-mismatch", "the authorization envelope is malformed");
  const parsed = AuthorizationSchema.safeParse(envelope.data.authorization);
  if (!parsed.success)
    return refuse("authorization-mismatch", "the authorization does not match its schema", {
      issues: parsed.error.issues.map((i) => i.message).slice(0, 5),
    });
  const key = trusted.find((k) => k.keyId === envelope.data.keyId);
  if (!key) return refuse("authorization-mismatch", "signed by a key that is not trusted");
  let keyMatches = false;
  try {
    keyMatches = keyIdFor(key.publicKeyPem) === key.keyId;
  } catch {
    keyMatches = false;
  }
  if (!keyMatches)
    return refuse("authorization-mismatch", "a trusted key id does not match its key");
  let valid = false;
  try {
    valid = verify(
      null,
      signingBytes(parsed.data),
      createPublicKey(key.publicKeyPem),
      Buffer.from(envelope.data.signature, "base64url"),
    );
  } catch {
    valid = false;
  }
  if (!valid) return refuse("authorization-mismatch", "the authorization signature is invalid");
  if (!options.ignoreLifetime) checkLifetime(parsed.data, now);
  return {
    authorization: parsed.data,
    keyId: envelope.data.keyId,
    envelopeDigest: envelopeDigestOf(envelope.data),
  };
}

export function checkLifetime(a: Authorization, now: Date): void {
  if (Date.parse(a.issuedAt) > now.getTime() + CLOCK_SKEW_MS)
    refuse("authorization-mismatch", "the authorization is issued in the future");
  if (Date.parse(a.expiresAt) <= now.getTime())
    refuse("authorization-expired", "the authorization has expired", { expiresAt: a.expiresAt });
}

/**
 * Checks that an authorization names exactly this candidate: repository (name and id), ticket,
 * issue, specification digest, kind, and for a revision the pull request, reviewed head and
 * review digest. Then that it is live: not expired, not revoked, launches left, agent allowed.
 * Run at acceptance, again before every launch and again before delivery.
 */
export function bindAuthorization(
  accepted: AcceptedAuthorization,
  candidate: Candidate,
  context: {
    now: Date;
    revoked: readonly string[];
    agent?: string;
    /** False for the recheck before delivery: only a launch spends (and needs) a launch. */
    launches?: boolean;
  },
): void {
  const a = accepted.authorization;
  if (context.revoked.includes(a.authorizationId))
    refuse("authorization-revoked", "the authorization has been revoked", {
      authorizationId: a.authorizationId,
    });
  checkLifetime(a, context.now);
  const mismatch = (field: string) =>
    refuse("authorization-mismatch", `the authorization names another ${field}`, { field });
  if (a.repository.toLowerCase() !== candidate.repository.toLowerCase()) mismatch("repository");
  if (a.repositoryId !== candidate.repositoryId) mismatch("repository id");
  if (a.ticket !== candidate.ticket) mismatch("ticket");
  if (a.issue !== candidate.issue) mismatch("issue");
  if (a.specDigest !== candidate.specDigest) mismatch("specification digest");
  if (a.kind !== candidate.kind) mismatch("kind of work");
  if (a.jobId !== undefined && a.jobId !== jobIdFor(candidate)) mismatch("job");
  if (a.inputs !== undefined && !inputsBelongTo(a.inputs, candidate)) mismatch("input association");
  if (candidate.kind === "revision") {
    const r = candidate.revision;
    if (
      !r ||
      !a.revision ||
      a.revision.pullRequest !== r.pullRequest ||
      a.revision.reviewedHead !== r.reviewedHead ||
      a.revision.reviewDigest !== r.reviewDigest
    )
      mismatch("pull request, reviewed head or review");
  }
  if (context.agent !== undefined && !a.agents.includes(context.agent))
    refuse("authorization-mismatch", "the authorization does not name this agent", {
      agent: context.agent,
    });
  if (context.launches !== false && accepted.launchesUsed >= a.maxLaunches)
    refuse("authorization-exhausted", "the authorization has no launches left", {
      maxLaunches: a.maxLaunches,
    });
}

/** The authorization a local `authorize` builds for one candidate (never signed, never sent). */
export function localAuthorization(
  candidate: Candidate,
  options: {
    authorizationId: string;
    nonce: string;
    agents: readonly string[];
    maxLaunches: number;
    delivery: DeliveryMode;
    now: Date;
    hours: number;
    /** 0.5.0 (issue #178): the secret scope the person authorizing saw (names and digest only). */
    secrets?: { scope: string; names: readonly string[]; verify?: readonly string[] };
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
  },
): Authorization {
  const hours = Math.min(Math.max(options.hours, 1), 7 * 24);
  const value = {
    schema: SCHEMAS.authorization,
    authorizationId: options.authorizationId,
    nonce: options.nonce,
    repository: candidate.repository,
    repositoryId: candidate.repositoryId,
    ticket: candidate.ticket,
    issue: candidate.issue,
    specDigest: candidate.specDigest,
    kind: candidate.kind,
    ...(candidate.revision
      ? {
          revision: {
            pullRequest: candidate.revision.pullRequest,
            reviewedHead: candidate.revision.reviewedHead,
            reviewDigest: candidate.revision.reviewDigest,
          },
        }
      : {}),
    agents: [...options.agents],
    maxLaunches: options.maxLaunches,
    delivery: options.delivery,
    issuedAt: options.now.toISOString(),
    expiresAt: (
      options.expiresAt ?? new Date(options.now.getTime() + hours * 3_600_000)
    ).toISOString(),
    ...(options.followUp ? { followUp: { ...options.followUp } } : {}),
    ...(options.deferrals?.length ? { deferrals: [...options.deferrals] } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    ...(options.secrets
      ? {
          secrets: {
            scope: options.secrets.scope,
            names: [...options.secrets.names],
            ...(options.secrets.verify && options.secrets.verify.length > 0
              ? { verify: [...options.secrets.verify] }
              : {}),
          },
        }
      : {}),
    ...(options.policy && Object.keys(options.policy).length > 0
      ? { policy: { ...options.policy } }
      : {}),
  };
  const parsed = AuthorizationSchema.safeParse(value);
  if (!parsed.success)
    return refuse("authorization-mismatch", "the local authorization is invalid", {
      issues: parsed.error.issues.map((i) => i.message).slice(0, 5),
    });
  return parsed.data;
}

/** The marker of a signed authorization posted as an issue comment. */
export const COMMENT_MARKER = "comforge-dispatch-authorization:v1";

/**
 * Extracts envelopes from a comment body: a fenced `json` block preceded by the marker comment.
 * The text around it is ignored; what is extracted is still only a candidate for `verifyEnvelope`.
 */
export function envelopesInComment(body: string): unknown[] {
  if (body.length > 65_536 || !body.includes(COMMENT_MARKER)) return [];
  const out: unknown[] = [];
  const pattern =
    /<!--\s*comforge-dispatch-authorization:v1\s*-->\s*```json\s*\n([\s\S]{1,8192}?)\n```/g;
  for (const match of body.matchAll(pattern)) {
    try {
      const value: unknown = JSON.parse(match[1] as string);
      // Only an object can be an envelope: anything else is skipped, never counted.
      if (value && typeof value === "object" && !Array.isArray(value)) out.push(value);
    } catch {
      // Not JSON: not an envelope.
    }
    if (out.length >= 16) break;
  }
  return out;
}

/**
 * Signs an authorization with the owner's Ed25519 private key: run by the owner, on the owner's
 * machine. The dispatcher never holds or reads a private key, and no agent environment carries one.
 */
export function signAuthorization(
  authorization: Authorization,
  privateKeyPem: string,
): AuthorizationEnvelope {
  const parsed = AuthorizationSchema.parse(authorization);
  const key = createPrivateKey(privateKeyPem);
  const publicKeyPem = createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
  return {
    authorization: parsed,
    keyId: keyIdFor(publicKeyPem),
    signature: sign(null, signingBytes(parsed), key).toString("base64url"),
  };
}
