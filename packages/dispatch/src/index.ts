/**
 * @comforge/dispatch: an optional local dispatcher for Comforge. It discovers owner-authorized
 * specification issues and revision requests, queues them in a durable job ledger, launches a
 * locally signed-in coding agent in the governed checkout, and verifies and delivers through the
 * published Comforge lifecycle. No daemon, no network listener, no hosted service.
 */
import { AgentRegistry as AgentRegistryClass } from "./agents/adapter.ts";
import { BUILT_IN_AGENTS as BUILT_INS } from "./agents/clients.ts";
import { declaredAdapter as makeDeclared } from "./agents/declared.ts";
import {
  processAlive as alive,
  runSupervised as run,
  terminateGroup as terminate,
} from "./supervisor.ts";

export {
  type AgentAdapter,
  type AgentCapabilities,
  AgentRegistry,
  type AuthJudgement,
  agentEnvironment,
  COMMON_PROVIDER_PATTERNS,
  ExecutableRefusal,
  firstSemver,
  type Launch,
  type LaunchInput,
  OUTCOME_LINE,
  outcomeFromText,
  PROVIDER_FAILURES,
  type ProviderFailure,
  providerFailureIn,
  resolveExecutable,
  validOutcome,
  versionAtLeast,
} from "./agents/adapter.ts";
export {
  BUILT_IN_AGENTS,
  CLAUDE_DEFAULT_TOOLS,
  claudeCode,
  claudeMcpConfig,
  claudePolicyTools,
  codex,
  opencode,
} from "./agents/clients.ts";
export {
  ADAPTER_PLACEHOLDERS,
  ADAPTER_SCHEMA,
  type AdapterDefinition,
  AdapterDefinitionError,
  AdapterDefinitionSchema,
  BUILT_IN_AGENT_IDS,
  declaredAdapter,
  parseAdapterDefinition,
} from "./agents/declared.ts";
export {
  type AcceptedAuthorization,
  type Authorization,
  type AuthorizationEnvelope,
  AuthorizationRefusal,
  AuthorizationSchema,
  type AuthorizationSource,
  bindAuthorization,
  COMMENT_MARKER,
  DELIVERY_MODES,
  type DeliveryMode,
  envelopeDigestOf,
  envelopesInComment,
  MAX_AUTHORIZATION_LIFETIME_MS,
  MAX_LAUNCHES,
  signingBytes,
  type TrustedKey,
  verifyEnvelope,
} from "./authorization.ts";
export {
  type BoundaryProblem,
  type BoundaryReport,
  DEFAULT_MAX_ENTRIES as BOUNDARY_MAX_ENTRIES,
  scanCheckoutBoundary,
} from "./boundary.ts";
export {
  type AgentEntry,
  AgentEntrySchema,
  type AgentPolicy,
  AgentPolicySchema,
  CommandRule,
  ConfigError,
  type DispatchConfig,
  DispatchConfigSchema,
  defaultPaths,
  loadDispatchConfig,
  McpServerSchema,
  PinnedKeySchema,
  parseDispatchConfig,
  type RecoveryConfig,
  type RepositoryEntry,
  repositoryEntry,
  SECRET_ENV,
  SignersSchema,
  stateDirectoryOf,
} from "./config.ts";
export {
  COMMAND_ACTIONS,
  COMMAND_MARKER,
  CONTROL_OPERATION_MARKER,
  type Command,
  type CommandAction,
  type CommandEnvelope,
  CommandSchema,
  commandSigningBytes,
  commandsInComment,
  controlComment,
  controlOperationId,
  controlOperationOf,
  type KeySource,
  MAX_COMMAND_LIFETIME_MS,
  MAX_ENVELOPES_PER_COMMENT,
  prepareAuthorization,
  prepareCommand,
  resolveDispatchKeys,
  type SigningPort,
  signThrough,
  validateEnvelope,
  verifyCommand,
} from "./control.ts";
export {
  type ControlItem,
  createDispatcher,
  DISPATCH_ERROR_CODES,
  DispatchError,
  type DispatchErrorCode,
  type Dispatcher,
  type DispatcherOptions,
  MAX_CONTROL_ISSUES,
  readRegular,
  type ScanItem,
  withOutcomeDefaults,
} from "./dispatcher.ts";
export {
  CLOUD_EVENT_TYPES,
  CLOUD_EVENTS_SPEC,
  type CloudEventProducer,
  type CloudEventType,
  type DeliveryReport,
  type DispatchCloudEvent,
  deliverWebhooks,
  EVENT_DATA_VERSION,
  type EventFilter,
  type EventSource,
  eventKey,
  fileWebhookState,
  heartbeatEvent,
  journalProducer,
  LOOKBACK_MS,
  lookbackKey,
  MIN_WEBHOOK_KEY_BYTES,
  matches as eventMatches,
  type ParsedEvent,
  parseDispatchEvent,
  type Severity,
  type SubscribeOptions,
  signWebhook,
  subscribe,
  toCloudEvent,
  verifyWebhook,
  type WebhookState,
  type WebhookStateStore,
  type WebhookTarget,
  WebhookTargetSchema,
  type WebhookVerdict,
  webhookBackoffMs,
  webhookKey,
  writeAtomic,
} from "./events.ts";
export {
  type FenceConflict,
  type FencedRepository,
  fenceRepositories,
  OWNER_SCHEMA,
  releaseRepositories,
} from "./fence.ts";
export {
  type ArtifactFacts,
  type ArtifactRead,
  type ArtifactRequest,
  type AuthorizedInput,
  type AuthorizedInputSet,
  clearStagedInputs,
  containsCredential,
  DISPATCH_INPUT_FILES,
  INPUT_EXTENSIONS,
  INPUT_SET_SCHEMA,
  INPUTS_SCHEMA,
  InputSchema,
  InputSetSchema,
  inputFromManifest,
  inputSetDigest,
  inputsBelongTo,
  MAX_INPUT_FILE_BYTES,
  MAX_INPUT_FILES,
  MAX_INPUT_TOTAL_BYTES,
  presentationMatches,
  type StagedInput,
  type StageResult,
  safeInputName,
  stageInputs,
} from "./inputs.ts";
export {
  type HostFacts,
  type IsolationReport,
  isolationProblem,
  isolationReport,
  systemHost,
} from "./isolation.ts";
export {
  LIFECYCLE_DATA_VERSION,
  LIFECYCLE_EVENT_TYPE,
  LIFECYCLE_OUTCOMES,
  LIFECYCLE_STEPS,
  type LifecycleCloudEvent,
  LifecycleDataSchema,
  type LifecycleFact,
  type LifecycleOutcome,
  type LifecycleStep,
  lifecycleCloudEvent,
  lifecycleEventId,
  lifecycleEventKey,
  parseLifecycleEvent,
} from "./lifecycle.ts";
export {
  ACTIVE_STATES,
  type AgentOutcome,
  type Candidate,
  CandidateSchema,
  canTransition,
  type EnqueueRequest,
  EnqueueSchema,
  HELD_STATES,
  JOB_STATES,
  type JobState,
  jobIdFor,
  jobIdOf,
  OUTCOME_JSON_SCHEMA,
  OutcomeSchema,
  REASONS,
  type Reason,
  SCHEMAS,
  TERMINAL_STATES,
  type WorkKind,
} from "./model.ts";
export {
  commandAllowed,
  type EffectiveMcpServer,
  type EffectivePolicy,
  type Enforcement,
  effectivePolicy,
  entryUnder,
  NO_POLICY_SUPPORT,
  type PolicyRefusal,
  type PolicySupport,
  policySummary,
} from "./policy.ts";
export {
  type CandidateRef,
  type ChecksState,
  type EventSink,
  fixtureSource,
  githubPollSource,
  LifecycleError,
  type LifecyclePort,
  PORTS_VERSION,
  type ProcessPort,
  type PullRequestState,
  type RemoteState,
  type RepositoryPorts,
  type ReviewState,
  type SpecificationState,
  type TrackerPort,
  type TriggerSource,
} from "./ports.ts";
export {
  firstFailure,
  gitTracked,
  hookWords,
  PREFLIGHT_CHECKS,
  type PreflightCheckId,
  type PreflightFinding,
  type PreflightInput,
  resolveProgram,
  runPreflight,
} from "./preflight.ts";
export {
  type ExportPreparedInput,
  exportPrepared,
  MAX_PREPARED_LIFETIME_MS,
  PREPARED_ACTIONS,
  PREPARED_REFUSALS,
  PREPARED_SCHEMA,
  PREPARED_VERSION,
  type PreparedAction,
  PreparedBindingSchema,
  type PreparedRefusal,
  type PreparedRequest,
  PreparedRequesterSchema,
  PreparedRequestSchema,
  preparedBytes,
  preparedDigestOf,
  type RestoredPrepared,
  type RestorePreparedOptions,
  restorePrepared,
} from "./prepared.ts";
export { agentPrompt, type Continuation, ContinuationSchema } from "./prompt.ts";
export {
  backoffMs,
  CHECKPOINTS,
  type Checkpoint,
  FAILURE_CLASSES,
  type FailureClass,
  failureClassOf,
  planRecovery,
  RECOVERY_ACTIONS,
  type RecoveryAction,
  type RecoveryState,
} from "./recovery.ts";
export {
  type Attempt,
  CLEANUP_STATES,
  type CleanupState,
  type CleanupStateName,
  createDispatchStore,
  type DispatchEvent,
  type DispatchStore,
  type GrantReceipt,
  type JobRecord,
  LeaseLost,
  type PendingCommand,
  StoreConflict,
  type StoredRecord,
  startedAttempts,
} from "./store.ts";
export type {
  ProcessResult,
  ProcessSpec,
} from "./supervisor.ts";

/** The default process port: real processes, process groups, pid and start-time identity. */
export const systemProcesses: import("./ports.ts").ProcessPort = {
  run,
  alive,
  terminate: (pid: number) => terminate(pid),
};

export const DISPATCH_VERSION = "0.4.0";

/**
 * The registry a configuration describes: the built-in clients, plus the adapters it declares
 * (`agents.adapters`). Declared adapters are data from the trusted local configuration only.
 */
export function agentRegistryFor(
  config: import("./config.ts").DispatchConfig,
): import("./agents/adapter.ts").AgentRegistry {
  const registry = new AgentRegistryClass(BUILT_INS);
  for (const [id, definition] of Object.entries(config.agents.adapters))
    registry.register(makeDeclared(id, definition));
  return registry;
}
