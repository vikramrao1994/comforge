import { type RemoteServer } from "./mcpRemote.ts";
/**
 * 0.8.0 (issue #206 R4 §1): what one owner-initiated handshake with an MCP server found:
 * `initialize` then `tools/list`, nothing else, under a deadline. Never automatic.
 *
 * Kept: the server's own name and version, and per tool its name, its read-only and
 * destructive hints and its input-schema digest (the value a policy pin takes). Descriptions
 * and schemas themselves are server text and are not kept. Hints are the server's word, shown
 * as such: they never grant anything (the proxy refuses a destructive tool whatever the policy).
 */
export interface ProbedTool {
    name: string;
    readOnlyHint: boolean | null;
    destructiveHint: boolean | null;
    pin: string;
}
export interface McpProbe {
    schema: "comforge-mcp-probe/v1";
    ok: boolean;
    server: {
        name: string | null;
        version: string | null;
    };
    tools: ProbedTool[];
    /**
     * Why it did not complete: no answer in time, the server exited, or answered off-protocol;
     * for a remote server (0.8.0, R5) also why it was not reached (`remote:<reason>`).
     */
    failure: "timeout" | "exited" | "protocol" | `remote:${string}` | null;
    /** True when the server listed more tools than are kept (200). */
    truncated: boolean;
}
export declare const PROBE_MAX_TOOLS = 200;
export declare function probeResult(initialize: unknown, list: unknown, failure: McpProbe["failure"]): McpProbe;
/**
 * 0.8.0 (issue #206 R5): the owner's handshake with a remote server, made by the dispatcher as
 * its broker would: initialize and tools/list, under a deadline. The credential is used, never
 * returned; a refusal names its reason only.
 */
export declare function probeRemote(server: RemoteServer, env: Readonly<Record<string, string | undefined>>, timeoutMs: number, io?: {
    fetch?: typeof fetch;
    resolve?: (host: string) => Promise<string[]>;
}): Promise<McpProbe>;
