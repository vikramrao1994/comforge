/**
 * `@comforge/dispatch/sign`: what the owner runs, on the owner's own machine, to sign a dispatch
 * authorization. Kept apart from the dispatcher's entry point: a dispatcher never signs and never
 * holds a private key.
 */
export {
  type Authorization,
  type AuthorizationEnvelope,
  AuthorizationSchema,
  signAuthorization,
  signingBytes,
} from "./authorization.ts";
