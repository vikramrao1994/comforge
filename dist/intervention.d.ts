import { z } from "zod";
import { type Sealed } from "./seal.ts";
/**
 * 0.4.0 (issue #175 revision, R3): portable human intervention, as a checkpoint and an answer.
 *
 * None of the built-in clients can pause a headless run and resume it with an answer that can be
 * verified here, so the contract does not assume one. An agent that needs a decision or a
 * permission ends its run `blocked` with a typed request (`question` or `permission`) in its
 * outcome. The dispatcher keeps the request, bound to the job, its specification digest, the
 * checkout's head and the attempt, with an expiry. An answer comes from the owner: locally
 * (`dispatch answer`, when local authorization is allowed) or as an owner-signed envelope (a
 * file, or an issue comment a host published). It is verified, bound to exactly that request,
 * used once, and only then continued as a new launch, and only if the job's grant still has a
 * launch left, is unexpired and unrevoked. An answer grants nothing: no tool, command, MCP
 * server, launch or delivery. A permission request is answered with words; the policy that
 * decides what the agent may run is the operator's configuration, unchanged by any answer.
 *
 * The request's text and the answer's text are untrusted data to the agent and to every reader.
 */
export declare const ANSWER_SCHEMA = "comforge-dispatch-answer/v1";
export declare const ANSWER_MARKER = "comforge-dispatch-answer:v1";
/** How long a request waits for its answer, and the longest an answer envelope may live. */
export declare const REQUEST_TTL_MS: number;
export declare const MAX_ANSWER_LIFETIME_MS: number;
export declare const INTERVENTION_KINDS: readonly ["question", "permission"];
export type InterventionKind = (typeof INTERVENTION_KINDS)[number];
/** Why an answer was not applied (closed codes). */
export declare const ANSWER_REFUSALS: readonly ["answer-malformed", "answer-untrusted", "answer-unknown-request", "answer-mismatch", "answer-expired", "answer-replayed", "answer-not-awaiting", "answer-cancelled", "answer-local-disabled", 
/** A signed answer where signed authorization is off (`authorization.signed`). */
"answer-signed-disabled", 
/** A sealed answer this dispatcher cannot open (no answer key, or another one). */
"answer-sealed-unreadable"];
export type AnswerRefusalReason = (typeof ANSWER_REFUSALS)[number];
export declare class AnswerRefusal extends Error {
    readonly reason: AnswerRefusalReason;
    readonly detail: Record<string, string | number | boolean | null>;
    constructor(reason: AnswerRefusalReason, message: string, detail?: Record<string, string | number | boolean | null>);
}
/** The request an agent puts in its `blocked` outcome. */
export declare const InterventionRequestInputSchema: z.ZodObject<{
    kind: z.ZodEnum<{
        permission: "permission";
        question: "question";
    }>;
    text: z.ZodString;
    options: z.ZodOptional<z.ZodArray<z.ZodString>>;
    capability: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type InterventionRequestInput = z.infer<typeof InterventionRequestInputSchema>;
/** Control characters out (line breaks kept), credentials masked, bounded. */
export declare function sanitizeText(text: string, max: number): string;
/** A request's id: stable for one attempt's one request. */
export declare function requestIdFor(jobId: string, attemptId: string, kind: string, text: string): string;
export declare const RequestId: z.ZodString;
export declare const AnswerSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-answer/v1">;
    answerId: z.ZodString;
    nonce: z.ZodString;
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    jobId: z.ZodString;
    issue: z.ZodNumber;
    specDigest: z.ZodString;
    requestId: z.ZodString;
    head: z.ZodString;
    text: z.ZodOptional<z.ZodString>;
    sealedText: z.ZodOptional<z.ZodObject<{
        alg: z.ZodLiteral<"x25519-hkdf-sha256-aes-256-gcm">;
        recipientKeyId: z.ZodString;
        ephemeralPublicKey: z.ZodString;
        nonce: z.ZodString;
        ciphertext: z.ZodString;
    }, z.core.$strict>>;
    issuedAt: z.ZodString;
    expiresAt: z.ZodString;
}, z.core.$strict>;
/** What a sealed answer's seal binds: the request it answers and the answer's own id. */
export declare function answerBinding(a: {
    repositoryId: number | string;
    jobId: string;
    requestId: string;
    head: string;
    answerId: string;
}): string;
/**
 * For a host (revision 2, R7): the answer's text sealed to the dispatcher's own answer key
 * (`doctor` names it), so the answer never sits in a comment in plain text.
 */
export declare function sealAnswerText(dispatcherPublicKeyPem: string, text: string, answer: Parameters<typeof answerBinding>[0]): Sealed;
export type Answer = z.infer<typeof AnswerSchema>;
export declare const AnswerEnvelopeSchema: z.ZodObject<{
    answer: z.ZodUnknown;
    keyId: z.ZodString;
    signature: z.ZodString;
}, z.core.$strict>;
export interface AnswerEnvelope {
    answer: Answer;
    keyId: string;
    signature: string;
}
export declare const answerSigningBytes: (a: Answer) => Buffer;
/** A host prepares an answer: validated, with the exact bytes its signer signs. */
export declare function prepareAnswer(input: unknown): {
    answer: Answer;
    signingBytes: Uint8Array;
};
/** Signs through a host's own signer; the result is checked against its public key. */
export declare function signAnswerThrough(answer: Answer, port: {
    keyId: string;
    sign(bytes: Uint8Array): Promise<Uint8Array> | Uint8Array;
}, publicKeyPem: string): Promise<AnswerEnvelope>;
/** Form, key, signature and lifetime: binding to a request is the dispatcher's. */
export declare function verifyAnswer(raw: unknown, trusted: readonly {
    keyId: string;
    publicKeyPem: string;
}[], now: Date): {
    answer: Answer;
    keyId: string;
};
/** The issue comment a host publishes for an answer: the envelope, and nothing it says is authority. */
export declare function answerComment(envelope: AnswerEnvelope): {
    body: string;
};
/** Answer envelopes in a comment body: candidates for `verifyAnswer`, nothing more. */
export declare function answersInComment(body: string): unknown[];
/** The answer's digest: what the journal records instead of its text. */
export declare const answerDigest: (text: string) => string;
/**
 * A request's detail (its sanitized text, options and capability), sealed to one host's pinned
 * recipient key and sent only to a webhook target that names that key. Everything else that
 * leaves the dispatcher about a request (events, the feed) carries its id, kind and state only.
 * The seal's binding is the request's exact identity, so a detail cannot be moved to another
 * request, job, repository, head or expiry; the event id is derived from the request and the
 * recipient, so a repeat is a duplicate.
 */
export declare const INTERVENTION_DETAIL_EVENT_TYPE = "io.comforge.dispatch.intervention.detail.v1";
export interface InterventionDetailEvent {
    specversion: "1.0";
    id: string;
    source: string;
    type: typeof INTERVENTION_DETAIL_EVENT_TYPE;
    subject: string;
    time: string;
    datacontenttype: "application/json";
    data: {
        schemaVersion: 1;
        repositoryId: string;
        repository: string;
        jobId: string;
        requestId: string;
        kind: InterventionKind;
        specDigest: string;
        head: string;
        attempt: number;
        expiresAt: string;
        sealed: Sealed;
        /**
         * Issue #181 (9): the dispatcher's Ed25519 signature over the detail (its id, every identity
         * the seal binds, the attempt and the sealed bytes), when the operator configured a signing
         * key. A host that pins the dispatcher's public key refuses a detail without it.
         */
        signature?: DetailSignature;
    };
}
export declare const DETAIL_SIGNATURE_ALG = "ed25519";
export declare const DetailSignatureSchema: z.ZodObject<{
    alg: z.ZodLiteral<"ed25519">;
    keyId: z.ZodString;
    value: z.ZodString;
}, z.core.$strict>;
export type DetailSignature = z.infer<typeof DetailSignatureSchema>;
/** The id of a dispatcher's detail-signing public key: SHA-256 of its SPKI DER, 16 hex digits. */
export declare function detailSigningKeyId(publicKeyPem: string): string;
/**
 * Issue #181 (9): a new Ed25519 key pair for a dispatcher to sign intervention details with. The
 * private key stays with the dispatcher (a file outside every checkout, readable by its user
 * only); a host pins the public key.
 */
export declare function generateDetailSigningKeys(): {
    publicKeyPem: string;
    privateKeyPem: string;
    keyId: string;
};
/** What the seal binds: every identity the detail belongs to. */
export declare function interventionBinding(d: {
    repositoryId: string | number;
    jobId: string;
    requestId: string;
    kind: string;
    specDigest: string;
    head: string;
    expiresAt: string;
}): string;
export declare function interventionDetailEvent(r: {
    requestId: string;
    kind: InterventionKind;
    text: string;
    options: readonly string[];
    capability: string | null;
    attempt: number;
    specDigest: string;
    head: string;
    createdAt: string;
    expiresAt: string;
}, context: {
    repositoryId: number;
    repository: string;
    jobId: string;
}, recipient: {
    publicKeyPem: string;
}, 
/** Issue #181 (9): the dispatcher's Ed25519 signing key; absent: the detail is not signed. */
signer?: {
    privateKeyPem: string;
}): InterventionDetailEvent;
export declare const detailEventKey: (e: Pick<InterventionDetailEvent, "time" | "id">) => string;
/** A detail event as the contract allows it (shape, subject, source, id); never opened here. */
export declare function parseInterventionDetailEvent(raw: unknown): {
    ok: true;
    event: InterventionDetailEvent;
} | {
    ok: false;
    field: string;
};
/** Why a host could not read a request's detail (closed codes). */
export type DetailRefusal = "detail-malformed" | "detail-mismatch" | "detail-expired" | "detail-wrong-recipient" | "detail-undecryptable"
/** Issue #181 (9): the host pins dispatcher keys and the detail carries no signature. */
 | "detail-unsigned"
/** Issue #181 (9): signed by no pinned dispatcher key, or the signature does not verify. */
 | "detail-signature-invalid";
/**
 * The host's side: checks a detail event against the request it expects (repository, job,
 * request, and the head when it knows it), refuses an expired one, opens the seal with its own
 * private key under the exact binding, and returns the request's text as untrusted, bounded,
 * sanitized data. Never an instruction.
 *
 * `expect.head` is the head the request was made at: `JobSummary.intervention.head`, or the
 * `head` of the note that announced the request (issue #181 (8)). It is not `JobSummary.head`,
 * which moves only when the job is verified, so a request made after the agent's first commit
 * would never match it.
 *
 * Issue #181 (9): the seal makes a detail confidential to the host, not authentic: anyone who
 * holds the webhook secret can seal a well-formed detail. Pass the dispatcher's pinned public
 * key(s) as `trust.dispatcherKeys` and a detail opens only when one of them signed it; without
 * `trust`, a signature is not checked (the behaviour before), and the detail's text is to be
 * shown as not authenticated.
 */
export declare function openInterventionDetail(raw: unknown, recipientPrivateKeyPem: string, 
/** From the host's own job record: every field is compared (review of revision 2). */
expect: {
    repositoryId: number | string;
    jobId: string;
    requestId: string;
    head: string;
    specDigest: string;
}, now: number, trust?: {
    dispatcherKeys: readonly string[];
}): {
    ok: true;
    detail: {
        requestId: string;
        kind: InterventionKind;
        text: string;
        options: string[];
        capability: string | null;
        head: string;
        expiresAt: string;
        untrusted: true;
        authenticated: boolean;
    };
} | {
    ok: false;
    reason: DetailRefusal;
};
