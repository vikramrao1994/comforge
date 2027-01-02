/**
 * @comforge/cli as a library: the same commands the `comforge` executable runs, with an
 * injectable runtime (working directory, environment, clock, fetch, child processes).
 */
export { ARTIFACT_BATCH_SCHEMA, artifactAttachGrant, artifactBatchDigest, } from "./artifactBatch.js";
export { AUDIT_CONFIG_FILE, AuditConfigSchema } from "./audit/config.js";
export { AUDIT_SCHEMAS, AUDIT_SCOPES, AuditComparisonSchema, AuditPlanSchema, AuditReportSchema, auditCloudEvent, compareReports, } from "./audit/contracts.js";
export { openAudits } from "./audit/engine.js";
export { draftRemediation } from "./audit/remediation.js";
export { main, parseArgs, renderHuman, runCommand } from "./cli.js";
export { COMMANDS, capabilities, context, doctor, PACKAGE_VERSION, sessionAvailability, } from "./commands/agent.js";
export { assertCompletionLinkUnambiguous, complete, completionLinkBlock, deliver, publish, recover, withCompletionLink, } from "./commands/delivery.js";
export { advisoryReviews, artifact, artifactReadable, governanceCommands, issueComments, publishComment, publishReview, publishSpecification, pullRequests, } from "./commands/governance.js";
export { init } from "./commands/init.js";
export { BRIEF_EXPANSIONS, BRIEF_SCHEMA, brief, cleanup, revise, start, status, verify, } from "./commands/lifecycle.js";
export { LEGACY_FORMAT, migrate } from "./commands/migrate.js";
export { orient } from "./commands/orient.js";
export { verificationEvidence, } from "./commands/verificationEvidence.js";
export { CLI_CAPABILITIES, CONFIG_FILE, CONFIG_SCHEMA, ConfigSchema, configJsonSchema, HOST_CAPABILITIES, parseConfig, SECTION_DEFAULTS, TRUSTED_SECTIONS, trustedChanges, } from "./config.js";
export { openContext, } from "./context.js";
export { CliError, ERROR_CODES, EXIT } from "./errors.js";
export { ghHost, requirePublicApi } from "./github.js";
export { resolveHost } from "./host.js";
export { classifyIntent, DEFAULT_INTENTS, INTENT_SCHEMA, intentClasses, } from "./intent.js";
export { stableJson } from "./json.js";
export { decisionFacts, ORIENTATION_SCHEMA, projectOrientation, } from "./orientation.js";
export { completionProtocol, currentResults, DISCUSSION_LIMITS, DISCUSSION_NOTICE, detectSecrets, discussionProtocol, REVIEW_LIMITS, reviewProtocol, specificationProtocol, TRUSTED_ASSOCIATIONS, } from "./protocols.js";
export { PROVISION_RESULT_SCHEMA } from "./provision.js";
export { createRemoteGovernance, } from "./remoteGovernance.js";
export { assumedBase, establishedBase } from "./repository.js";
export { checkManifest, routeTask } from "./routing.js";
export { defaultRuntime, spawnRun, } from "./runtime.js";
export { createLifecycleServices, toServiceError, } from "./services.js";
export { INITIATIVE_SCHEMA, stateStoreOn, } from "./state.js";
