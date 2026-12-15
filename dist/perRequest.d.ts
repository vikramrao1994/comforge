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
 *  - A request that is not this runtime's own (#155, 0.17.0). A framework's route request, its
 *    headers, body stream and signal may be other classes or another realm's; under `next start`
 *    on Bun the request even passes `instanceof Request` without being one (no brand), so a
 *    request counts as native only by its brand.
 *    `new Request(foreign, init)` reads such an object as a URL on Bun (a bodiless GET: 405 for
 *    every call) and throws on Node, and both refuse a foreign signal. A native request is copied
 *    as before; any other is rebuilt from this runtime's types only: the URL string, the method,
 *    each header, and, for a method with a body, the body's bytes, read through its reader with
 *    the same bound and refusals as the SDK (413 by declared length before reading anything, 413
 *    as soon as more arrives, 400 on a read failure). The copy carries its own length.
 *  - One SDK copy. `build` must return this package's copy's `McpServer`; a server from a second
 *    copy (a bundler that inlined the SDK the package also loads from node_modules) fails only on
 *    2026-07-28 requests, with a TypeError inside the SDK. That failure is answered with a 500
 *    that names the cause; what such a server served before, it still serves.
 */
import { McpServer } from "@modelcontextprotocol/server";
import type { Principal } from "./contracts.ts";
export interface PrincipalServingOptions {
    /** The server for one request's principal: `createComforgeMcpServer`, or your own server with `registerComforgeTools`. */
    build(principal: Principal, exchange: {
        onCall(settled: Promise<unknown>): void;
    }): McpServer | Promise<McpServer>;
    /** 2025-era clients: served statelessly (default) or refused. */
    legacy?: "stateless" | "reject";
    /** Largest request body the SDK reads, in bytes. Default 1,000,000. */
    maxBodyBytes?: number;
}
export interface ServeOptions {
    /**
     * 0.17.0: the signal whose abort cancels this exchange. Default: the request's own, followed
     * whatever its class. `null`: none; the exchange then ends with its work. For a framework whose
     * request signal aborts before the client has gone, which would cut a 2026-07-28 exchange short.
     */
    signal?: AbortSignal | null;
}
export interface PrincipalServing {
    /**
     * Serves one request the host has already authenticated as `principal`. The request may be
     * this runtime's `Request` or any object of its shape (a framework's, another realm's).
     */
    serve(request: Request, principal: Principal, options?: ServeOptions): Promise<Response>;
    /** Aborts 2026-07-28 exchanges in flight; nothing else is held. */
    close(): Promise<void>;
}
export declare function createPrincipalServing(options: PrincipalServingOptions): PrincipalServing;
