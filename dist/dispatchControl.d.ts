import type { GitHubWriter } from "@comforge/github";
import { z } from "zod";
import type { Principal } from "./contracts.ts";
import type { KnowledgeRepository } from "./host.ts";
/** The control actions: an execution authorization, and the three commands on one job. */
export declare const DISPATCH_CONTROL_ACTIONS: readonly ["authorize", "cancel", "revoke", "retry"];
export type DispatchControlAction = (typeof DISPATCH_CONTROL_ACTIONS)[number];
/** The profile a principal needs to ask for a control action (inspection needs none). */
export declare const DISPATCH_CONTROL_PROFILE: "publisher";
interface TrustedKey {
    keyId: string;
    publicKeyPem: string;
}
/**
 * A repository this host serves control for: its allowlisted id (what callers name), its GitHub
 * name and its numeric id. Both identities go into what the owner signs; a caller supplies none.
 */
export interface ControlRepository extends KnowledgeRepository {
    repositoryId: number;
}
/** A signer the host owns (`SigningPort` of `@comforge/dispatch/control`): the key never leaves it. */
export interface DispatchSigner {
    readonly keyId: string;
    /** The signer's public key: checked against the signature before anything is published. */
    readonly publicKeyPem: string;
    sign(bytes: Uint8Array): Promise<Uint8Array>;
}
/** What the host's owner is asked to approve: the exact payload and its digest, and who asked. */
export interface ApprovalRequest {
    repository: ControlRepository;
    /** The authenticated principal that asked (a person's session, or a model acting for one). */
    requestedBy: Principal;
    action: DispatchControlAction;
    /** The issue the signed comment is published on. */
    issue: number;
    /** The unsigned authorization or command, exactly as it will be signed. */
    payload: Record<string, unknown>;
    /** SHA-256 of the exact bytes that will be signed. */
    payloadDigest: string;
}
/**
 * The host's side. Every hook is host code: no tool input reaches it except as the typed,
 * validated request it is handed. A hook that throws is a typed refusal, never a raw error.
 */
export interface DispatchControlHost {
    /** The repositories served: a call naming any other id is refused. */
    repositories: readonly ControlRepository[];
    /**
     * Per call, for every call (and again after an approval): may this principal ask for this
     * action on this repository? Tool visibility is never the check. Return false to refuse.
     */
    admit(input: {
        repository: ControlRepository;
        principal: Principal;
        action: DispatchControlAction | "inspect";
    }): boolean | Promise<boolean>;
    /**
     * The owner's explicit approval, through the host's own channel (a confirmation on the
     * owner's device, a signed-in session that is not the requester's). It returns the digest it
     * approved and who approved it; an approver who is the requester is refused. A model's tool
     * call can never answer it.
     */
    approve(request: ApprovalRequest): Promise<{
        approved: true;
        payloadDigest: string;
        approvedBy: string;
    } | {
        approved: false;
        reason: string;
    }>;
    /** The signer for this repository, or null when there is none (nothing is signed). */
    signer(repository: ControlRepository): DispatchSigner | null | Promise<DispatchSigner | null>;
    /**
     * The keys the repository's dispatcher accepts: its `signers.keys` minus its `revokedKeys`
     * (and its owner-grant keys only if it sets `lifecycleKeys`). A signature they do not verify is
     * never published. This is the host's copy: keep it in step with the dispatcher's.
     */
    pinnedKeys(repository: ControlRepository): readonly TrustedKey[] | Promise<readonly TrustedKey[]>;
    /**
     * The host's `@comforge/github` writer for this repository, with `issues:comment` and the
     * host's own authorization of each exact descriptor: the existing idempotent publication
     * machinery (operation ledger, reconciliation of an uncertain write), never a raw comment.
     */
    writer(repository: ControlRepository): GitHubWriter | Promise<GitHubWriter>;
    /** Comment bodies of an issue, read through the host's credential (for `inspect`). */
    comments(repository: ControlRepository, issue: number): Promise<readonly {
        commentId: number;
        body: string;
    }[]>;
    /**
     * Optional (0.20.0): the host's own durable storage for prepared requests, so an approval
     * survives a restart. Without it, control is ephemeral: a prepared request lives in this
     * process only and is lost when it stops, which is the default and stays safe.
     */
    prepared?(repository: ControlRepository): PreparedStore | null | Promise<PreparedStore | null>;
    /** Optional clock (tests). */
    now?(): number;
}
/**
 * What a caller may ask for: identifiers and bounded choices, never a key, a path, a URL, a
 * repository identity (the host's binding gives it) or free text that lands in the comment.
 */
export declare const DispatchControlRequestSchema: z.ZodUnion<readonly [z.ZodObject<{
    action: z.ZodLiteral<"authorize">;
    issue: z.ZodNumber;
    jobId: z.ZodString;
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
    hours: z.ZodDefault<z.ZodNumber>;
    inputs: z.ZodOptional<z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>>>;
    secrets: z.ZodOptional<z.ZodObject<{
        scope: z.ZodString;
        names: z.ZodArray<z.ZodString>;
        verify: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    policy: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    prepared: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    followUp: z.ZodOptional<z.ZodObject<{
        ci: z.ZodBoolean;
        reviews: z.ZodBoolean;
        rounds: z.ZodNumber;
        launches: z.ZodNumber;
        expiresAt: z.ZodString;
        reviewers: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodEnum<{
        cancel: "cancel";
        retry: "retry";
        revoke: "revoke";
    }>;
    issue: z.ZodNumber;
    jobId: z.ZodString;
    authorizationId: z.ZodString;
    hours: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>]>;
export type DispatchControlRequest = z.input<typeof DispatchControlRequestSchema>;
/**
 * The stages a control request goes through. None of them is "launched".
 * `prepared`: validated and pending the owner's approval, in this process (and, when the host
 * stores it, durably).
 * `restored`: a record the host persisted, read back and verified; still pending approval.
 * `expired`: the preparation outlived its own expiry. Never refreshed: prepare again.
 * `stale`: a persisted record this build will not read as the request it claims to be — another
 * schema or version, a digest that does not match its bytes, a payload that does not hash to the
 * digest the record states, or another repository, issue or principal.
 * `claimed`: another process (or another host) holds this prepared request. Not submitted again.
 * `published`: written, and a fresh read showed exactly what was authorized.
 * `publication-unverified`: written, but the read-back differed or was unavailable.
 * `publication-uncertain`: the write may or may not have happened: `reconcile` it, never
 * submit again blind.
 */
export type DispatchControlStage = "prepared" | "restored" | "refused" | "approval-denied" | "expired" | "stale" | "claimed" | "published" | "publication-unverified" | "publication-uncertain";
export interface DispatchControlResult {
    stage: DispatchControlStage;
    action: DispatchControlAction;
    /** The binding id the call named. */
    repository: string;
    jobId: string;
    /** The issue the comment is (to be) published on. */
    issue: number | null;
    /** The authorization's or command's id. */
    id: string | null;
    /** SHA-256 of the exact bytes that are (to be) signed: what the owner approves. */
    payloadDigest: string | null;
    /** Present once prepared: what `submit` takes back, unchanged. */
    payload?: Record<string, unknown>;
    /**
     * Present once prepared, and again once restored: the portable record of this exact request and
     * the digest of its bytes. A host that persists the pair may read it back after a restart and
     * hand it to `submit`; a host that does not may ignore it and keep passing `payload` instead.
     * It carries no approval, no signature and no credential.
     */
    prepared?: {
        /** The durable identity of this preparation: one record, one approval, one submit. */
        requestId: string;
        record: Record<string, unknown>;
        recordDigest: string;
        /** When the preparation stops being submittable, for the host's own retention. */
        expiresAt: string;
        /** Whether the host's own store holds it; false when control is in-process only. */
        stored: boolean;
    };
    reason?: string;
    /** For an invalid request: the failing fields, as `path: message`. */
    issues?: string[];
    /** The published comment and its idempotency key, once a write was attempted. */
    publication?: {
        operationId: string;
        commentId: number | null;
        replayed: boolean;
    };
    /** Always: this service never observes the dispatcher. Read its events for acceptance. */
    dispatcher: "not-observed";
}
/** A prepared request exactly as a host stored it, read back after a restart. */
export interface StoredPreparedRequest {
    /** The record's bytes as JSON. Untrusted on the way back in: verified before anything uses it. */
    record: Record<string, unknown>;
    /** The digest the host stored beside it, checked against the record's own bytes. */
    recordDigest: string;
}
/**
 * Durable storage for prepared requests, owned by the host (0.20.0). Optional: without it a
 * prepared request lives in this process only, exactly as before, and a restart loses every
 * pending approval. With it, the host may read a record back after a restart and submit it
 * through the same admission, approval, signing and publication path as a request prepared in the
 * same process — no second copy of those rules, and nothing here signs or approves anything.
 *
 * What the library guarantees: a record is validated as untrusted input every time it is read
 * (schema and version, its own digest, the payload's digest re-derived from the payload, the
 * record and payload agreeing about repository, issue, job and revision, and the expiry), the
 * exact approved bytes are preserved, and nothing is renewed, re-identified or implicitly signed.
 *
 * What the host must guarantee, because no library can:
 *
 *   - **Authenticity**: records live where only the host writes them (its own authenticated row,
 *     its own trusted store). A record that arrived in a request body is not a prepared request;
 *     its digest says only that its own bytes are self-consistent.
 *   - **Durable compare-and-set**: `claim` is a transaction. It returns true at most once per
 *     record, across processes and across hosts; a false answer means something else holds it.
 *     This is the only thing standing between two hosts and publishing one authorization twice.
 *   - **Retention**: `forget` a record once it is published, refused or expired.
 *   - **No secrets**: a record holds none, and none may be added. It is written to disk.
 *
 * No exactly-once claim is made about anything outside the store: a publication whose answer was
 * lost is settled by `reconcile`, which reads GitHub, and never by submitting again.
 */
export interface PreparedStore {
    /** Writes one record durably before `prepare` answers. A throw is a typed refusal. */
    put(entry: {
        requestId: string;
        recordDigest: string;
        /** When the record stops being submittable, for the host's own retention. */
        expiresAt: string;
        record: Record<string, unknown>;
    }): Promise<void>;
    /** Reads one back by its request id, or null when the host holds none. */
    get(requestId: string): Promise<StoredPreparedRequest | null>;
    /** Durable compare-and-set: true exactly once per record, false when something else has it. */
    claim(requestId: string): Promise<boolean>;
    /** Drops a record the host no longer needs. */
    forget(requestId: string): Promise<void>;
}
export interface ControlModule {
    prepareAuthorization(value: unknown): {
        authorization: Record<string, unknown>;
        payloadDigest: string;
    };
    prepareCommand(value: unknown): {
        command: Record<string, unknown>;
        payloadDigest: string;
    };
    exportPrepared(input: {
        requestId: string;
        action: DispatchControlAction;
        payload: Record<string, unknown>;
        requestedBy: {
            principal: string;
            binding: string;
            profiles: readonly string[];
        };
        preparedAt: string;
        expiresAt: string;
    }): {
        record: Record<string, unknown>;
        recordDigest: string;
    };
    restorePrepared(raw: unknown, options: {
        now: Date;
        recordDigest?: string;
        expect?: {
            repository?: string;
            repositoryId?: number;
            binding?: string;
            principal?: string;
            requestId?: string;
            issue?: number;
        };
    }): {
        ok: true;
        record: {
            requestId: string;
            action: DispatchControlAction;
            repository: string;
            repositoryId: number;
            issue: number;
            jobId: string;
            payloadId: string;
            payload: Record<string, unknown>;
            expiresAt: string;
        };
        payloadDigest: string;
        recordDigest: string;
    } | {
        ok: false;
        reason: string;
        message: string;
    };
    signThrough(value: unknown, port: unknown, publicKeyPem: string): Promise<unknown>;
    controlComment(envelope: unknown): {
        body: string;
        operationId: string;
    };
    validateEnvelope(raw: unknown, trusted: readonly TrustedKey[], now: Date): {
        ok: true;
        type: string;
        id: string;
        keyId: string;
        envelopeDigest: string;
        payloadDigest: string;
    } | {
        ok: false;
        reason: string;
        message: string;
    };
    envelopesInComment(body: string): unknown[];
    commandsInComment(body: string): unknown[];
    envelopeDigestOf(envelope: unknown): string;
    SCHEMAS: {
        authorization: string;
        command: string;
    };
}
/**
 * The control service a host composes, or null when `@comforge/dispatch` (0.3.0 or later) is
 * not installed. A broken install of it throws.
 */
export declare function createDispatchControl(host: DispatchControlHost): Promise<{
    /**
     * Step 1: validate a request and return the exact payload and its digest, to show the
     * owner. Signs nothing, publishes nothing. The payload is remembered for an hour, for this
     * principal only: `submit` accepts nothing else.
     */
    prepare(principal: Principal, repositoryId: string, input: unknown): Promise<DispatchControlResult>;
    /**
     * Step 1b, after a restart: one record the host persisted, read back and verified. Reads
     * only — it approves nothing, signs nothing, claims nothing, renews nothing and starts
     * nothing, so a host may call it for every record it holds at startup with no effect.
     *
     * `requestId` reads through the host's own store; `record` verifies a pair the host already
     * holds. The answer is `restored` with the exact payload and digest the owner must approve,
     * or `expired`, `stale` or `refused`. The record is untrusted input either way: its digest is
     * checked against its bytes, its payload against the digest it states, and its identity
     * against this repository, this binding and this principal.
     */
    restore(principal: Principal, repositoryId: string, input: {
        requestId?: unknown;
        record?: unknown;
        recordDigest?: unknown;
    }): Promise<DispatchControlResult>;
    /**
     * Step 2: only a payload this service prepared, unchanged, in one of two ways.
     *
     * - `{ payload, payloadDigest }`: a payload `prepare` issued in this process, to this
     *   principal, for this repository, within the hour. The ephemeral default, unchanged.
     * - `{ requestId }` or `{ record, recordDigest }`: the portable record of that same
     *   preparation, which a host persisted and read back after a restart. The record is treated
     *   as untrusted input (its digest against its bytes, its payload against the digest it
     *   states, its identity against this repository, binding and principal), and when the host
     *   has a store, it is claimed durably — exactly once — before the owner is asked.
     *
     * Either way, everything after this point is identical and nothing is skipped: current
     * admission, the owner's explicit approval of the exact digest by somebody who is not the
     * requester, admission again after that approval, the host's signer, the dispatcher's pinned
     * keys, and one idempotent publication through the host's writer. A record restores a
     * request, never an approval. The answer is the publication, never an execution.
     */
    submit(principal: Principal, repositoryId: string, input: {
        payload?: unknown;
        payloadDigest?: unknown;
        requestId?: unknown;
        record?: unknown;
        recordDigest?: unknown;
    }): Promise<DispatchControlResult>;
    /**
     * Settles a publication whose answer was lost (`publication-uncertain`) through the
     * writer's own reconciliation: reads only, nothing is sent. Never submit again blind.
     */
    reconcile(principal: Principal, repositoryId: string, operationId: string): Promise<{
        commentId?: undefined;
        ok: false;
        reason: string;
        stage?: undefined;
        dispatcher?: undefined;
    } | {
        reason?: undefined;
        ok: true;
        stage: DispatchControlStage;
        commentId: number | null;
        dispatcher: "not-observed";
    }>;
    /**
     * Read-only: the signed authorizations and commands on an issue, newest kept, each validated
     * against the host's copy of the dispatcher's keys and bound (or not) to this repository and
     * issue. Identifiers and verdicts only: no signature, no key material. Whether the dispatcher
     * accepted, used or refused one is in its own events, not here.
     */
    inspect(principal: Principal, repositoryId: string, issue: number): Promise<{
        issue?: undefined;
        ok: false;
        reason: string;
        repository?: undefined;
        envelopes?: undefined;
        truncated?: undefined;
        malformed?: undefined;
        note?: undefined;
    } | {
        reason?: undefined;
        ok: true;
        repository: string;
        issue: number;
        envelopes: {
            commentId: number;
            type: "authorization" | "command";
            id: string | null;
            valid: boolean;
            reason: string | null;
            bound: boolean;
            jobId: string | null;
            action: string | null;
            expiresAt: string | null;
            envelopeDigest: string | null;
            payloadDigest: string | null;
        }[];
        truncated: boolean;
        malformed: number;
        note: string;
    }>;
} | null>;
export type DispatchControl = NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
export {};
