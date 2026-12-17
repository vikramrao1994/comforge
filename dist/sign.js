/**
 * `@comforge/dispatch/sign`: what the owner runs, on the owner's own machine, to sign a dispatch
 * authorization or command. Kept apart from the dispatcher's entry point: a dispatcher never signs
 * and never holds a private key. A host that keeps its key elsewhere signs through a
 * `SigningPort` (`@comforge/dispatch/control`) instead.
 */
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { keyIdFor } from "@comforge/core";
import { commandSigningBytes, prepareCommand, } from "./control.js";
export { AuthorizationSchema, signAuthorization, signingBytes, } from "./authorization.js";
export { CommandSchema, commandSigningBytes, } from "./control.js";
/** Signs a command with the owner's Ed25519 private key (PEM), on the owner's machine. */
export function signCommand(command, privateKeyPem) {
    const parsed = prepareCommand(command).command;
    const key = createPrivateKey(privateKeyPem);
    const publicKeyPem = createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
    return {
        command: parsed,
        keyId: keyIdFor(publicKeyPem),
        signature: sign(null, commandSigningBytes(parsed), key).toString("base64url"),
    };
}
