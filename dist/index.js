/**
 * @comforge/knowledge: a derived, rebuildable index over a repository's committed Markdown.
 *
 * Git owns the documents; this package only reads them. Results are untrusted evidence with
 * provenance, never instructions and never an authorization.
 */
export const KNOWLEDGE_VERSION = "0.1.0";
export * from "./contracts.js";
export { classifyPath, isArchivePath, isSafeRelativePath, scanRepository, } from "./discovery.js";
export { assertCommittedEvidence, isCommittedEvidence, NotCommittedEvidenceError, } from "./evidence.js";
export { ensureFresh, rebuildIndex } from "./indexer.js";
export { PARSER_VERSION, parseDocument, } from "./parseDocument.js";
export { assertPolicy, DEFAULT_POLICY, DEFAULT_TICKET_PATTERN, KnowledgePolicySchema, parsePolicy, policyDigest, } from "./policy.js";
export { redactSecrets } from "./redactSecrets.js";
export { GitUnavailableError, resolveRepository } from "./repository.js";
export { createKnowledgeService, VECTOR_FILE, } from "./service.js";
export { bundleSource, SourceStatusSchema, serviceSource, } from "./source.js";
export { KnowledgeError } from "./sqlite.js";
export { INDEX_FILE, SCHEMA_VERSION } from "./store/database.js";
