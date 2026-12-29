/**
 * @comforge/dispatch: an optional local dispatcher for Comforge. It discovers owner-authorized
 * specification issues and revision requests, queues them in a durable job ledger, launches a
 * locally signed-in coding agent in the governed checkout, and verifies and delivers through the
 * published Comforge lifecycle. No daemon, no network listener, no hosted service.
 */
import { AgentRegistry as AgentRegistryClass } from "./agents/adapter.js";
import { BUILT_IN_AGENTS as BUILT_INS } from "./agents/clients.js";
import { declaredAdapter as makeDeclared } from "./agents/declared.js";
import { processAlive as alive, runSupervised as run, terminateGroup as terminate, } from "./supervisor.js";
export { AgentRegistry, agentEnvironment, COMMON_PROVIDER_PATTERNS, ExecutableRefusal, firstSemver, OUTCOME_LINE, outcomeFromText, PROVIDER_FAILURES, providerFailureIn, resolveExecutable, validOutcome, versionAtLeast, } from "./agents/adapter.js";
export { BUILT_IN_AGENTS, CLAUDE_DEFAULT_TOOLS, claudeCode, claudeMcpConfig, claudePolicyTools, codex, opencode, } from "./agents/clients.js";
export { ADAPTER_PLACEHOLDERS, ADAPTER_SCHEMA, AdapterDefinitionError, AdapterDefinitionSchema, BUILT_IN_AGENT_IDS, declaredAdapter, parseAdapterDefinition, } from "./agents/declared.js";
export { APPROVAL_STATES, approvalOf } from "./approval.js";
export { AuthorizationRefusal, AuthorizationSchema, bindAuthorization, COMMENT_MARKER, DELIVERY_MODES, envelopeDigestOf, envelopesInComment, MAX_AUTHORIZATION_LIFETIME_MS, MAX_LAUNCHES, signingBytes, verifyEnvelope, } from "./authorization.js";
export { DEFAULT_MAX_ENTRIES as BOUNDARY_MAX_ENTRIES, scanCheckoutBoundary, } from "./boundary.js";
export { CAPABILITY_IDS, capabilitiesOf, } from "./capabilities.js";
export { AgentEntrySchema, AgentPolicySchema, CommandRule, ConfigError, DispatchConfigSchema, defaultPaths, loadDispatchConfig, McpServerSchema, PinnedKeySchema, parseDispatchConfig, repositoryEntry, SECRET_ENV, SecretsPolicySchema, SignersSchema, stateDirectoryOf, } from "./config.js";
export { COMMAND_ACTIONS, COMMAND_MARKER, CONTROL_OPERATION_MARKER, CommandSchema, commandSigningBytes, commandsInComment, controlComment, controlOperationId, controlOperationOf, MAX_COMMAND_LIFETIME_MS, MAX_ENVELOPES_PER_COMMENT, prepareAuthorization, prepareCommand, resolveDispatchKeys, signThrough, validateEnvelope, verifyCommand, } from "./control.js";
export { createDispatcher, DISPATCH_ERROR_CODES, DispatchError, MAX_CONTROL_ISSUES, readRegular, withOutcomeDefaults, } from "./dispatcher.js";
export { CLOUD_EVENT_TYPES, CLOUD_EVENTS_SPEC, deliverWebhooks, EVENT_DATA_VERSION, eventKey, fileWebhookState, heartbeatEvent, journalProducer, LOOKBACK_MS, lookbackKey, MIN_WEBHOOK_KEY_BYTES, matches as eventMatches, parseDispatchEvent, signWebhook, subscribe, toCloudEvent, verifyWebhook, WebhookTargetSchema, webhookBackoffMs, webhookKey, writeAtomic, } from "./events.js";
export { fenceRepositories, OWNER_SCHEMA, releaseRepositories, } from "./fence.js";
// 0.7.0 (issue #198, second revision): what follows a delivery.
export { CHECK_VERDICTS, classifyChecks, FollowUpConfigSchema, FollowUpGrantSchema, MAX_FOLLOW_UP_LAUNCHES, MAX_FOLLOW_UP_ROUNDS, } from "./followUp.js";
export { clearStagedInputs, containsCredential, DISPATCH_INPUT_FILES, INPUT_EXTENSIONS, INPUT_SET_SCHEMA, INPUTS_SCHEMA, InputSchema, InputSetSchema, inputFromManifest, inputSetDigest, inputsBelongTo, MAX_INPUT_FILE_BYTES, MAX_INPUT_FILES, MAX_INPUT_TOTAL_BYTES, presentationMatches, safeInputName, stageInputs, } from "./inputs.js";
export { ANSWER_MARKER, ANSWER_REFUSALS, ANSWER_SCHEMA, AnswerRefusal, AnswerSchema, answerComment, answerSigningBytes, answersInComment, INTERVENTION_KINDS, prepareAnswer, REQUEST_TTL_MS, requestIdFor, signAnswerThrough, verifyAnswer, } from "./intervention.js";
export { isolationProblem, isolationReport, systemHost, } from "./isolation.js";
export { LIFECYCLE_DATA_VERSION, LIFECYCLE_EVENT_TYPE, LIFECYCLE_OUTCOMES, LIFECYCLE_REFUSAL_EVENT_TYPE, LIFECYCLE_STEPS, LifecycleDataSchema, lifecycleCloudEvent, lifecycleEventId, lifecycleEventKey, lifecycleRefusalEvent, lifecycleRefusalId, parseLifecycleEvent, parseLifecycleRefusalEvent, refusalEventKey, } from "./lifecycle.js";
export { ACTIVE_STATES, CandidateSchema, canTransition, EnqueueSchema, HELD_STATES, JOB_STATES, jobIdFor, jobIdOf, OUTCOME_JSON_SCHEMA, OutcomeSchema, REASONS, SCHEMAS, TERMINAL_STATES, } from "./model.js";
export { colonWildcardRules, commandAllowed, effectivePolicy, entryUnder, NO_POLICY_SUPPORT, policySummary, } from "./policy.js";
export { fixtureSource, githubPollSource, LifecycleError, PORTS_VERSION, } from "./ports.js";
export { firstFailure, gitTracked, hookWords, PREFLIGHT_CHECKS, resolveProgram, runPreflight, } from "./preflight.js";
export { exportPrepared, MAX_PREPARED_LIFETIME_MS, PREPARED_ACTIONS, PREPARED_REFUSALS, PREPARED_SCHEMA, PREPARED_VERSION, PreparedBindingSchema, PreparedRequesterSchema, PreparedRequestSchema, preparedBytes, preparedDigestOf, restorePrepared, } from "./prepared.js";
export { agentPrompt, ContinuationSchema } from "./prompt.js";
export { clientRuleAllows, mcpReadiness, planReadiness, READINESS_REASONS, READINESS_STATUSES, } from "./readiness.js";
export { backoffMs, CHECKPOINTS, FAILURE_CLASSES, failureClassOf, planRecovery, RECOVERY_ACTIONS, } from "./recovery.js";
export { restartPaths } from "./reload.js";
export { clientSecretSupport, MAX_SECRETS, parseEnvFile, readSecretFile, redactDeep, resolveSecrets, SECRET_SCOPE_SCHEMA, SECRETS_ACKNOWLEDGEMENT, scopeApproved, secretClientRefusal, secretNameProblem, secretScope, } from "./secrets.js";
export { CLEANUP_STATES, createDispatchStore, LeaseLost, StoreConflict, startedAttempts, } from "./store.js";
/** The default process port: real processes, process groups, pid and start-time identity. */
export const systemProcesses = {
    run,
    alive,
    terminate: (pid) => terminate(pid, undefined, true),
};
export const DISPATCH_VERSION = "0.10.0";
/**
 * The registry a configuration describes: the built-in clients, plus the adapters it declares
 * (`agents.adapters`). Declared adapters are data from the trusted local configuration only.
 */
export function agentRegistryFor(config) {
    const registry = new AgentRegistryClass(BUILT_INS);
    for (const [id, definition] of Object.entries(config.agents.adapters))
        registry.register(makeDeclared(id, definition));
    return registry;
}
export { probeEnvironment, tcpReach } from "./envProbe.js";
export { dirtySummaryOf, HANDOFF_CLIENTS, HANDOFF_SCHEMA, handoffId, handoffText, ManualHandoffSchema, renderHandoff, } from "./handoff.js";
// Revision 2 (R7): a request's detail sealed to a host's pinned key, and answers sealed back.
export { answerBinding, DETAIL_SIGNATURE_ALG, DetailSignatureSchema, detailEventKey, detailSigningKeyId, generateDetailSigningKeys, INTERVENTION_DETAIL_EVENT_TYPE, interventionBinding, interventionDetailEvent, openInterventionDetail, parseInterventionDetailEvent, sealAnswerText, } from "./intervention.js";
export { BROKER_HELLO, startMcpBroker, } from "./mcpBroker.js";
export { codexServers, discoveredLaunch, discoveredRemote, discoverMcpServers, shownArg, } from "./mcpDiscovery.js";
export { PROBE_MAX_TOOLS, probeRemote, probeResult, } from "./mcpProbe.js";
// Revision 2 (R8): the host-owned MCP proxy that enforces a repository policy's tool allowlist.
export { createMcpProxy, PROXY_REFUSAL, toolSchemaDigest, } from "./mcpProxy.js";
export { checkDestination, openRemoteSession, privateAddress, RemoteMcpError, } from "./mcpRemote.js";
export { LaunchProfileSchema, PROFILE_REFUSALS, ProfileRefusal, profileEnvironment, profileHolds, profileOptions, resolveProfile, } from "./profiles.js";
export { generateSealKeys, openSeal, SEAL_ALG, SealError, sealKeyId } from "./seal.js";
export { runSupervised } from "./supervisor.js";
export { brokerEvidence, TOOL_EVIDENCE_MAX_LINES, toolEvidence, toolStatus, } from "./toolEvidence.js";
export { approximateTokens, ESTIMATE_SCHEMA, estimateTokens, MIN_SAMPLES, ObservedUsageSchema, totalTokens, } from "./usage.js";
