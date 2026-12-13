/**
 * Streamable HTTP for comforge-mcp, as a web-standard `(Request) => Promise<Response>`
 * handler the host mounts in its own HTTP server (Node, Bun, Deno, a framework route).
 *
 * Order of checks, before any MCP message is parsed:
 *   Host allowlist (DNS rebinding) → Origin allowlist → method → body size →
 *   host authentication (a principal or 401) → per-principal rate and concurrency →
 *   the SDK's per-request entry (`createMcpHandler`), whose factory builds one server for this
 *   request's principal.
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
import {
  type AuthInfo,
  createMcpHandler,
  isLegacyRequest,
  legacyStatelessFallback,
  type McpRequestContext,
} from "@modelcontextprotocol/server";
import { type Principal, PrincipalSchema } from "./contracts.ts";
import type {
  HostServices,
  IsolationProvider,
  KnowledgeHost,
  RemoteHost,
  RemoteRepositoryBinding,
  RepositoryBinding,
} from "./host.ts";
import { assertIsolation, createComforgeMcpServer, discoveryCacheHints } from "./server.ts";

export interface HttpLimits {
  maxBodyBytes: number;
  /** @deprecated 0.16.0: ignored. The handler is stateless and holds no sessions. */
  maxSessions: number;
  /** @deprecated 0.16.0: ignored. The handler is stateless and holds no sessions. */
  sessionIdleMs: number;
  requestsPerMinute: number;
  maxConcurrentPerPrincipal: number;
}

export const DEFAULT_HTTP_LIMITS: HttpLimits = {
  maxBodyBytes: 1_000_000,
  maxSessions: 32,
  sessionIdleMs: 15 * 60_000,
  requestsPerMinute: 60,
  maxConcurrentPerPrincipal: 4,
};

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

const json = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export const fingerprintOf = (p: Principal) =>
  JSON.stringify([
    p.id,
    [...p.profiles].sort(),
    p.repositories === "*" ? "*" : [...p.repositories].sort(),
  ]);

export interface HttpHandler {
  handle(request: Request): Promise<Response>;
  /** @deprecated 0.16.0: always 0. The handler is stateless and holds no sessions. */
  sessions(): number;
  close(): Promise<void>;
}

export function createHttpHandler(options: HttpOptions): HttpHandler {
  if (options.allowedHosts.length === 0) throw new Error("allowedHosts must name the served host");
  if (options.isolation) assertIsolation(options.isolation);
  if ((options.remoteRepositories?.length ?? 0) > 0 && !options.remote)
    throw new Error("remoteRepositories need a remote host: { trustedConfig, credentials }");
  if (options.legacy !== undefined && options.legacy !== "stateless" && options.legacy !== "reject")
    throw new Error('legacy must be "stateless" or "reject"');
  discoveryCacheHints(options.discoveryCacheTtlMs);
  const limits = { ...DEFAULT_HTTP_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  const inflight = new Map<string, number>();
  /**
   * The principal each in-flight request was authenticated as, keyed by the AuthInfo object this
   * handler created for it. The SDK hands that object to the factory unchanged; nothing a client
   * sends can produce one, so a request the handler did not authenticate builds no server.
   */
  const principals = new WeakMap<AuthInfo, Principal>();

  const factory = ({ authInfo }: McpRequestContext) => {
    const principal = authInfo ? principals.get(authInfo) : undefined;
    if (!principal) throw new Error("comforge-mcp: a request reached the server unauthenticated");
    return createComforgeMcpServer({
      repositories: options.repositories,
      host: options.host,
      principal,
      transport: "http",
      ...(options.remoteRepositories ? { remoteRepositories: options.remoteRepositories } : {}),
      ...(options.remote ? { remote: options.remote } : {}),
      ...(options.isolation ? { isolation: options.isolation } : {}),
      ...(options.knowledge ? { knowledge: options.knowledge } : {}),
      ...(options.compactDiscovery ? { compactDiscovery: true } : {}),
      ...(options.textContent ? { textContent: options.textContent } : {}),
      ...(options.discoveryCacheTtlMs !== undefined
        ? { discoveryCacheTtlMs: options.discoveryCacheTtlMs }
        : {}),
    });
  };
  // 2026-07-28 requests: the SDK's per-request entry, modern only. No change-notification
  // streams: a server's tools never change during its one request, and an open stream would
  // outlive the concurrency bound.
  const modern = createMcpHandler(factory, {
    legacy: "reject",
    maxRequestBodySize: limits.maxBodyBytes,
    maxSubscriptions: 0,
  });
  // 2025-era requests: the SDK's stateless legacy serving, routed here with its own
  // classification (`isLegacyRequest`) instead of through `createMcpHandler`'s built-in leg. In
  // SDK 2.5.0 the built-in leg registers each exchange's teardown on one handler-wide signal and
  // never removes it, so every served instance stays reachable (measured: about 60 KB per
  // request, unbounded); the standalone fallback listens on the request's own signal.
  const legacy =
    (options.legacy ?? "stateless") === "stateless"
      ? legacyStatelessFallback(factory, undefined, { maxRequestBodySize: limits.maxBodyBytes })
      : null;
  const serve = async (request: Request, authInfo: AuthInfo) =>
    legacy &&
    (await isLegacyRequest(request, undefined, { maxRequestBodySize: limits.maxBodyBytes }))
      ? legacy(request, { authInfo })
      : modern.fetch(request, { authInfo });

  const rateLimited = (principalId: string) => {
    const w = windows.get(principalId);
    if (!w || now() - w.start >= 60_000) {
      windows.set(principalId, { start: now(), count: 1 });
      return false;
    }
    w.count += 1;
    return w.count > limits.requestsPerMinute;
  };

  async function handle(request: Request): Promise<Response> {
    const host = request.headers.get("host");
    if (!host || !options.allowedHosts.includes(host)) return json(421, "host not served");
    const origin = request.headers.get("origin");
    if (origin !== null && !options.allowedOrigins.includes(origin))
      return json(403, "origin not allowed");
    if (!["POST", "GET", "DELETE"].includes(request.method))
      return json(405, "method not allowed", { allow: "POST, GET, DELETE" });
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > limits.maxBodyBytes)
      return json(413, "request too large");

    // An authenticator that throws is an ambiguous identity: refused, never guessed.
    let raw: Principal | null;
    try {
      raw = await options.authenticate(request);
    } catch {
      raw = null;
    }
    const parsed = raw ? PrincipalSchema.safeParse(raw) : null;
    if (!parsed?.success)
      return json(
        401,
        "authentication required",
        options.challenge ? { "www-authenticate": options.challenge } : {},
      );
    const principal = parsed.data as Principal;
    if (rateLimited(principal.id)) return json(429, "rate limit", { "retry-after": "60" });
    if ((inflight.get(principal.id) ?? 0) >= limits.maxConcurrentPerPrincipal)
      return json(429, "too many concurrent requests", { "retry-after": "1" });

    // An authenticator that read the body leaves nothing to serve: a clear refusal, not a throw.
    if (request.bodyUsed)
      return json(
        400,
        "the request body was consumed before the handler; authenticate must not read it",
      );
    inflight.set(principal.id, (inflight.get(principal.id) ?? 0) + 1);
    // The SDK listens on the request's signal for the whole exchange. A host that hands in a
    // Request built on a long-lived signal (an in-process client transport passes one for every
    // request) would keep each exchange's server reachable from that signal; the SDK gets a
    // signal of its own per request that follows the caller's, detached when the request ends.
    const controller = new AbortController();
    const follow = () => controller.abort(request.signal.reason);
    if (request.signal.aborted) follow();
    else request.signal.addEventListener("abort", follow, { once: true });
    try {
      const authInfo: AuthInfo = { token: "", clientId: principal.id, scopes: [] };
      principals.set(authInfo, principal);
      const response = await serve(new Request(request, { signal: controller.signal }), authInfo);
      // The answer is complete before the concurrency slot is released: a 2025-era answer is an
      // SSE stream that resolves `fetch` before the tool has finished. Every answer here is one
      // bounded result (no subscriptions, no progress), so reading it whole is bounded too.
      const body = response.body ? await response.arrayBuffer() : null;
      // A listing or result is built for this principal: no shared cache may keep it.
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store");
      headers.append("vary", "authorization");
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      request.signal.removeEventListener("abort", follow);
      inflight.set(principal.id, (inflight.get(principal.id) ?? 1) - 1);
    }
  }

  return {
    handle,
    sessions: () => 0,
    close: () => modern.close(),
  };
}
