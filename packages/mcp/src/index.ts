/**
 * @comforge/mcp: the @comforge/cli lifecycle as an MCP server, for local stdio and
 * Streamable HTTP. Embed it with `createComforgeMcpServer`, `serveStdio` or
 * `createHttpHandler`, or compose its tools into an existing server with `registerComforgeTools`;
 * run it locally with the `comforge-mcp` executable.
 */
export {
  APP_RESOURCE_MIME,
  APPS_EXTENSION,
  type AppsOptions,
  appsExtension,
  KNOWLEDGE_EXPLORER_READS,
  KNOWLEDGE_EXPLORER_TOOL_META,
  KNOWLEDGE_EXPLORER_URI,
  REVIEW_DASHBOARD_READS,
  REVIEW_DASHBOARD_TOOL_META,
  REVIEW_DASHBOARD_URI,
} from "./apps.ts";
export {
  CAPABILITIES_SCHEMA,
  DISPATCH_JOB_STATES,
  DISPATCH_TOOLS,
  ERROR_SCHEMA,
  GrantEnvelope,
  INPUTS,
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_TOOLS,
  LIMITS,
  PROFILES,
  type Principal,
  PrincipalSchema,
  type Profile,
  RESULT_SCHEMA,
  TOOL_NAMES,
  TOOLS,
  TOOLSET_NAMES,
  TOOLSETS,
  type ToolContract,
  type ToolName,
  type Toolset,
} from "./contracts.ts";
export {
  type ApprovalRequest,
  type ControlRepository,
  createDispatchControl,
  DISPATCH_CONTROL_ACTIONS,
  DISPATCH_CONTROL_PROFILE,
  type DispatchControl,
  type DispatchControlAction,
  type DispatchControlHost,
  type DispatchControlRequest,
  DispatchControlRequestSchema,
  type DispatchControlResult,
  type DispatchControlStage,
  type DispatchSigner,
  type PreparedStore,
  type StoredPreparedRequest,
} from "./dispatchControl.ts";
export {
  DISPATCH_STATUS_SCHEMA,
  DISPATCH_STATUS_TEMPLATE,
  type DispatchResourceOptions,
  registerDispatchResources,
  statusUri as dispatchStatusUri,
} from "./dispatchResources.ts";
export { createStoreDispatch, type StoreDispatchOptions } from "./dispatchStore.ts";
export {
  type AuditEvent,
  assertBindings,
  type DispatchFeed,
  type DispatchHost,
  type HostServices,
  type IsolationProvider,
  type KnowledgeHost,
  type KnowledgeRepository,
  type KnowledgeSource,
  type RemoteGovernanceCommand,
  type RemoteGovernanceHost,
  type RemoteHost,
  type RemoteRepositoryBinding,
  type RepositoryBinding,
  type TrustedConfigSnapshot,
  trustedConfig,
} from "./host.ts";
export {
  createHttpHandler,
  DEFAULT_HTTP_LIMITS,
  type HttpHandler,
  type HttpLimits,
  type HttpOptions,
} from "./http.ts";
export {
  type CheckoutKnowledge,
  type CheckoutKnowledgeOptions,
  createCheckoutKnowledge,
  KNOWLEDGE_CONFIG_FILE,
  KNOWLEDGE_CONFIG_SCHEMA,
} from "./knowledge.ts";
export {
  createPrincipalServing,
  type PrincipalServing,
  type PrincipalServingOptions,
  type ServeOptions,
} from "./perRequest.ts";
export { MCP_CODES, type McpError, type ToolSuccess } from "./results.ts";
export {
  type ComforgeMcpOptions,
  createComforgeMcpServer,
  discoverableTools,
  dispatchFeed,
  instructionsFor,
  permitted,
  type RegisteredComforgeTools,
  registerComforgeTools,
  SERVER_INSTRUCTIONS,
  type ToolRegistrar,
} from "./server.ts";
export { type StdioOptions, type StdioServing, serveStdio } from "./stdio.ts";
export {
  createFileTaskStore,
  createMemoryTaskStore,
  createThreadTaskWorker,
  DEFAULT_TASK_LIMITS,
  type HostTaskJob,
  type HostTaskResult,
  type HostTaskStore,
  type HostTasksOptions,
  hostTasksExtension,
  isLocalTaskWorker,
  type RecordedCharge,
  reconcileHostTaskCharges,
  stopTasks,
  TASKS_EXTENSION,
  type TaskCharge,
  type TaskHost,
  type TaskJob,
  type TaskLimits,
  type TaskOutcome,
  type TaskQuota,
  type TaskRecord,
  type TaskRun,
  type TaskStatus,
  type TaskStore,
  type TaskToolDescriptor,
  type TaskWorker,
  taskEligible,
} from "./tasks.ts";
export {
  REMOTE_GOVERNANCE_TOOLS,
  REMOTE_READ_TOOLS,
  SERVER_NAME,
  SERVER_VERSION,
} from "./tools.ts";
