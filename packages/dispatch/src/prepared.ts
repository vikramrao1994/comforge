import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";
import { AuthorizationRefusal, DELIVERY_MODES, MAX_LAUNCHES } from "./authorization.ts";
import { COMMAND_ACTIONS, prepareAuthorization, prepareCommand } from "./control.ts";
import { InputSchema } from "./inputs.ts";
import {
  GitHubId,
  IsoTime,
  JOB_ID,
  Positive,
  type Reason,
  RepositoryName,
  SCHEMAS,
  Sha40,
  Sha64,
  TicketId,
} from "./model.ts";

/**
 * Portable prepared control requests (0.4.0): the exact canonical request a host prepared, as a
 * record the host may persist and read back after a restart, and submit then as if the process
 * had never stopped. Pure: no I/O, no clock of its own, no key, no store.
 *
 * Why this exists. Preparing a control request and approving it are minutes apart, because an
 * approval is a person's: the host shows the owner a digest, the owner looks at it, and only then
 * is anything signed. A service that keeps prepared requests only in memory loses every pending
 * approval when it restarts, and a host that works around that by composing the published
 * prepare/sign/publish primitives itself ends up with a second copy of the approval and signature
 * rules. This module is the supported middle: one versioned, canonically serialized record, with
 * one digest over its exact bytes, that any host can store in anything.
 *
 * What a record is and is not:
 *
 *   - It is **the request**, not the approval. It carries no owner decision, no signature, no key
 *     id and no credential. Restoring one yields exactly what `prepare` yielded and nothing more:
 *     the owner is still asked, the signer is still the host's, and the publication still goes
 *     through the host's own writer.
 *   - It is **untrusted input** on the way back in. A host's store can be edited, replayed, rolled
 *     back or written by something else; a matching digest only says the bytes were not changed
 *     after they were written, never that they were written by the right thing. `restorePrepared`
 *     therefore re-derives the payload's own signing digest from the payload itself and refuses a
 *     record whose stated digest does not match it, refuses a record whose top-level identity and
 *     payload disagree, and refuses an expired one. A caller still re-checks admission, the owner's
 *     approval of the exact digest, the signer and the pinned keys at submit, exactly as for a
 *     request prepared in the same process.
 *   - It **never extends anything**. `expiresAt` is copied from the preparation, not recomputed;
 *     restoring does not renew validity, change a principal, mint a new request identity, sign, or
 *     publish. A record that has outlived its expiry is refused, not refreshed.
 *
 * Host obligations, which this module cannot check and a host must meet:
 *
 *   - **Integrity and authenticity of the store.** Keep records where only the host writes them
 *     (its own authenticated database row, its own trusted key-value store), never where a caller,
 *     a model or a request body can put one. A record handed in by a caller is a request to
 *     submit something the host never prepared, and the digest in it proves nothing about that.
 *   - **Durable compare-and-set.** One prepared request is submitted at most once: claim the
 *     record durably, in a transaction, before the approval is sought, and treat a failed claim as
 *     another process having it. Across hosts, that claim is the only thing keeping two of them
 *     from publishing the same authorization twice.
 *   - **Retention.** Delete a record once it is published, refused or expired. It names a
 *     repository, an issue, a job and a requester, so it is operational data with a lifetime, not
 *     an archive.
 *   - **No secrets.** Nothing here holds a token, a private key or any authentication material,
 *     and nothing may be added that does: a record is written to disk and read in logs.
 */

/** The schema of a portable prepared request, and the domain separator of its digest. */
export const PREPARED_SCHEMA = "comforge-dispatch-prepared/v1" as const;
/** The record format this build writes and reads. A new shape is a new `/vN`, never a new number. */
export const PREPARED_VERSION = 1 as const;

/**
 * How long a prepared request may wait for its approval, at most: an approval is a person's, in
 * minutes. A record states its own `expiresAt`, which is never later than its payload's.
 */
export const MAX_PREPARED_LIFETIME_MS = 60 * 60 * 1000;

/** Why a persisted record was not restored. A closed set: every consumer shares these reasons. */
export const PREPARED_REFUSALS = [
  /** Not an object, or it does not match the record schema. */
  "prepared-malformed",
  /** A schema or version this build does not read: refuse, never guess a migration. */
  "prepared-unsupported",
  /** The record's bytes do not hash to the digest the caller supplied. */
  "prepared-digest-mismatch",
  /** The payload does not re-derive the payload digest the record states, or contradicts it. */
  "prepared-payload-mismatch",
  /** The record's own expiry has passed. Never refreshed. */
  "prepared-expired",
  /** The record is not the repository, principal or request the caller asked to restore. */
  "prepared-mismatch",
] as const;
export type PreparedRefusal = (typeof PREPARED_REFUSALS)[number];

/** The control actions a record may carry: the authorization, and the three commands on one job. */
export const PREPARED_ACTIONS = ["authorize", ...COMMAND_ACTIONS] as const;
export type PreparedAction = (typeof PREPARED_ACTIONS)[number];

/**
 * The authenticated requester and the admission context observed when the request was prepared.
 * Evidence of what was true then, never a permission now: a caller re-admits the principal
 * against its current policy before submitting, and a record whose profiles have since been taken
 * away is refused there, not here.
 */
export const PreparedRequesterSchema = z
  .object({
    /** The host's id of the authenticated principal that asked. Never a token or a credential. */
    principal: z.string().min(1).max(200),
    /** The host's binding id of the repository the call named. */
    binding: z.string().min(1).max(100),
    /** The capability profiles the principal held then, for the record. */
    profiles: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(16),
  })
  .strict();

/**
 * What a record states about the work, independently of the payload it carries. Every field is
 * cross-checked against the payload on restore, so a record and its payload can never disagree
 * about which repository, issue, job or revision is being authorized.
 */
export const PreparedBindingSchema = z
  .object({
    ticket: TicketId,
    specDigest: Sha64,
    kind: z.enum(["initial", "revision"]),
    revision: z
      .object({ pullRequest: Positive, reviewedHead: Sha40, reviewDigest: Sha64 })
      .strict()
      .optional(),
    agents: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/))
      .min(1)
      .max(8),
    maxLaunches: z.number().int().min(1).max(MAX_LAUNCHES),
    delivery: z.enum(DELIVERY_MODES),
    /** The exact artifact inputs the authorization binds, when it binds any. */
    inputs: z.array(InputSchema).max(16).optional(),
    /** 0.5.0 (issue #178): the secret scope the authorization approves (names, never values). */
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
     * 0.8.0 (issue #206 R2): the effective policy digest per agent and the follow-up budget the
     * payload binds. Before, only the payload held them, so a stored record could disagree with
     * it about what was being approved; now they are bound and cross-checked like the rest.
     */
    policy: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), Sha64).optional(),
    followUp: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if ((b.kind === "revision") !== (b.revision !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "a revision, and only a revision, names its review",
      });
  });

/**
 * One prepared control request, as a record any host can store. It carries the request and its
 * identity, and never an approval, a signature, a key or a credential.
 */
export const PreparedRequestSchema = z
  .object({
    schema: z.literal(PREPARED_SCHEMA),
    version: z.literal(PREPARED_VERSION),
    /**
     * The host's durable identity of this one preparation: the operation identity that survives a
     * restart, so a record read back is the same request and not a new one. One record, one
     * approval, one submit.
     */
    requestId: z.string().uuid(),
    action: z.enum(PREPARED_ACTIONS),
    repository: RepositoryName,
    /** The provider's immutable numeric repository id: survives a rename, refuses a look-alike. */
    repositoryId: GitHubId,
    /** The specification issue the signed comment is published on. */
    issue: Positive,
    jobId: z.string().regex(JOB_ID),
    /** The id inside the payload: the authorization's, or the command's. */
    payloadId: z.string().uuid(),
    /** The payload's own schema, so a reader knows which validator derives its digest. */
    payloadSchema: z.enum([SCHEMAS.authorization, SCHEMAS.command]),
    /** The exact payload `prepare` produced, byte for byte: what the owner approves and is signed. */
    payload: z.record(z.string(), z.unknown()),
    /** SHA-256 of the payload's exact signing bytes. Re-derived from `payload` on restore. */
    payloadDigest: Sha64,
    /** `authorize` only: what the authorization binds, cross-checked against the payload. */
    binding: PreparedBindingSchema.optional(),
    /** `cancel`, `revoke` and `retry` only: the authorization the command acts on. */
    authorizationId: z.string().uuid().optional(),
    requestedBy: PreparedRequesterSchema,
    preparedAt: IsoTime,
    /** When the preparation stops being submittable. Copied from the preparation, never renewed. */
    expiresAt: IsoTime,
  })
  .strict()
  .superRefine((r, ctx) => {
    const authorize = r.action === "authorize";
    if (authorize !== (r.payloadSchema === SCHEMAS.authorization))
      ctx.addIssue({ code: "custom", message: "the action and the payload schema disagree" });
    if (authorize !== (r.binding !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "an authorization, and only one, states its binding",
      });
    if (authorize === (r.authorizationId !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "a command, and only a command, names its authorization",
      });
    const life = Date.parse(r.expiresAt) - Date.parse(r.preparedAt);
    if (!(life > 0 && life <= MAX_PREPARED_LIFETIME_MS))
      ctx.addIssue({
        code: "custom",
        message: "a prepared request lives more than 0 and at most an hour",
      });
  });
export type PreparedRequest = z.infer<typeof PreparedRequestSchema>;

const refuse = (reason: Reason, message: string, detail?: Record<string, unknown>): never => {
  throw new AuthorizationRefusal(reason, message, detail);
};

/**
 * The exact bytes a record's digest covers: its own schema as a domain separator, then the
 * canonical JSON of the whole record. Domain separation keeps a record's digest from ever
 * colliding with an authorization's, a command's or a grant's, which are hashed the same way over
 * their own schema names.
 */
export function preparedBytes(record: PreparedRequest): Buffer {
  return Buffer.from(`${PREPARED_SCHEMA}\n${canonicalJson(record)}`, "utf8");
}

/** SHA-256 of `preparedBytes`: the host's integrity check over what it stored. */
export function preparedDigestOf(record: PreparedRequest): string {
  return createHash("sha256").update(preparedBytes(record)).digest("hex");
}

/** The payload's own signing digest, derived from the payload and nothing else. */
function payloadDigestOf(payload: Record<string, unknown>): string {
  return payload.schema === SCHEMAS.command
    ? prepareCommand(payload).payloadDigest
    : prepareAuthorization(payload).payloadDigest;
}

export interface ExportPreparedInput {
  requestId: string;
  action: PreparedAction;
  /** The exact payload `prepareAuthorization` or `prepareCommand` returned. */
  payload: Record<string, unknown>;
  requestedBy: z.input<typeof PreparedRequesterSchema>;
  preparedAt: string;
  expiresAt: string;
}

/**
 * The portable record of one prepared request, and the digest of its exact bytes. The payload's
 * own digest is derived here from the payload, never taken from a caller, and every identity the
 * record states is read out of the payload, so the two cannot be made to disagree at birth.
 *
 * Refuses (`AuthorizationRefusal`) rather than returning a record that would not restore.
 */
export function exportPrepared(input: ExportPreparedInput): {
  record: PreparedRequest;
  recordDigest: string;
} {
  const p = input.payload;
  if (!p || typeof p !== "object" || Array.isArray(p))
    refuse("authorization-invalid", "a prepared request has an object payload");
  const command = p.schema === SCHEMAS.command;
  if (command === (input.action === "authorize"))
    refuse("authorization-invalid", "the action and the payload schema disagree");
  const payloadDigest = payloadDigestOf(p);
  const draft = {
    schema: PREPARED_SCHEMA,
    version: PREPARED_VERSION,
    requestId: input.requestId,
    action: input.action,
    repository: p.repository,
    repositoryId: p.repositoryId,
    issue: p.issue,
    jobId: p.jobId,
    payloadId: command ? p.commandId : p.authorizationId,
    payloadSchema: command ? SCHEMAS.command : SCHEMAS.authorization,
    payload: p,
    payloadDigest,
    ...(command
      ? { authorizationId: p.authorizationId }
      : {
          binding: {
            ticket: p.ticket,
            specDigest: p.specDigest,
            kind: p.kind,
            ...(p.revision === undefined ? {} : { revision: p.revision }),
            agents: p.agents,
            maxLaunches: p.maxLaunches,
            delivery: p.delivery,
            ...(p.inputs === undefined ? {} : { inputs: p.inputs }),
            ...(p.secrets === undefined ? {} : { secrets: p.secrets }),
            ...(p.policy === undefined ? {} : { policy: p.policy }),
            ...(p.followUp === undefined ? {} : { followUp: p.followUp }),
          },
        }),
    requestedBy: input.requestedBy,
    preparedAt: input.preparedAt,
    // Never later than what the owner's own payload allows: a record cannot outlive its request.
    expiresAt:
      Date.parse(input.expiresAt) <= Date.parse(String(p.expiresAt))
        ? input.expiresAt
        : String(p.expiresAt),
  };
  const parsed = PreparedRequestSchema.safeParse(draft);
  if (!parsed.success)
    return refuse("authorization-invalid", "not a valid prepared request record", {
      issues: parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .slice(0, 8),
    });
  return { record: parsed.data, recordDigest: preparedDigestOf(parsed.data) };
}

export type RestoredPrepared =
  | {
      ok: true;
      record: PreparedRequest;
      /** The payload's digest, re-derived here from the payload: what the owner must approve. */
      payloadDigest: string;
      recordDigest: string;
    }
  | { ok: false; reason: PreparedRefusal; message: string };

export interface RestorePreparedOptions {
  /** The caller's clock. A record at or past its expiry is refused, never refreshed. */
  now: Date;
  /** The digest the host stored beside the record; checked against the record's own bytes. */
  recordDigest?: string;
  /** What the caller already knows the record must be. A mismatch is refused, never rebound. */
  expect?: {
    repository?: string;
    repositoryId?: number;
    binding?: string;
    principal?: string;
    requestId?: string;
    issue?: number;
  };
}

/**
 * Reads one persisted record back as the exact request it was. Validates only: it mutates
 * nothing, approves nothing, signs nothing, extends nothing and starts nothing, so calling it on
 * every record at startup is safe and has no effect of its own.
 */
export function restorePrepared(raw: unknown, options: RestorePreparedOptions): RestoredPrepared {
  const no = (reason: PreparedRefusal, message: string): RestoredPrepared => ({
    ok: false,
    reason,
    message,
  });
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return no("prepared-malformed", "a prepared request record is an object");
  const r = raw as Record<string, unknown>;
  // A record of another format is refused by version before anything else reads it, so an older
  // or newer host's bytes are never partly interpreted under this build's rules.
  if (r.schema !== PREPARED_SCHEMA || r.version !== PREPARED_VERSION)
    return no("prepared-unsupported", "the record is not a comforge-dispatch-prepared/v1 record");
  const parsed = PreparedRequestSchema.safeParse(raw);
  if (!parsed.success)
    return no("prepared-malformed", "the record does not match comforge-dispatch-prepared/v1");
  const record = parsed.data;

  const recordDigest = preparedDigestOf(record);
  if (options.recordDigest !== undefined && options.recordDigest !== recordDigest)
    return no("prepared-digest-mismatch", "the record's bytes do not hash to the stored digest");

  // The payload's digest is derived from the payload, never read from the record: a payload
  // changed in the store is caught here instead of being signed as if it were the approved one.
  let derived: string;
  try {
    derived = payloadDigestOf(record.payload);
  } catch {
    return no("prepared-payload-mismatch", "the payload is not a valid authorization or command");
  }
  if (derived !== record.payloadDigest)
    return no(
      "prepared-payload-mismatch",
      "the payload does not hash to the digest the record states",
    );

  const p = record.payload;
  const agrees =
    String(p.repository).toLowerCase() === record.repository.toLowerCase() &&
    p.repositoryId === record.repositoryId &&
    p.issue === record.issue &&
    p.jobId === record.jobId &&
    p.schema === record.payloadSchema &&
    (record.action === "authorize"
      ? p.authorizationId === record.payloadId &&
        p.ticket === record.binding?.ticket &&
        p.specDigest === record.binding?.specDigest &&
        p.kind === record.binding?.kind &&
        p.maxLaunches === record.binding?.maxLaunches &&
        p.delivery === record.binding?.delivery &&
        canonicalJson(p.revision ?? null) === canonicalJson(record.binding?.revision ?? null) &&
        canonicalJson(p.agents ?? null) === canonicalJson(record.binding?.agents ?? null) &&
        canonicalJson(p.inputs ?? null) === canonicalJson(record.binding?.inputs ?? null) &&
        canonicalJson(p.secrets ?? null) === canonicalJson(record.binding?.secrets ?? null) &&
        canonicalJson(p.policy ?? null) === canonicalJson(record.binding?.policy ?? null) &&
        canonicalJson(p.followUp ?? null) === canonicalJson(record.binding?.followUp ?? null)
      : p.commandId === record.payloadId &&
        p.action === record.action &&
        p.authorizationId === record.authorizationId);
  if (!agrees)
    return no("prepared-payload-mismatch", "the record and its payload disagree about the work");

  if (Date.parse(record.expiresAt) <= options.now.getTime())
    return no("prepared-expired", "the prepared request has expired");
  if (Date.parse(String(p.expiresAt)) <= options.now.getTime())
    return no("prepared-expired", "the payload has expired");

  const e = options.expect ?? {};
  const mismatched =
    (e.repository !== undefined &&
      e.repository.toLowerCase() !== record.repository.toLowerCase()) ||
    (e.repositoryId !== undefined && e.repositoryId !== record.repositoryId) ||
    (e.binding !== undefined && e.binding !== record.requestedBy.binding) ||
    (e.principal !== undefined && e.principal !== record.requestedBy.principal) ||
    (e.requestId !== undefined && e.requestId !== record.requestId) ||
    (e.issue !== undefined && e.issue !== record.issue);
  if (mismatched)
    return no("prepared-mismatch", "the record is not the request the caller asked to restore");

  return { ok: true, record, payloadDigest: derived, recordDigest };
}
