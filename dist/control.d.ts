import { Buffer } from "node:buffer";
import { z } from "zod";
import { type Authorization, type AuthorizationEnvelope, type TrustedKey } from "./authorization.ts";
import { type Reason } from "./model.ts";
/**
 * Remote dispatch control (0.3.0): the contracts an external host (a hosted control plane, an MCP
 * host) uses to hand the owner's decisions to a local dispatcher it can never reach directly.
 *
 * - An **authorization** (`comforge-dispatch-authorization/v1`) lets one exact job run.
 * - A **command** (`comforge-dispatch-command/v1`) acts on one job and the exact authorization it
 *   carries: `cancel` (stop it), `revoke` (withdraw the authorization: nothing more is launched or
 *   delivered under it), `retry` (one more try of a blocked or failed job, inside the launches the
 *   authorization still has; a retry never adds a launch).
 *
 * Both are signed with the owner's Ed25519 key over `<schema>\n<canonical JSON>`. The host may
 * sign through any signing port it owns (a hardware key, a KMS, a key on the owner's device):
 * this package never stores, receives or asks for a private key. Both travel as marked issue
 * comments, which are evidence and never trust: the dispatcher verifies every signature locally
 * against keys its owner pinned, binds it to the job as it reads it now, and spends its nonce
 * durably, so a comment cannot authorize, replay or redirect anything by being posted.
 */
export declare const COMMAND_ACTIONS: readonly ["cancel", "revoke", "retry"];
export type CommandAction = (typeof COMMAND_ACTIONS)[number];
/** A command acts soon or never: at most 24 hours. */
export declare const MAX_COMMAND_LIFETIME_MS: number;
export declare const CommandSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-command/v1">;
    commandId: z.ZodString;
    nonce: z.ZodString;
    action: z.ZodEnum<{
        cancel: "cancel";
        retry: "retry";
        revoke: "revoke";
    }>;
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    jobId: z.ZodString;
    authorizationId: z.ZodString;
    issue: z.ZodOptional<z.ZodNumber>;
    issuedAt: z.ZodString;
    expiresAt: z.ZodString;
}, z.core.$strict>;
export type Command = z.infer<typeof CommandSchema>;
export declare const CommandEnvelopeSchema: z.ZodObject<{
    command: z.ZodUnknown;
    keyId: z.ZodString;
    signature: z.ZodString;
}, z.core.$strict>;
export interface CommandEnvelope {
    command: Command;
    keyId: string;
    signature: string;
}
export declare const commandSigningBytes: (command: Command) => Buffer;
/** Verifies a command envelope's form, key, signature and lifetime. Binding to a job is the dispatcher's. */
export declare function verifyCommand(raw: unknown, trusted: readonly TrustedKey[], now: Date, options?: {
    /**
     * Cancel and revoke only narrow what may happen: verified (signature, key, form) whenever
     * they are read, never refused for being late or early. A late revoke still revokes.
     */
    timelessNarrowing?: boolean;
}): {
    command: Command;
    keyId: string;
    envelopeDigest: string;
};
/** Where a repository's dispatch keys came from. */
export type KeySource = "lifecycle" | "pinned" | "pinned+lifecycle" | "none";
/**
 * The keys a signed authorization or command of one repository is verified against.
 *
 * - No pinned keys (`signers` absent from the repository's dispatch entry): the owner-grant keys
 *   of the repository's committed configuration, as before 0.3.0; none in operator mode.
 * - Pinned keys: exactly those the dispatcher's owner pinned in the local configuration; the
 *   lifecycle's keys too only with an explicit `lifecycleKeys: true`. Lifecycle authority is
 *   never inherited silently, and nothing a repository, issue, artifact or agent says adds a key.
 *
 * A key id that names two different public keys is ambiguous: every key is refused (fail
 * closed). A revoked key id is dropped wherever it came from.
 */
export declare function resolveDispatchKeys(input: {
    pinned: readonly TrustedKey[] | null;
    lifecycleKeys: boolean;
    lifecycle: readonly TrustedKey[];
    revokedKeys: readonly string[];
}): {
    keys: TrustedKey[];
    source: KeySource;
    ambiguous: boolean;
};
export declare const COMMAND_MARKER = "comforge-dispatch-command:v1";
/** The idempotency marker of a published control comment: one comment per envelope. */
export declare const CONTROL_OPERATION_MARKER = "comforge-dispatch-control-op v1";
/**
 * A control comment's operation id: the same envelope published twice is one operation, so a host
 * that lost the answer of its write can find its comment instead of posting another.
 */
export declare function controlOperationId(envelope: unknown): string;
/** Envelopes read from one comment, at most (a comment is 64 KiB, an envelope up to 8 KiB). */
export declare const MAX_ENVELOPES_PER_COMMENT = 16;
/**
 * The comment body that carries a signed authorization or command: a fixed description, the one
 * envelope, and the operation marker. Nothing else, and nothing a caller supplies: every word in
 * it is either fixed text or part of what the owner signed. Only the fenced JSON after the marker
 * is read, and only as a claim to verify. No private data: identifiers, a key id and a signature.
 */
export declare function controlComment(envelope: AuthorizationEnvelope | CommandEnvelope): {
    body: string;
    operationId: string;
};
/** Command envelopes in a comment body: candidates for `verifyCommand`, nothing more. */
export declare function commandsInComment(body: string): unknown[];
/** The operation id a control comment declares, when it has one. */
export declare function controlOperationOf(body: string): string | null;
/**
 * A signer the host owns. The key never leaves it: it is handed the exact bytes to sign and
 * returns an Ed25519 signature. `keyId` is the key's Comforge id (`keyIdFor` of its public key).
 */
export interface SigningPort {
    readonly keyId: string;
    sign(bytes: Uint8Array): Promise<Uint8Array>;
}
/**
 * An unsigned authorization, validated: what a host shows the owner before asking to sign.
 * `payloadDigest` is the SHA-256 of the exact bytes that are signed: the digest the owner
 * approves. (An envelope's `envelopeDigest`, the dispatcher's replay identity, is another hash.)
 */
export declare function prepareAuthorization(value: unknown): {
    authorization: Authorization;
    signingBytes: Uint8Array;
    payloadDigest: string;
};
/** An unsigned command, validated. */
export declare function prepareCommand(value: unknown): {
    command: Command;
    signingBytes: Uint8Array;
    payloadDigest: string;
};
/**
 * Signs through the host's port and checks the result against the public key the host says the
 * port holds, so a wrong key or a broken signer is caught before anything is published.
 */
export declare function signThrough<T extends Authorization | Command>(value: T, port: SigningPort, publicKeyPem: string): Promise<T extends Authorization ? AuthorizationEnvelope : CommandEnvelope>;
/**
 * Validates a signed envelope exactly as a dispatcher would (form, key, signature, lifetime),
 * without binding it to a job: what a host checks before publishing, and what an inspection
 * tool reports. Returns typed refusals, never key material.
 */
export declare function validateEnvelope(raw: unknown, trusted: readonly TrustedKey[], now: Date): {
    ok: true;
    type: "authorization" | "command";
    id: string;
    keyId: string;
    /** The dispatcher's replay identity of the whole envelope. */
    envelopeDigest: string;
    /** SHA-256 of the signed bytes: the digest an owner approved (`prepare*`'s `payloadDigest`). */
    payloadDigest: string;
} | {
    ok: false;
    reason: Reason;
    message: string;
};
