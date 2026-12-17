/**
 * `@comforge/dispatch/control`: what an external host (a hosted control plane, an MCP host) needs
 * to hand an owner's dispatch decisions to a local dispatcher: validate, prepare, sign through
 * its own signing port, serialize as a marked issue comment, and validate again before
 * publishing. No dispatcher, no store, no file system, no private key.
 */
export { AuthorizationRefusal, AuthorizationSchema, COMMENT_MARKER, DELIVERY_MODES, envelopeDigestOf, envelopesInComment, MAX_AUTHORIZATION_LIFETIME_MS, MAX_LAUNCHES, signingBytes, } from "./authorization.js";
export { COMMAND_ACTIONS, COMMAND_MARKER, CONTROL_OPERATION_MARKER, CommandSchema, commandSigningBytes, commandsInComment, controlComment, controlOperationId, controlOperationOf, MAX_COMMAND_LIFETIME_MS, MAX_ENVELOPES_PER_COMMENT, prepareAuthorization, prepareCommand, resolveDispatchKeys, signThrough, validateEnvelope, } from "./control.js";
export { INPUT_EXTENSIONS, InputSchema, InputSetSchema, inputFromManifest, inputSetDigest, MAX_INPUT_FILE_BYTES, MAX_INPUT_FILES, MAX_INPUT_TOTAL_BYTES, safeInputName, } from "./inputs.js";
export { JOB_ID, jobIdFor, jobIdOf, SCHEMAS } from "./model.js";
