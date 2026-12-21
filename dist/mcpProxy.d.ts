/**
 * Issue #175, owner revision 2 (R8): a host-owned MCP proxy that enforces a repository policy's
 * tool allowlist, whatever the server says about itself.
 *
 * It sits between the agent's client and one MCP server on stdio (newline-delimited JSON-RPC)
 * and admits only:
 * - the session's plumbing: `initialize`, `ping`, and notifications;
 * - `tools/list`, whose answer it filters to the allowlisted tools that pass its checks;
 * - `tools/call` of a tool it admitted from a listing in this session, nothing else.
 *
 * A listed tool is admitted only if the policy names it, the server does not mark it destructive
 * (`annotations.destructiveHint: true`), and, when the policy pins it, its input schema has the
 * pinned digest. Server metadata never grants anything: a hint can only make the proxy refuse.
 * Resources, prompts, completion and anything else the client asks are refused; requests the
 * server makes of the client (sampling, roots, elicitation) are refused to the server and never
 * reach the agent. Refusals are JSON-RPC errors with a fixed message.
 *
 * What it is not: a guarantee that an admitted tool only reads. Admitting a tool is the operator's
 * decision that it does; the proxy makes sure nothing else is called.
 */
export interface McpProxyPolicy {
    /** Tool names the agent may call. */
    allow: readonly string[];
    /** Optional: tool name → SHA-256 of its input schema (canonical JSON). */
    pins?: Readonly<Record<string, string>>;
}
/** The digest a pin is compared with: SHA-256 of the canonical JSON of a tool's input schema. */
export declare const toolSchemaDigest: (inputSchema: unknown) => string;
export declare const PROXY_REFUSAL = -32001;
/**
 * 0.8.0 (issue #206 R4): what the proxy observed of one tool call: the tool, and how it ended.
 * `refused`: the proxy refused it (never reached the server); `failed`: the server answered an
 * error, or a result marked `isError`; `succeeded`: any other result. Never arguments or results.
 */
export interface ToolCallObservation {
    tool: string;
    outcome: "succeeded" | "failed" | "refused";
    /** Milliseconds from the call to its answer (absent for a refusal). */
    ms?: number;
    /** 0.8.0 (issue #206 R5): the call's JSON-RPC id, to correlate it (never kept as is). */
    id?: string | number | null;
}
export interface McpProxy {
    /** A message from the agent's client; forwarded or answered. */
    fromClient(message: unknown): void;
    /** A message from the server; forwarded (filtered) or refused. */
    fromServer(message: unknown): void;
    /** What was admitted and refused in this session (names only). */
    inventory(): {
        admitted: string[];
        refused: {
            tool: string;
            reason: string;
        }[];
    };
}
export declare function createMcpProxy(policy: McpProxyPolicy, io: {
    toClient(message: unknown): void;
    toServer(message: unknown): void;
    /** 0.8.0: each tool call it saw, as it ended (issue #206 R4). */
    observe?(call: ToolCallObservation): void;
    now?(): number;
}): McpProxy;
