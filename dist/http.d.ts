/**
 * Streamable HTTP for comforge-mcp, as a web-standard `(Request) => Promise<Response>`
 * handler the host mounts in its own HTTP server (Node, Bun, Deno, a framework route).
 *
 * Order of checks, before any MCP message is parsed:
 *   Host allowlist (DNS rebinding) → Origin allowlist → method → body size →
 *   host authentication (a principal or 401) → per-principal rate and concurrency →
 *   `createPrincipalServing` (perRequest.ts), which builds one server for this request's
 *   principal through the SDK's per-request entry.
 *
 * 0.16.0 (SDK v2): stateless for both protocol eras. A 2026-07-28 request carries its own
 * `_meta` envelope and has no session; a 2025-era client (`initialize`) is served per request
 * too, so no `Mcp-Session-Id` is issued and a legacy `GET` (standalone stream) or `DELETE`
 * answers 405, which the 2025 revisions allow. Every request is authenticated and authorized
 * again, so there is no session to hijack and a changed or revoked principal takes effect on its
 * next request; any instance behind a load balancer can answer any request.
 *
 * Authentication is the host's: this module never sees a password, cookie or token format,
 * only the principal `authenticate` returns. Executing tools exist on this transport only
 * with a host `IsolationProvider` (see host.ts).
 */
import type { AppsOptions } from "./apps.ts";
import { type Principal } from "./contracts.ts";
import type { DispatchHost, HostServices, IsolationProvider, KnowledgeHost, RemoteHost, RemoteRepositoryBinding, RepositoryBinding } from "./host.ts";
import { type TaskHost } from "./tasks.ts";
export interface HttpLimits {
    maxBodyBytes: number;
    /** @deprecated 0.16.0: ignored. The handler is stateless and holds no sessions. */
    maxSessions: number;
    /** @deprecated 0.16.0: ignored. The handler is stateless and holds no sessions. */
    sessionIdleMs: number;
    requestsPerMinute: number;
    maxConcurrentPerPrincipal: number;
}
export declare const DEFAULT_HTTP_LIMITS: HttpLimits;
export interface HttpOptions {
    repositories: readonly RepositoryBinding[];
    host: HostServices;
    /**
     * Checkout-free repositories (see ComforgeMcpOptions.remoteRepositories): GitHub evidence reads
     * only, whatever the isolation. Requires `remote`; `repositories` may then be empty.
     */
    remoteRepositories?: readonly RemoteRepositoryBinding[];
    /** The host's trusted-configuration source and credentials for `remoteRepositories`. */
    remote?: RemoteHost;
    /** See ComforgeMcpOptions.knowledge. */
    knowledge?: KnowledgeHost;
    /** See ComforgeMcpOptions.dispatch: read-only dispatch feeds (stateless: no subscriptions). */
    dispatch?: DispatchHost;
    /** The host's authentication: a principal for this request, or null for 401. */
    authenticate(request: Request): Promise<Principal | null> | Principal | null;
    /** Exact `Host` header values served; required, never empty. */
    allowedHosts: readonly string[];
    /** Exact `Origin` values accepted when a request carries one (browsers do). */
    allowedOrigins: readonly string[];
    /** `WWW-Authenticate` value for 401 answers (e.g. a Bearer challenge with resource metadata). */
    challenge?: string;
    isolation?: IsolationProvider;
    /** See ComforgeMcpOptions.compactDiscovery. */
    compactDiscovery?: boolean;
    /** See ComforgeMcpOptions.textContent. */
    textContent?: "full" | "summary";
    /** See ComforgeMcpOptions.tasks; over HTTP the worker must be the host's isolated worker. */
    tasks?: TaskHost;
    /** See ComforgeMcpOptions.apps. */
    apps?: AppsOptions;
    /** See ComforgeMcpOptions.discoveryCacheTtlMs (always a private cache scope). */
    discoveryCacheTtlMs?: number;
    /**
     * 0.16.0: whether 2025-era clients are served (default "stateless") or refused, making the
     * endpoint 2026-07-28 only ("reject").
     */
    legacy?: "stateless" | "reject";
    limits?: Partial<HttpLimits>;
    now?: () => number;
}
export declare const fingerprintOf: (p: Principal) => string;
export interface HttpHandler {
    handle(request: Request): Promise<Response>;
    /** @deprecated 0.16.0: always 0. The handler is stateless and holds no sessions. */
    sessions(): number;
    close(): Promise<void>;
}
export declare function createHttpHandler(options: HttpOptions): HttpHandler;
