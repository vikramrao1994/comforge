/**
 * `@comforge/dispatch/control`: what an external host (a hosted control plane, an MCP host) needs
 * to hand an owner's dispatch decisions to a local dispatcher: validate, prepare, sign through
 * its own signing port, serialize as a marked issue comment, and validate again before
 * publishing. No dispatcher, no store, no file system, no private key.
 */
export { type Authorization, type AuthorizationEnvelope, AuthorizationRefusal, AuthorizationSchema, COMMENT_MARKER, DELIVERY_MODES, type DeliveryMode, envelopeDigestOf, envelopesInComment, MAX_AUTHORIZATION_LIFETIME_MS, MAX_LAUNCHES, signingBytes, type TrustedKey, } from "./authorization.ts";
export { COMMAND_ACTIONS, COMMAND_MARKER, CONTROL_OPERATION_MARKER, type Command, type CommandAction, type CommandEnvelope, CommandSchema, commandSigningBytes, commandsInComment, controlComment, controlOperationId, controlOperationOf, MAX_COMMAND_LIFETIME_MS, MAX_ENVELOPES_PER_COMMENT, prepareAuthorization, prepareCommand, resolveDispatchKeys, type SigningPort, signThrough, validateEnvelope, } from "./control.ts";
export { type AuthorizedInput, INPUT_EXTENSIONS, InputSchema, InputSetSchema, inputFromManifest, inputSetDigest, MAX_INPUT_FILE_BYTES, MAX_INPUT_FILES, MAX_INPUT_TOTAL_BYTES, safeInputName, } from "./inputs.ts";
export { ANSWER_MARKER, ANSWER_REFUSALS, ANSWER_SCHEMA, type Answer, type AnswerEnvelope, AnswerRefusal, type AnswerRefusalReason, AnswerSchema, answerBinding, answerComment, answerSigningBytes, answersInComment, DETAIL_SIGNATURE_ALG, type DetailRefusal, type DetailSignature, DetailSignatureSchema, detailEventKey, detailSigningKeyId, generateDetailSigningKeys, INTERVENTION_DETAIL_EVENT_TYPE, INTERVENTION_KINDS, type InterventionDetailEvent, interventionBinding, interventionDetailEvent, MAX_ANSWER_LIFETIME_MS, openInterventionDetail, parseInterventionDetailEvent, prepareAnswer, sealAnswerText, signAnswerThrough, verifyAnswer, } from "./intervention.ts";
export { JOB_ID, jobIdFor, jobIdOf, type Reason, SCHEMAS } from "./model.ts";
export { type ExportPreparedInput, exportPrepared, MAX_PREPARED_LIFETIME_MS, PREPARED_ACTIONS, PREPARED_REFUSALS, PREPARED_SCHEMA, PREPARED_VERSION, type PreparedAction, PreparedBindingSchema, type PreparedRefusal, type PreparedRequest, PreparedRequesterSchema, PreparedRequestSchema, preparedBytes, preparedDigestOf, type RestoredPrepared, type RestorePreparedOptions, restorePrepared, } from "./prepared.ts";
export { generateSealKeys, openSeal, SEAL_ALG, SealError, type Sealed, sealKeyId } from "./seal.ts";
