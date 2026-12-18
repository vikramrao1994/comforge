import { z } from "zod";
/**
 * Issue #175, owner revision 2 (R7): a payload sealed to one pinned recipient. X25519 key
 * agreement with a fresh ephemeral key, HKDF-SHA256 (salted with the ephemeral public key, its
 * info naming the scheme and the binding), AES-256-GCM with the binding as additional
 * authenticated data. Only the holder of the recipient's private key reads it, and only under the
 * exact binding it was sealed for: a payload moved to another request does not open.
 */
export declare const SEAL_ALG = "x25519-hkdf-sha256-aes-256-gcm";
export declare const SealedSchema: z.ZodObject<{
    alg: z.ZodLiteral<"x25519-hkdf-sha256-aes-256-gcm">;
    recipientKeyId: z.ZodString;
    ephemeralPublicKey: z.ZodString;
    nonce: z.ZodString;
    ciphertext: z.ZodString;
}, z.core.$strict>;
export type Sealed = z.infer<typeof SealedSchema>;
/** The id of an X25519 public key: SHA-256 of its SPKI DER, first 16 hex digits. */
export declare function sealKeyId(publicKeyPem: string): string;
/** A new recipient key pair (PEM), for a host or a dispatcher. */
export declare function generateSealKeys(): {
    publicKeyPem: string;
    privateKeyPem: string;
    keyId: string;
};
export declare function seal(recipientPublicKeyPem: string, plaintext: string, binding: string): Sealed;
export declare class SealError extends Error {
    readonly reason: "seal-malformed" | "seal-wrong-recipient" | "seal-undecryptable";
    constructor(reason: SealError["reason"], message: string);
}
/** Opens a sealed payload with the recipient's private key, under the binding it must carry. */
export declare function openSeal(sealed: unknown, recipientPrivateKeyPem: string, binding: string): string;
