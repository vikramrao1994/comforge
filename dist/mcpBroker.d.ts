import { type RemoteServer } from "./mcpRemote.ts";
/**
 * 0.8.0 (issue #206 R5): the dispatcher's own MCP broker, one per attempt.
 *
 * The agent's client is given a relay (the proxy's executable with `--broker`), never the server:
 * the relay passes bytes to this broker over a socket, and the broker, in the dispatcher's own
 * process, starts the real server, filters every message (`createMcpProxy`) and records each
 * tool call it carried or refused. A record exists only because a call went through the broker:
 * nothing the agent writes becomes one. Records stay in the dispatcher's memory until the
 * attempt ends, bound to the attempt, the policy digest and a correlation per call.
 *
 * What that proves depends on the deployment. With the agent under another OS identity (a
 * `dedicated-user` or `container` deployment) it cannot reach the dispatcher's process: the
 * record is `protected`. Under the same user an agent with an unrestricted shell could still
 * tamper with the dispatcher's process: `same-user`, reported as not tamper-resistant. Either
 * way a call the agent makes outside the broker (starting a server itself) is not recorded:
 * coverage is of mediated calls only.
 */
export declare const BROKER_HELLO = "comforge-mcp-broker/v1";
export interface BrokerStdioServer {
    id: string;
    tools: readonly string[];
    pins: Readonly<Record<string, string>>;
    command: string;
    args: readonly string[];
    /** The server's own variables (the policy's `env`), already resolved by the dispatcher. */
    env: Readonly<Record<string, string>>;
}
/** 0.8.0 (R5): a remote server, reached by the broker over Streamable HTTP. */
export interface BrokerRemoteServer {
    id: string;
    tools: readonly string[];
    pins: Readonly<Record<string, string>>;
    remote: RemoteServer;
}
export interface BrokerRecord {
    seq: number;
    attempt: number;
    server: string;
    tool: string;
    outcome: "succeeded" | "failed" | "refused" | "interrupted";
    ms?: number;
    /** SHA-256 of the session and the JSON-RPC id: one per call, never the id itself. */
    correlation: string;
    at: string;
}
export interface McpBroker {
    socket: string;
    /** A fresh secret per server, given to that server's relay only. */
    tokens: Readonly<Record<string, string>>;
    records(): readonly BrokerRecord[];
    /** Sessions refused (a wrong token, an unknown server, a malformed hello). */
    refusedSessions(): number;
    /** Remote failures by reason (never a URL, a header or a body). */
    failures(): readonly {
        server: string;
        reason: string;
    }[];
    close(): Promise<void>;
}
export declare function startMcpBroker(opts: {
    attempt: number;
    servers: readonly (BrokerStdioServer | BrokerRemoteServer)[];
    /** Injectable for tests: the HTTP client and the resolver a remote session uses. */
    fetch?: typeof fetch;
    resolve?: (host: string) => Promise<string[]>;
    /** The dispatcher's environment: only the base set reaches a server, besides its own env. */
    env: Readonly<Record<string, string | undefined>>;
    now?: () => number;
    /** Where the socket lives; a fresh private directory by default (short: socket paths are). */
    dir?: string;
}): Promise<McpBroker>;
