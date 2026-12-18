import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

/**
 * Issue #175, owner revision 2 (R7): a payload sealed to one pinned recipient. X25519 key
 * agreement with a fresh ephemeral key, HKDF-SHA256 (salted with the ephemeral public key, its
 * info naming the scheme and the binding), AES-256-GCM with the binding as additional
 * authenticated data. Only the holder of the recipient's private key reads it, and only under the
 * exact binding it was sealed for: a payload moved to another request does not open.
 */

export const SEAL_ALG = "x25519-hkdf-sha256-aes-256-gcm";

export const SealedSchema = z
  .object({
    alg: z.literal(SEAL_ALG),
    recipientKeyId: z.string().regex(/^[0-9a-f]{16}$/),
    ephemeralPublicKey: z.string().regex(/^[A-Za-z0-9_-]{40,120}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    ciphertext: z.string().regex(/^[A-Za-z0-9_-]{22,24000}$/),
  })
  .strict();
export type Sealed = z.infer<typeof SealedSchema>;

/** The id of an X25519 public key: SHA-256 of its SPKI DER, first 16 hex digits. */
export function sealKeyId(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex").slice(0, 16);
}

/** A new recipient key pair (PEM), for a host or a dispatcher. */
export function generateSealKeys(): { publicKeyPem: string; privateKeyPem: string; keyId: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    publicKeyPem,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    keyId: sealKeyId(publicKeyPem),
  };
}

// The key binds the ephemeral key (salt), the recipient's key and the binding (info).
const keyFor = (shared: Buffer, ephemeral: Buffer, recipient: Buffer, binding: string) =>
  Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      ephemeral,
      Buffer.concat([Buffer.from(`comforge-seal/v1\n${binding}\n`, "utf8"), recipient]),
      32,
    ),
  );

export function seal(recipientPublicKeyPem: string, plaintext: string, binding: string): Sealed {
  const recipient = createPublicKey(recipientPublicKeyPem);
  if (recipient.asymmetricKeyType !== "x25519") throw new Error("the recipient key is not X25519");
  const eph = generateKeyPairSync("x25519");
  const ephemeral = eph.publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: recipient });
  const nonce = randomBytes(12);
  const recipientDer = recipient.export({ type: "spki", format: "der" }) as Buffer;
  const cipher = createCipheriv(
    "aes-256-gcm",
    keyFor(shared, ephemeral, recipientDer, binding),
    nonce,
  );
  cipher.setAAD(Buffer.from(binding, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    alg: SEAL_ALG,
    recipientKeyId: sealKeyId(recipientPublicKeyPem),
    ephemeralPublicKey: ephemeral.toString("base64url"),
    nonce: nonce.toString("base64url"),
    ciphertext: ct.toString("base64url"),
  };
}

export class SealError extends Error {
  readonly reason: "seal-malformed" | "seal-wrong-recipient" | "seal-undecryptable";
  constructor(reason: SealError["reason"], message: string) {
    super(message);
    this.name = "SealError";
    this.reason = reason;
  }
}

/** Opens a sealed payload with the recipient's private key, under the binding it must carry. */
export function openSeal(sealed: unknown, recipientPrivateKeyPem: string, binding: string): string {
  const s = SealedSchema.safeParse(sealed);
  if (!s.success) throw new SealError("seal-malformed", "not a sealed payload");
  const privateKey = createPrivateKey(recipientPrivateKeyPem);
  const publicPem = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
  if (sealKeyId(publicPem) !== s.data.recipientKeyId)
    throw new SealError("seal-wrong-recipient", "sealed for another recipient");
  try {
    const ephemeral = Buffer.from(s.data.ephemeralPublicKey, "base64url");
    const shared = diffieHellman({
      privateKey,
      publicKey: createPublicKey({ key: ephemeral, format: "der", type: "spki" }),
    });
    const all = Buffer.from(s.data.ciphertext, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(
        shared,
        ephemeral,
        createPublicKey(privateKey).export({ type: "spki", format: "der" }) as Buffer,
        binding,
      ),
      Buffer.from(s.data.nonce, "base64url"),
    );
    decipher.setAAD(Buffer.from(binding, "utf8"));
    decipher.setAuthTag(all.subarray(all.length - 16));
    return Buffer.concat([
      decipher.update(all.subarray(0, all.length - 16)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new SealError("seal-undecryptable", "the payload does not open under this binding");
  }
}
