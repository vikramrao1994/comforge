import { Buffer } from "node:buffer";
import { z } from "zod";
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
export declare const PREPARED_SCHEMA: "comforge-dispatch-prepared/v1";
/** The record format this build writes and reads. A new shape is a new `/vN`, never a new number. */
export declare const PREPARED_VERSION: 1;
/**
 * How long a prepared request may wait for its approval, at most: an approval is a person's, in
 * minutes. A record states its own `expiresAt`, which is never later than its payload's.
 */
export declare const MAX_PREPARED_LIFETIME_MS: number;
/** Why a persisted record was not restored. A closed set: every consumer shares these reasons. */
export declare const PREPARED_REFUSALS: readonly [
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
"prepared-mismatch"];
export type PreparedRefusal = (typeof PREPARED_REFUSALS)[number];
/** The control actions a record may carry: the authorization, and the three commands on one job. */
export declare const PREPARED_ACTIONS: readonly ["authorize", "cancel", "revoke", "retry"];
export type PreparedAction = (typeof PREPARED_ACTIONS)[number];
/**
 * The authenticated requester and the admission context observed when the request was prepared.
 * Evidence of what was true then, never a permission now: a caller re-admits the principal
 * against its current policy before submitting, and a record whose profiles have since been taken
 * away is refused there, not here.
 */
export declare const PreparedRequesterSchema: z.ZodObject<{
    principal: z.ZodString;
    binding: z.ZodString;
    profiles: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
/**
 * What a record states about the work, independently of the payload it carries. Every field is
 * cross-checked against the payload on restore, so a record and its payload can never disagree
 * about which repository, issue, job or revision is being authorized.
 */
export declare const PreparedBindingSchema: z.ZodObject<{
    ticket: z.ZodString;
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
    followUp: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, z.core.$strict>;
/**
 * One prepared control request, as a record any host can store. It carries the request and its
 * identity, and never an approval, a signature, a key or a credential.
 */
export declare const PreparedRequestSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-prepared/v1">;
    version: z.ZodLiteral<1>;
    requestId: z.ZodString;
    action: z.ZodEnum<{
        authorize: "authorize";
        cancel: "cancel";
        retry: "retry";
        revoke: "revoke";
    }>;
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    issue: z.ZodNumber;
    jobId: z.ZodString;
    payloadId: z.ZodString;
    payloadSchema: z.ZodEnum<{
        "comforge-dispatch-authorization/v1": "comforge-dispatch-authorization/v1";
        "comforge-dispatch-command/v1": "comforge-dispatch-command/v1";
    }>;
    payload: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    payloadDigest: z.ZodString;
    binding: z.ZodOptional<z.ZodObject<{
        ticket: z.ZodString;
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
        followUp: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    }, z.core.$strict>>;
    authorizationId: z.ZodOptional<z.ZodString>;
    requestedBy: z.ZodObject<{
        principal: z.ZodString;
        binding: z.ZodString;
        profiles: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
    preparedAt: z.ZodString;
    expiresAt: z.ZodString;
}, z.core.$strict>;
export type PreparedRequest = z.infer<typeof PreparedRequestSchema>;
/**
 * The exact bytes a record's digest covers: its own schema as a domain separator, then the
 * canonical JSON of the whole record. Domain separation keeps a record's digest from ever
 * colliding with an authorization's, a command's or a grant's, which are hashed the same way over
 * their own schema names.
 */
export declare function preparedBytes(record: PreparedRequest): Buffer;
/** SHA-256 of `preparedBytes`: the host's integrity check over what it stored. */
export declare function preparedDigestOf(record: PreparedRequest): string;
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
export declare function exportPrepared(input: ExportPreparedInput): {
    record: PreparedRequest;
    recordDigest: string;
};
export type RestoredPrepared = {
    ok: true;
    record: PreparedRequest;
    /** The payload's digest, re-derived here from the payload: what the owner must approve. */
    payloadDigest: string;
    recordDigest: string;
} | {
    ok: false;
    reason: PreparedRefusal;
    message: string;
};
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
export declare function restorePrepared(raw: unknown, options: RestorePreparedOptions): RestoredPrepared;
