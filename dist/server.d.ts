import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type Principal, type ToolName, type Toolset } from "./contracts.ts";
import { type HostServices, type IsolationProvider, type KnowledgeHost, type RemoteHost, type RemoteRepositoryBinding, type RepositoryBinding } from "./host.ts";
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
}
export declare function permitted(principal: Principal, tool: ToolName): boolean;
/** The tools a principal discovers on a transport. */
export declare function discoverableTools(principal: Principal, transport: "stdio" | "http", isolation?: IsolationProvider, options?: {
    checkouts?: boolean;
    remoteGovernance?: boolean;
    knowledge?: boolean;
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
export declare function instructionsFor(toolset: Toolset | undefined, repositories: readonly string[], tools?: readonly ToolName[], omittedTracker?: readonly ToolName[]): string;
/** The comforge server: a new McpServer with exactly the native tools (`registerComforgeTools`). */
export declare function createComforgeMcpServer(options: ComforgeMcpOptions): McpServer;
/** What `registerComforgeTools` registered, for the host's own discovery and audit. */
export interface RegisteredComforgeTools {
    tools: readonly ToolName[];
    /** The text a host may add to its own server instructions. */
    instructions: string;
}
export declare function registerComforgeTools(server: McpServer, options: ComforgeMcpOptions): RegisteredComforgeTools;
