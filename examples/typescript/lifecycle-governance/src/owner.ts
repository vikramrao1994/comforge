// The OWNER's side, shown in the same program only so the example is self-contained. In a real
// deployment this runs on the owner's machine: the private key never reaches the agent, the
// repository or the verifier. Here the key exists in memory for one run and is never written or
// printed. @comforge/core itself never creates keys or signs; it only verifies.
import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { type Grant, keyIdFor, type TrustedKey } from "@comforge/core";
import { grants } from "./governance.ts";

export interface Signer {
  privateKey: KeyObject;
  trusted: TrustedKey; // the public half: what verifiers are configured with
}

export function createSigner(label: string): Signer {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { privateKey, trusted: { keyId: keyIdFor(publicKeyPem), publicKeyPem, label } };
}

// #region sign
/** Sign the protocol's exact signing bytes; the envelope is what the owner hands over. */
export function signGrant(grant: Grant, signer: Signer) {
  return {
    grant,
    keyId: signer.trusted.keyId,
    signature: sign(null, grants.signingBytes(grant), signer.privateKey).toString("base64url"),
  };
}
// #endregion sign
