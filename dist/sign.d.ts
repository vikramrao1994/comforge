import { type Command, type CommandEnvelope } from "./control.ts";
export { type Authorization, type AuthorizationEnvelope, AuthorizationSchema, signAuthorization, signingBytes, } from "./authorization.ts";
export { type Command, type CommandEnvelope, CommandSchema, commandSigningBytes, } from "./control.ts";
/** Signs a command with the owner's Ed25519 private key (PEM), on the owner's machine. */
export declare function signCommand(command: Command, privateKeyPem: string): CommandEnvelope;
