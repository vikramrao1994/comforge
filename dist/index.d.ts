export { type AgentAdapter, type AgentCapabilities, AgentRegistry, type AuthJudgement, agentEnvironment, COMMON_PROVIDER_PATTERNS, ExecutableRefusal, firstSemver, type Launch, type LaunchInput, OUTCOME_LINE, outcomeFromText, PROVIDER_FAILURES, type ProviderFailure, providerFailureIn, resolveExecutable, validOutcome, versionAtLeast, } from "./agents/adapter.ts";
export { BUILT_IN_AGENTS, CLAUDE_DEFAULT_TOOLS, claudeCode, codex, opencode, } from "./agents/clients.ts";
export { ADAPTER_PLACEHOLDERS, ADAPTER_SCHEMA, type AdapterDefinition, AdapterDefinitionError, AdapterDefinitionSchema, BUILT_IN_AGENT_IDS, declaredAdapter, parseAdapterDefinition, } from "./agents/declared.ts";
export { type AcceptedAuthorization, type Authorization, type AuthorizationEnvelope, AuthorizationRefusal, AuthorizationSchema, type AuthorizationSource, bindAuthorization, COMMENT_MARKER, DELIVERY_MODES, type DeliveryMode, envelopeDigestOf, envelopesInComment, MAX_AUTHORIZATION_LIFETIME_MS, MAX_LAUNCHES, signingBytes, type TrustedKey, verifyEnvelope, } from "./authorization.ts";
export { type AgentEntry, AgentEntrySchema, ConfigError, type DispatchConfig, DispatchConfigSchema, defaultPaths, loadDispatchConfig, parseDispatchConfig, type RecoveryConfig, type RepositoryEntry, repositoryEntry, SECRET_ENV, stateDirectoryOf, } from "./config.ts";
export { createDispatcher, DISPATCH_ERROR_CODES, DispatchError, type DispatchErrorCode, type Dispatcher, type DispatcherOptions, readRegular, type ScanItem, withOutcomeDefaults, } from "./dispatcher.ts";
export { CLOUD_EVENT_TYPES, CLOUD_EVENTS_SPEC, type CloudEventProducer, type CloudEventType, type DeliveryReport, type DispatchCloudEvent, deliverWebhooks, EVENT_DATA_VERSION, type EventFilter, type EventSource, eventKey, fileWebhookState, heartbeatEvent, journalProducer, LOOKBACK_MS, lookbackKey, MIN_WEBHOOK_KEY_BYTES, matches as eventMatches, type ParsedEvent, parseDispatchEvent, type Severity, type SubscribeOptions, signWebhook, subscribe, toCloudEvent, verifyWebhook, type WebhookState, type WebhookStateStore, type WebhookTarget, WebhookTargetSchema, type WebhookVerdict, webhookBackoffMs, webhookKey, writeAtomic, } from "./events.ts";
export { type HostFacts, type IsolationReport, isolationProblem, isolationReport, systemHost, } from "./isolation.ts";
export { ACTIVE_STATES, type AgentOutcome, type Candidate, CandidateSchema, canTransition, type EnqueueRequest, EnqueueSchema, HELD_STATES, JOB_STATES, type JobState, jobIdFor, OUTCOME_JSON_SCHEMA, OutcomeSchema, REASONS, type Reason, SCHEMAS, TERMINAL_STATES, type WorkKind, } from "./model.ts";
export { type CandidateRef, type ChecksState, type EventSink, fixtureSource, githubPollSource, LifecycleError, type LifecyclePort, PORTS_VERSION, type ProcessPort, type PullRequestState, type RemoteState, type RepositoryPorts, type ReviewState, type SpecificationState, type TrackerPort, type TriggerSource, } from "./ports.ts";
export { agentPrompt, type Continuation, ContinuationSchema } from "./prompt.ts";
export { backoffMs, CHECKPOINTS, type Checkpoint, FAILURE_CLASSES, type FailureClass, failureClassOf, planRecovery, RECOVERY_ACTIONS, type RecoveryAction, type RecoveryState, } from "./recovery.ts";
export { type Attempt, createDispatchStore, type DispatchEvent, type DispatchStore, type JobRecord, LeaseLost, StoreConflict, type StoredRecord, } from "./store.ts";
export type { ProcessResult, ProcessSpec, } from "./supervisor.ts";
/** The default process port: real processes, process groups, pid and start-time identity. */
export declare const systemProcesses: import("./ports.ts").ProcessPort;
export declare const DISPATCH_VERSION = "0.2.0";
/**
 * The registry a configuration describes: the built-in clients, plus the adapters it declares
 * (`agents.adapters`). Declared adapters are data from the trusted local configuration only.
 */
export declare function agentRegistryFor(config: import("./config.ts").DispatchConfig): import("./agents/adapter.ts").AgentRegistry;
