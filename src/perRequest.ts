/**
 * The one per-request MCP serving path of this package (0.16.0). `createHttpHandler` uses it after
 * its own checks; a host with its own authentication, quotas and routing (a Worker, a web
 * framework route) uses it the same way instead of wiring the SDK itself:
 *
 *   const serving = createPrincipalServing({ build: (principal) => createComforgeMcpServer(…) });
 *   // after the host authenticated the request as `principal`:
 *   return serving.serve(request, principal);
 *
 * What it owns, so no host repeats it:
 *  - Both protocol eras from one SDK entry (`createMcpHandler`): 2026-07-28 per request, 2025-era
 *    statelessly (no `Mcp-Session-Id`; `GET`/`DELETE` answer 405), or refused (`legacy: "reject"`).
 *  - The principal reaches `build` only through an `AuthInfo` object this module created and holds
 *    in a `WeakMap`; nothing a client sends can produce one.
 *  - The request's lifetime. SDK 2.5.0 registers a once-only teardown listener on the request's
 *    signal for every exchange and never removes it. How long that signal lives is the runtime's:
 *    Node 26.13 shares one between requests, and an in-process client passes one long-lived signal
 *    for all of them, so the listeners would keep every served instance reachable. The SDK gets a
 *    signal of its own per request that follows the caller's, and it is aborted once the answer is
 *    complete, which runs and removes that listener.
 *  - The answer is read whole before `serve` resolves: a 2025-era answer is an SSE stream that the
 *    SDK returns before the tool finishes, and a host's concurrency bound must hold until it ends.
 *    The tools send no progress and there are no change-notification streams, so every answer is
 *    one bounded result.
 *  - `Cache-Control: private, no-store` and `Vary: Authorization` on every answer: a listing or
 *    result is built for one principal.
 */
import { type AuthInfo, createMcpHandler, type McpServer } from "@modelcontextprotocol/server";
import type { Principal } from "./contracts.ts";

export interface PrincipalServingOptions {
  /** The server for one request's principal: `createComforgeMcpServer`, or your own server with `registerComforgeTools`. */
  build(
    principal: Principal,
    exchange: { onCall(settled: Promise<unknown>): void },
  ): McpServer | Promise<McpServer>;
  /** 2025-era clients: served statelessly (default) or refused. */
  legacy?: "stateless" | "reject";
  /** Largest request body the SDK reads, in bytes. Default 1,000,000. */
  maxBodyBytes?: number;
}

export interface PrincipalServing {
  /** Serves one request the host has already authenticated as `principal`. */
  serve(request: Request, principal: Principal): Promise<Response>;
  /** Aborts 2026-07-28 exchanges in flight; nothing else is held. */
  close(): Promise<void>;
}

export function createPrincipalServing(options: PrincipalServingOptions): PrincipalServing {
  if (typeof options.build !== "function")
    throw new Error("createPrincipalServing needs build(principal)");
  if (options.legacy !== undefined && options.legacy !== "stateless" && options.legacy !== "reject")
    throw new Error('legacy must be "stateless" or "reject"');
  const principals = new WeakMap<AuthInfo, Principal>();
  /** Each exchange's tool calls, so `serve` resolves only after their work has finished. */
  const calls = new WeakMap<AuthInfo, Promise<unknown>[]>();
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const principal = authInfo ? principals.get(authInfo) : undefined;
      if (!principal) throw new Error("comforge-mcp: a request reached the server unauthenticated");
      const pending = calls.get(authInfo as AuthInfo) as Promise<unknown>[];
      return options.build(principal, { onCall: (settled) => pending.push(settled) });
    },
    {
      legacy: options.legacy ?? "stateless",
      maxRequestBodySize: options.maxBodyBytes ?? 1_000_000,
      // A server's tools are fixed for its one request: no change-notification streams, which
      // would also outlive a host's concurrency bound.
      maxSubscriptions: 0,
    },
  );

  async function serve(request: Request, principal: Principal): Promise<Response> {
    // A body something already read (an authenticator, a body parser) cannot be served again.
    if (request.bodyUsed || request.body?.locked)
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message:
              "the request body was consumed before the handler; authenticate must not read it",
          },
          id: null,
        }),
        {
          status: 400,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    const controller = new AbortController();
    const follow = () => controller.abort(request.signal.reason);
    if (request.signal.aborted) follow();
    else request.signal.addEventListener("abort", follow, { once: true });
    try {
      const authInfo: AuthInfo = { token: "", clientId: principal.id, scopes: [] };
      principals.set(authInfo, principal);
      const pending: Promise<unknown>[] = [];
      calls.set(authInfo, pending);
      let response: Response;
      try {
        response = await handler.fetch(new Request(request, { signal: controller.signal }), {
          authInfo,
        });
      } catch (error) {
        if (closed)
          return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
        throw error;
      }
      const body = response.body ? await response.arrayBuffer().catch(() => null) : null;
      // A client that went away gets its answer early (2026-07-28: closing the stream); the
      // call's work may still run. The exchange ends, and its slot is freed, when that work has.
      await Promise.allSettled(pending);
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
      // The exchange is over: run and remove the SDK's once-only teardown listener.
      controller.abort();
    }
  }

  let closed = false;
  return {
    serve,
    close: () => {
      closed = true;
      return handler.close();
    },
  };
}
