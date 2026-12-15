/**
 * @comforge/dispatch: an optional local dispatcher for Comforge. It discovers owner-authorized
 * specification issues and revision requests, queues them in a durable job ledger, launches a
 * locally signed-in coding agent in the governed checkout, and verifies and delivers through the
 * published Comforge lifecycle. No daemon, no network listener, no hosted service.
 */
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
  ExecutableRefusal,
  type Launch,
  type LaunchInput,
  OUTCOME_LINE,
  outcomeFromText,
  resolveExecutable,
  versionAtLeast,
} from "./agents/adapter.ts";
export {
  BUILT_IN_AGENTS,
  CLAUDE_DEFAULT_TOOLS,
  claudeCode,
  codex,
  opencode,
} from "./agents/clients.ts";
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
  localAuthorization,
  MAX_AUTHORIZATION_LIFETIME_MS,
  MAX_LAUNCHES,
  signAuthorization,
  signingBytes,
  type TrustedKey,
  verifyEnvelope,
} from "./authorization.ts";
export {
  ConfigError,
  type DispatchConfig,
  DispatchConfigSchema,
  defaultPaths,
  loadDispatchConfig,
  parseDispatchConfig,
  type RepositoryEntry,
  repositoryEntry,
  SECRET_ENV,
  stateDirectoryOf,
} from "./config.ts";
export {
  createDispatcher,
  DISPATCH_ERROR_CODES,
  DispatchError,
  type DispatchErrorCode,
  type Dispatcher,
  type DispatcherOptions,
  type ScanItem,
} from "./dispatcher.ts";
export {
  ACTIVE_STATES,
  type AgentOutcome,
  type Candidate,
  CandidateSchema,
  candidateKey,
  canTransition,
  type EnqueueRequest,
  EnqueueSchema,
  HELD_STATES,
  JOB_STATES,
  type JobState,
  jobIdFor,
  OUTCOME_JSON_SCHEMA,
  OutcomeSchema,
  REASONS,
  type Reason,
  SCHEMAS,
  streamKey,
  TERMINAL_STATES,
  transitionTable,
  type WorkKind,
} from "./model.ts";
export {
  type CandidateRef,
  type EventSink,
  fixtureSource,
  githubPollSource,
  LifecycleError,
  type LifecyclePort,
  PORTS_VERSION,
  type ProcessPort,
  type PullRequestState,
  type RepositoryPorts,
  type ReviewState,
  type SpecificationState,
  type TrackerPort,
  type TriggerSource,
} from "./ports.ts";
export { agentPrompt } from "./prompt.ts";
export {
  type Attempt,
  createDispatchStore,
  type DispatchEvent,
  type DispatchStore,
  type JobRecord,
  LeaseLost,
  newHolder,
  StoreConflict,
  type StoredRecord,
} from "./store.ts";
export {
  type ProcessResult,
  type ProcessSpec,
  processAlive,
  processStartToken,
  redact,
  runSupervised,
  terminateGroup,
} from "./supervisor.ts";

/** The default process port: real processes, process groups, pid and start-time identity. */
export const systemProcesses: import("./ports.ts").ProcessPort = {
  run,
  alive,
  terminate: (pid: number) => terminate(pid),
};

export const DISPATCH_VERSION = "0.0.0";
