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
 * `published`: written, and a fresh read showed exactly what was authorized.
 * `publication-unverified`: written, but the read-back differed or was unavailable.
 * `publication-uncertain`: the write may or may not have happened: `reconcile` it, never
 * submit again blind.
 */
export type DispatchControlStage = "prepared" | "refused" | "approval-denied" | "published" | "publication-unverified" | "publication-uncertain";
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
export interface ControlModule {
    prepareAuthorization(value: unknown): {
        authorization: Record<string, unknown>;
        payloadDigest: string;
    };
    prepareCommand(value: unknown): {
        command: Record<string, unknown>;
        payloadDigest: string;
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
     * Step 2: only a payload `prepare` issued (to this principal, for this repository, within
     * the hour), unchanged. The owner approves its exact digest through the host; admission is
     * checked again after the approval; it is signed through the host's port, checked against
     * the dispatcher's keys, and published once as a marked comment on its own issue through
     * the host's writer. The answer is the publication, never an execution.
     */
    submit(principal: Principal, repositoryId: string, input: {
        payload: unknown;
        payloadDigest: unknown;
    }): Promise<DispatchControlResult>;
    /**
     * Settles a publication whose answer was lost (`publication-uncertain`) through the
     * writer's own reconciliation: reads only, nothing is sent. Never submit again blind.
     */
    reconcile(principal: Principal, repositoryId: string, operationId: string): Promise<{
        ok: false;
        reason: string;
        stage?: undefined;
        commentId?: undefined;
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
        ok: false;
        reason: string;
        repository?: undefined;
        issue?: undefined;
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
