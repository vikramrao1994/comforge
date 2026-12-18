import { createPrivateKey, createPublicKey } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { detailSigningKeyId } from "./intervention.ts";

/**
 * Issue #181 (9): the dispatcher's intervention-detail signing key, read from the operator's
 * file. Refused, never used, when it is not a regular file of this user's alone, lies inside a
 * checkout an agent writes, is not an Ed25519 private key, or is one of the owner's pinned
 * signing keys (separate authorities stay separate). The key never leaves this process.
 */
export type DetailSignerProblem =
  | "unreadable"
  | "not-a-file"
  | "permissions"
  | "inside-checkout"
  | "not-ed25519"
  | "owner-key";

export function loadDetailSigner(
  file: string,
  options: {
    /** Checkouts an agent writes (the primary and governed ones). */
    forbiddenRoots: readonly string[];
    /** The owner's pinned signing keys (PEM): the dispatcher's key must not be one of them. */
    ownerKeys: readonly string[];
  },
):
  | { ok: true; privateKeyPem: string; keyId: string }
  | { ok: false; problem: DetailSignerProblem } {
  let real: string;
  try {
    const st = lstatSync(file);
    if (!st.isFile()) return { ok: false, problem: "not-a-file" };
    if (process.platform !== "win32" && (st.mode & 0o077) !== 0)
      return { ok: false, problem: "permissions" };
    real = realpathSync(file);
  } catch {
    return { ok: false, problem: "unreadable" };
  }
  for (const root of options.forbiddenRoots) {
    let r = root;
    try {
      r = realpathSync(root);
    } catch {
      // A checkout that does not exist yet still names where one will be.
    }
    const rel = path.relative(r, real);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
      return { ok: false, problem: "inside-checkout" };
  }
  let privateKeyPem: string;
  let publicDer: Buffer;
  try {
    privateKeyPem = readFileSync(real, "utf8");
    const key = createPrivateKey(privateKeyPem);
    if (key.asymmetricKeyType !== "ed25519") return { ok: false, problem: "not-ed25519" };
    publicDer = createPublicKey(key).export({ type: "spki", format: "der" }) as Buffer;
  } catch {
    return { ok: false, problem: "unreadable" };
  }
  for (const pem of options.ownerKeys) {
    try {
      const der = createPublicKey(pem).export({ type: "spki", format: "der" }) as Buffer;
      if (der.equals(publicDer)) return { ok: false, problem: "owner-key" };
    } catch {
      // A pinned key that does not parse is not this one.
    }
  }
  const publicKeyPem = createPublicKey(privateKeyPem)
    .export({ type: "spki", format: "pem" })
    .toString();
  return { ok: true, privateKeyPem, keyId: detailSigningKeyId(publicKeyPem) };
}
