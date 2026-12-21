/**
 * 0.8.0 (issue #206 R5): a remote MCP server over Streamable HTTP, reached by the dispatcher's
 * broker only. The agent never gets its URL's credentials, a token or a session id: its relay
 * talks to the broker, and the broker talks to the server.
 *
 * Bounds: HTTPS only (plain HTTP to a loopback address only when the policy allows loopback,
 * for a local test server); no redirect is followed; a host that resolves to a private,
 * loopback or link-local address is refused unless the policy allows it; each request has a
 * deadline and a response-size cap; at most four requests at once. A 401 is retried once after
 * refreshing an OAuth token (the server refused it before running anything); nothing else is
 * retried, so a tool call is never sent twice.
 */
export type RemoteAuth = {
    kind: "none";
}
/** A bearer token held in the dispatcher's environment under this name. */
 | {
    kind: "bearer";
    secret: string;
}
/** An OAuth refresh-token grant: the refresh token (and a client secret) by variable name. */
 | {
    kind: "oauth";
    tokenUrl: string;
    clientId: string;
    refreshSecret: string;
    clientSecret?: string;
    scope?: string;
};
export interface RemoteServer {
    id: string;
    url: string;
    auth: RemoteAuth;
    /** The owner's explicit choice: a private or loopback destination may be reached. */
    allowPrivate?: boolean;
}
export type RemoteRefusal = "url-not-https" | "destination-private" | "destination-unresolved" | "redirect-refused" | "auth-missing" | "auth-expired" | "auth-refresh-failed" | "response-too-large" | "timeout" | "http-error" | "protocol";
export declare class RemoteMcpError extends Error {
    readonly reason: RemoteRefusal;
    constructor(reason: RemoteRefusal, message: string);
}
/** Private, loopback, link-local, unspecified, CGNAT and unique-local ranges. */
export declare function privateAddress(address: string): boolean;
/** Whether a URL may be reached under the policy; the reason when not. */
export declare function checkDestination(server: Pick<RemoteServer, "url" | "allowPrivate">, resolve?: (host: string) => Promise<string[]>): Promise<RemoteRefusal | null>;
export interface RemoteSession {
    /** Sends one client message; the server's answers arrive through `onMessage`. */
    send(message: unknown): Promise<void>;
    close(): Promise<void>;
}
/**
 * Opens a session with a remote server. `env` holds the secret values by name: they are read
 * here, sent only to the server's own origin (and the token endpoint), and never returned.
 */
export declare function openRemoteSession(opts: {
    server: RemoteServer;
    env: Readonly<Record<string, string | undefined>>;
    onMessage: (message: unknown) => void;
    timeoutMs?: number;
    fetch?: typeof fetch;
    resolve?: (host: string) => Promise<string[]>;
}): Promise<RemoteSession>;
