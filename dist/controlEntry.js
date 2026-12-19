/**
 * `@comforge/dispatch/control`: what an external host (a hosted control plane, an MCP host) needs
 * to hand an owner's dispatch decisions to a local dispatcher: validate, prepare, sign through
 * its own signing port, serialize as a marked issue comment, and validate again before
 * publishing. No dispatcher, no store, no file system, no private key.
 */
export { AuthorizationRefusal, AuthorizationSchema, COMMENT_MARKER, DELIVERY_MODES, envelopeDigestOf, envelopesInComment, MAX_AUTHORIZATION_LIFETIME_MS, MAX_LAUNCHES, signingBytes, } from "./authorization.js";
export { COMMAND_ACTIONS, COMMAND_MARKER, CONTROL_OPERATION_MARKER, CommandSchema, commandSigningBytes, commandsInComment, controlComment, controlOperationId, controlOperationOf, MAX_COMMAND_LIFETIME_MS, MAX_ENVELOPES_PER_COMMENT, prepareAuthorization, prepareCommand, resolveDispatchKeys, signThrough, validateEnvelope, } from "./control.js";
export { INPUT_EXTENSIONS, InputSchema, InputSetSchema, inputFromManifest, inputSetDigest, MAX_INPUT_FILE_BYTES, MAX_INPUT_FILES, MAX_INPUT_TOTAL_BYTES, safeInputName, } from "./inputs.js";
// 0.4.0 (issue #175 revision, R3): answers to an agent's request, for a host that composes them.
// Revision 2 (R7): a request's detail sealed to a host's pinned key, and answers sealed back.
export { ANSWER_MARKER, ANSWER_REFUSALS, ANSWER_SCHEMA, AnswerRefusal, AnswerSchema, answerBinding, answerComment, answerSigningBytes, answersInComment, DETAIL_SIGNATURE_ALG, DetailSignatureSchema, detailEventKey, detailSigningKeyId, generateDetailSigningKeys, INTERVENTION_DETAIL_EVENT_TYPE, INTERVENTION_KINDS, interventionBinding, interventionDetailEvent, MAX_ANSWER_LIFETIME_MS, openInterventionDetail, parseInterventionDetailEvent, prepareAnswer, sealAnswerText, signAnswerThrough, verifyAnswer, } from "./intervention.js";
export { JOB_ID, jobIdFor, jobIdOf, SCHEMAS } from "./model.js";
export { exportPrepared, MAX_PREPARED_LIFETIME_MS, PREPARED_ACTIONS, PREPARED_REFUSALS, PREPARED_SCHEMA, PREPARED_VERSION, PreparedBindingSchema, PreparedRequesterSchema, PreparedRequestSchema, preparedBytes, preparedDigestOf, restorePrepared, } from "./prepared.js";
export { generateSealKeys, openSeal, SEAL_ALG, SealError, sealKeyId } from "./seal.js";
