/**
 * @comforge/knowledge: a derived, rebuildable index over a repository's committed Markdown.
 *
 * Git owns the documents; this package only reads them. Results are untrusted evidence with
 * provenance, never instructions and never an authorization.
 */
export const KNOWLEDGE_VERSION = "0.1.0";

export * from "./contracts.ts";
export {
  type Candidate,
  classifyPath,
  type ExclusionReason,
  isArchivePath,
  isSafeRelativePath,
  type Snapshot,
  scanRepository,
} from "./discovery.ts";
export {
  assertCommittedEvidence,
  isCommittedEvidence,
  NotCommittedEvidenceError,
} from "./evidence.ts";
export { ensureFresh, type RefreshResult, rebuildIndex } from "./indexer.ts";
export {
  type DocumentMetadata,
  PARSER_VERSION,
  type ParsedDocument,
  type ParsedSection,
  parseDocument,
} from "./parseDocument.ts";
export {
  assertPolicy,
  DEFAULT_POLICY,
  DEFAULT_TICKET_PATTERN,
  type DocTypeRule,
  type KnowledgePolicy,
  KnowledgePolicySchema,
  parsePolicy,
  policyDigest,
} from "./policy.ts";
export { type RedactionResult, redactSecrets } from "./redactSecrets.ts";
export { GitUnavailableError, type RepositoryIdentity, resolveRepository } from "./repository.ts";
export {
  createKnowledgeService,
  type KnowledgeService,
  type KnowledgeServiceOptions,
  VECTOR_FILE,
} from "./service.ts";
export {
  bundleSource,
  type KnowledgeSource,
  type SourceStatus,
  SourceStatusSchema,
  serviceSource,
} from "./source.ts";
export { KnowledgeError, type KnowledgeErrorCode } from "./sqlite.ts";
export { INDEX_FILE, SCHEMA_VERSION } from "./store/database.ts";
