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
import { type Principal, PrincipalSchema } from "./contracts.ts";
import type {
  DispatchHost,
  HostServices,
  IsolationProvider,
  KnowledgeHost,
  RemoteHost,
  RemoteRepositoryBinding,
  RepositoryBinding,
} from "./host.ts";
import { createPrincipalServing } from "./perRequest.ts";
import { assertIsolation, createComforgeMcpServer, discoveryCacheHints } from "./server.ts";
import { isLocalTaskWorker, limitsOf, stopTasks, type TaskHost } from "./tasks.ts";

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

/** The body, read whole up to `max` bytes; null when it is larger. */
async function readBounded(stream: ReadableStream<Uint8Array>, max: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(new ArrayBuffer(size));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** How many JSON-RPC messages a body carries: a batch's length, otherwise 1. */
function batchSize(body: Uint8Array): number {
  let i = 0;
  while (
    i < body.length &&
    (body[i] === 0x20 || body[i] === 0x0a || body[i] === 0x0d || body[i] === 0x09)
  )
    i++;
  if (body[i] !== 0x5b) return 1;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;
    return Array.isArray(parsed) ? Math.max(1, parsed.length) : 1;
  } catch {
    return 1;
  }
}

export function createHttpHandler(options: HttpOptions): HttpHandler {
  if (options.allowedHosts.length === 0) throw new Error("allowedHosts must name the served host");
  if (options.isolation) assertIsolation(options.isolation);
  if ((options.remoteRepositories?.length ?? 0) > 0 && !options.remote)
    throw new Error("remoteRepositories need a remote host: { trustedConfig, credentials }");
  if (options.legacy !== undefined && options.legacy !== "stateless" && options.legacy !== "reject")
    throw new Error('legacy must be "stateless" or "reject"');
  discoveryCacheHints(options.discoveryCacheTtlMs);
  // The reference worker runs in this process's environment however it is labelled.
  if (options.tasks && isLocalTaskWorker(options.tasks.worker))
    throw new Error("tasks over HTTP need the host's isolated worker, not a local one");
  if (options.tasks) limitsOf(options.tasks);
  const limits = { ...DEFAULT_HTTP_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  const inflight = new Map<string, number>();
  const serving = createPrincipalServing({
    legacy: options.legacy ?? "stateless",
    maxBodyBytes: limits.maxBodyBytes,
    build: (principal, exchange) =>
      createComforgeMcpServer({
        onCall: exchange.onCall,
        repositories: options.repositories,
        host: options.host,
        principal,
        transport: "http",
        ...(options.remoteRepositories ? { remoteRepositories: options.remoteRepositories } : {}),
        ...(options.remote ? { remote: options.remote } : {}),
        ...(options.isolation ? { isolation: options.isolation } : {}),
        ...(options.knowledge ? { knowledge: options.knowledge } : {}),
        ...(options.dispatch ? { dispatch: options.dispatch } : {}),
        ...(options.compactDiscovery ? { compactDiscovery: true } : {}),
        ...(options.textContent ? { textContent: options.textContent } : {}),
        ...(options.discoveryCacheTtlMs !== undefined
          ? { discoveryCacheTtlMs: options.discoveryCacheTtlMs }
          : {}),
        ...(options.tasks ? { tasks: options.tasks } : {}),
        ...(options.apps ? { apps: options.apps } : {}),
      }),
  });

  const rateLimited = (principalId: string, weight: number) => {
    // Expired windows are dropped once there are many, so the map tracks active principals only.
    if (windows.size > 1024)
      for (const [id, x] of windows) if (now() - x.start >= 60_000) windows.delete(id);
    const w = windows.get(principalId);
    if (!w || now() - w.start >= 60_000) {
      windows.set(principalId, { start: now(), count: weight });
      return weight > limits.requestsPerMinute;
    }
    w.count += weight;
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
    // A 2025-03-26 client may send a JSON-RPC batch (up to 100 messages) in one request: each
    // message counts against the rate and the concurrency bound, as its own request would.
    let body: Uint8Array | null = null;
    // A body something already read is left to the serving path, which refuses it.
    if (request.method === "POST" && request.body && !request.bodyUsed && !request.body.locked) {
      body = await readBounded(request.body, limits.maxBodyBytes);
      if (!body) return json(413, "request too large");
    }
    const weight = body ? batchSize(body) : 1;
    if (rateLimited(principal.id, weight)) return json(429, "rate limit", { "retry-after": "60" });
    if ((inflight.get(principal.id) ?? 0) + weight > limits.maxConcurrentPerPrincipal)
      return json(
        429,
        weight > 1
          ? `a batch of ${weight} messages needs ${weight} of ${limits.maxConcurrentPerPrincipal} concurrent requests`
          : "too many concurrent requests",
        { "retry-after": "1" },
      );

    inflight.set(principal.id, (inflight.get(principal.id) ?? 0) + weight);
    try {
      return await serving.serve(
        body ? new Request(request, { body: body as Uint8Array<ArrayBuffer> }) : request,
        principal,
      );
    } finally {
      const left = (inflight.get(principal.id) ?? weight) - weight;
      if (left > 0) inflight.set(principal.id, left);
      else inflight.delete(principal.id);
    }
  }

  return {
    handle,
    sessions: () => 0,
    // Tasks this process runs stop with it: `task-stopped` now, not `worker-lost` later.
    close: async () => {
      await serving.close();
      if (options.tasks) await stopTasks(options.tasks);
    },
  };
}
