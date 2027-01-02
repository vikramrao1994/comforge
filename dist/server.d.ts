import { type CacheHint, McpServer } from "@modelcontextprotocol/server";
import { type AppsOptions } from "./apps.ts";
import { type Principal, type ToolName, type Toolset } from "./contracts.ts";
import { type DispatchFeed, type DispatchHost, type HostServices, type IsolationProvider, type KnowledgeHost, type RemoteHost, type RemoteRepositoryBinding, type RepositoryBinding } from "./host.ts";
import { type TaskHost, type TaskToolDescriptor } from "./tasks.ts";
export interface ComforgeMcpOptions {
    repositories: readonly RepositoryBinding[];
    /**
     * Repositories served without a checkout (0.2.0): GitHub evidence reads only, under a trusted
     * configuration the host supplies through `remote`. Lifecycle, state and executing tools are
     * refused for them, whatever the transport or isolation.
     */
    remoteRepositories?: readonly RemoteRepositoryBinding[];
    /** Required with `remoteRepositories`: the host's trusted-configuration source and credentials. */
    remote?: RemoteHost;
    host: HostServices;
    /**
     * 0.7.0: the host's knowledge sources, one per repository. Without it the knowledge tools are
     * neither listed nor callable. Works for checkout-backed and checkout-free repositories alike.
     */
    knowledge?: KnowledgeHost;
    /**
     * 0.18.0: the host's dispatch feeds, one per repository: what a developer-owned receiver
     * stored from a local dispatcher's signed events. Without it the dispatch monitoring tools are
     * neither listed nor callable. Read-only; nothing here reaches a dispatcher.
     */
    dispatch?: DispatchHost;
    principal: Principal;
    transport: "stdio" | "http";
    /** Required for executing tools over HTTP. Ignored on stdio, where the local user runs them. */
    isolation?: IsolationProvider;
    /**
     * Leave the per-tool output schemas out of discovery. Results keep the same versioned
     * envelope (`schema: "comforge-mcp/v1"`, documented and exported as RESULT_SCHEMA); a
     * client that validates structured output should leave this off.
     */
    compactDiscovery?: boolean;
    /**
     * What a successful result's text content carries. "full" (default): the result JSON, for
     * clients that read only text. "summary": the one-line summary and a pointer to the
     * structured content, so a client that gives the model structuredContent does not pay for
     * the same result twice. Errors always carry their full JSON (they have no structured content).
     */
    textContent?: "full" | "summary";
    /**
     * 0.8.0: list only one task kind's tools (`TOOLSETS`). It narrows what the principal's
     * profiles permit and never widens it; the operator sets it at launch, never a caller.
     */
    toolset?: Toolset;
    /**
     * 0.9.0: whether the GitHub reads (TRACKER_READS) can work for these repositories. The host
     * decides at launch (no credential, or the operator's --offline): "unavailable" leaves them
     * unlisted, since every call would fail, and comforge_capabilities says so. Default
     * "available": the listing is unchanged.
     */
    trackerReads?: {
        available: true;
    } | {
        available: false;
        reason: string;
    };
    /**
     * 0.16.0: how long a 2026-07-28 client may reuse this server's `tools/list` and
     * `server/discover` results, in milliseconds. Always `cacheScope: "private"`: the listing is
     * built for one principal, profile, toolset and configuration, so a shared cache must never
     * hold it. Default 0 (no reuse, the SDK's default). A reused listing is never authority: every
     * call is checked again. 2025-era clients are unaffected.
     */
    discoveryCacheTtlMs?: number;
    /**
     * 0.16.0: the MCP Tasks extension for `comforge_verify` and `comforge_tdd` red/green
     * (tasks.ts). Offered only where those tools can execute here and only to 2026-07-28 clients
     * that declare the extension. Over HTTP the worker must be the host's isolated worker; the
     * local reference worker is refused there.
     */
    tasks?: TaskHost;
    /**
     * 0.17.0: the host's own tools offered as tasks, in `tasks`' store and under its limits: a
     * closed allowlist of tools the host registers on the returned server itself, never a name in
     * the package's `comforge_` namespace (tasks.ts, `TaskToolDescriptor`). Needs `tasks`. A host
     * composing with `registerComforgeTools` installs `hostTasksExtension` on its own server.
     */
    taskTools?: Readonly<Record<string, TaskToolDescriptor>>;
    /**
     * 0.16.0: MCP Apps (apps.ts). `reviewDashboard` puts a read-only pull request View on
     * `comforge_pr` for clients that render Apps; others see the same tool and results.
     */
    apps?: AppsOptions;
    /**
     * 0.16.0: called with each tool call's completion, which settles when the call's work has
     * finished, whatever the transport answered meanwhile. `createPrincipalServing` uses it to hold
     * a concurrency slot until the work is done.
     */
    onCall?(settled: Promise<unknown>): void;
}
/**
 * The part of an MCP server `registerComforgeTools` uses. It is structural on purpose: a host on
 * the v2 SDK (`@modelcontextprotocol/server`) and a host still on v1 (`@modelcontextprotocol/sdk`
 * 1.x `McpServer`) both pass it, and no SDK type identity leaks into this package's API.
 */
export interface ToolRegistrar {
    registerTool(name: string, config: never, callback: never): unknown;
}
export declare function permitted(principal: Principal, tool: ToolName): boolean;
/** The tools a principal discovers on a transport. */
export declare function discoverableTools(principal: Principal, transport: "stdio" | "http", isolation?: IsolationProvider, options?: {
    checkouts?: boolean;
    remoteGovernance?: boolean;
    knowledge?: boolean;
    dispatch?: boolean;
}): ToolName[];
/** A provider is code the host wires in; anything else is a configuration error. */
export declare function assertIsolation(isolation: IsolationProvider): void;
/**
 * The opening of every server's initialization instructions. Clients that defer tool schemas
 * (Claude Code's tool search) show the model only tool names and these instructions at session
 * start, so they carry the intent map: when each tool is worth a call, and when it is not.
 */
export declare const SERVER_INSTRUCTIONS = "Comforge: this repository's engineering history, initiative state and governed delivery.";
/**
 * A server's initialization instructions: the intent lines its listed tools support, when not
 * to use it, the repositories, and what it left out. They describe; they never grant anything.
 */
export declare function instructionsFor(toolset: Toolset | undefined, repositories: readonly string[], tools?: readonly ToolName[], omittedTracker?: readonly ToolName[], 
/** False: every repository is served without a checkout, so nothing local can be resumed. */
checkouts?: boolean): string;
/** The private cache hint for the per-principal listings, or none (the SDK default, ttl 0). */
export declare function discoveryCacheHints(ttlMs: number | undefined): Partial<Record<"tools/list" | "server/discover", CacheHint>> | undefined;
/** The comforge server: a new McpServer with exactly the native tools (`registerComforgeTools`). */
export declare function createComforgeMcpServer(options: ComforgeMcpOptions): McpServer;
/** What `registerComforgeTools` registered, for the host's own discovery and audit. */
export interface RegisteredComforgeTools {
    tools: readonly ToolName[];
    /** The text a host may add to its own server instructions. */
    instructions: string;
}
export declare function registerComforgeTools(server: McpServer | ToolRegistrar, options: ComforgeMcpOptions): RegisteredComforgeTools;
/**
 * The host's dispatch feed for one repository and principal, or null. As for knowledge: a
 * principal outside the allowlist never reaches the host, and a throwing host is "no feed".
 */
export declare function dispatchFeed(host: DispatchHost | undefined, binding: {
    id: string;
    owner: string;
    name: string;
}, principal: Principal): DispatchFeed | null;
