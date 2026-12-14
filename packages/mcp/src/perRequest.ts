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
import { type AuthInfo, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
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

export function createPrincipalServing(options: PrincipalServingOptions): PrincipalServing {
  if (typeof options.build !== "function")
    throw new Error("createPrincipalServing needs build(principal)");
  if (options.legacy !== undefined && options.legacy !== "stateless" && options.legacy !== "reject")
    throw new Error('legacy must be "stateless" or "reject"');
  // The SDK's own rule for its bound: a positive finite number of bytes.
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const principals = new WeakMap<AuthInfo, Principal>();
  /** Each exchange's tool calls, so `serve` resolves only after their work has finished. */
  const calls = new WeakMap<AuthInfo, Promise<unknown>[]>();
  /** Exchanges whose `build` returned a server from another copy of the SDK. */
  const foreignServers = new WeakSet<AuthInfo>();
  const handler = createMcpHandler(
    async ({ authInfo }) => {
      const principal = authInfo ? principals.get(authInfo) : undefined;
      if (!principal) throw new Error("comforge-mcp: a request reached the server unauthenticated");
      const pending = calls.get(authInfo as AuthInfo) as Promise<unknown>[];
      const built = await options.build(principal, { onCall: (settled) => pending.push(settled) });
      // Noted, not refused: such a server served 2025-era requests in 0.16.0 and still does. A
      // failure it causes is answered with the cause.
      if (!(built instanceof McpServer)) foreignServers.add(authInfo as AuthInfo);
      return built;
    },
    {
      legacy: options.legacy ?? "stateless",
      maxRequestBodySize: maxBodyBytes,
      // A server's tools are fixed for its one request: no change-notification streams, which
      // would also outlive a host's concurrency bound.
      maxSubscriptions: 0,
    },
  );

  async function serve(
    request: Request,
    principal: Principal,
    serveOptions: ServeOptions = {},
  ): Promise<Response> {
    // A body something already read (an authenticator, a body parser) cannot be served again.
    const body = (request as { body?: { locked?: unknown } | null }).body;
    if (request.bodyUsed === true || body?.locked === true)
      return jsonError(
        400,
        -32000,
        "the request body was consumed before the handler; authenticate must not read it",
        "no-store",
      );
    const controller = new AbortController();
    const caller =
      serveOptions.signal === null
        ? null
        : ((serveOptions.signal ?? (request as { signal?: unknown }).signal) as SignalLike | null);
    const unfollow = follow(caller, controller);
    try {
      const authInfo: AuthInfo = { token: "", clientId: principal.id, scopes: [] };
      principals.set(authInfo, principal);
      const pending: Promise<unknown>[] = [];
      calls.set(authInfo, pending);
      const copied = await nativeCopy(request, controller.signal, maxBodyBytes);
      if (copied instanceof Response) return copied;
      let response: Response;
      try {
        response = await handler.fetch(copied, { authInfo });
      } catch (error) {
        if (closed)
          return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
        throw error;
      }
      if (foreignServers.has(authInfo) && response.status >= 500)
        return jsonError(500, -32603, FOREIGN_SDK);
      const answer = response.body ? await response.arrayBuffer().catch(() => null) : null;
      // A client that went away gets its answer early (2026-07-28: closing the stream); the
      // call's work may still run. The exchange ends, and its slot is freed, when that work has.
      await Promise.allSettled(pending);
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store");
      headers.append("vary", "authorization");
      // Fetch refuses a body for these statuses, even an empty one.
      const bodyless = NULL_BODY.has(response.status) || !answer || answer.byteLength === 0;
      return new Response(bodyless ? null : answer, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      unfollow();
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

const FOREIGN_SDK =
  "comforge-mcp: build returned a server from another copy of @modelcontextprotocol/server; bundle the SDK once, from the copy @comforge/mcp loads (see the @comforge/mcp bundling contract)";

/** A JSON-RPC error answer, private to its principal unless `cache` says otherwise. */
function jsonError(
  status: number,
  code: number,
  message: string,
  cache = "private, no-store",
): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", "cache-control": cache, vary: "authorization" },
  });
}

/** An abort signal of any class: what `follow` needs of it. */
interface SignalLike {
  aborted?: unknown;
  reason?: unknown;
  addEventListener?(type: "abort", listener: () => void, options?: unknown): void;
  removeEventListener?(type: "abort", listener: () => void): void;
}

/**
 * Makes `controller` follow `signal`, whatever its class: aborted now, or when it aborts. Returns
 * the undo. A signal that cannot be followed is not followed; the exchange then ends with its work.
 */
function follow(signal: SignalLike | null, controller: AbortController): () => void {
  if (!signal || typeof signal !== "object") return () => {};
  const abort = () => controller.abort(signal.reason);
  try {
    if (signal.aborted === true) {
      abort();
      return () => {};
    }
    if (typeof signal.addEventListener !== "function") return () => {};
    signal.addEventListener("abort", abort, { once: true });
  } catch {
    return () => {};
  }
  return () => {
    try {
      signal.removeEventListener?.("abort", abort);
    } catch {}
  };
}

/**
 * Whether `request` is this runtime's own `Request`, by its brand: the built-in `method` getter
 * works only on a real instance. `instanceof` is not enough: under `next start` on Bun the route's
 * request has `Request.prototype` in its chain without being one, and Bun copies such an object
 * as a bodiless GET.
 */
function isNativeRequest(request: unknown): request is Request {
  if (!(request instanceof Request)) return false;
  try {
    Object.getOwnPropertyDescriptor(Request.prototype, "method")?.get?.call(request);
    return true;
  } catch {
    return false;
  }
}

/** Statuses whose answer has no body (Fetch refuses one). */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/** Methods whose request never carries content (Fetch refuses one). */
const BODYLESS = new Set(["GET", "HEAD"]);
/**
 * Headers that describe the original message's framing or its hop, not the copy's: the copy
 * carries its own length, and its body is the bytes as read (a framework hands them decoded).
 */
const DROPPED = new Set([
  "content-length",
  "transfer-encoding",
  "content-encoding",
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade",
  "expect",
]);

/**
 * The request as this runtime's own `Request`, with `signal`: a native one copied as is (its body
 * streams), any other rebuilt from its fields. A rebuilt body is read here, within `maxBytes`, as
 * the SDK would read it; a refusal is the SDK's own answer for the same case.
 */
async function nativeCopy(
  request: Request,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Request | Response> {
  if (isNativeRequest(request)) return new Request(request, { signal });
  const foreign = request as unknown as {
    url?: unknown;
    method?: unknown;
    headers?: unknown;
    body?: unknown;
    arrayBuffer?: () => Promise<ArrayBuffer>;
  };
  let url: string;
  try {
    url = new URL(String(foreign.url)).href;
  } catch {
    return jsonError(400, -32000, "the request URL is not absolute");
  }
  const method = typeof foreign.method === "string" ? foreign.method.toUpperCase() : "GET";
  const headers = new Headers();
  try {
    for (const [name, value] of headerEntries(foreign.headers))
      if (!DROPPED.has(name.toLowerCase())) headers.append(name, value);
  } catch {
    return jsonError(400, -32000, "a request header is not valid");
  }
  // A method Fetch refuses (CONNECT, TRACE, TRACK, or not a token) is not one MCP serves.
  const build = (body?: Uint8Array) => {
    try {
      return new Request(url, {
        method,
        headers,
        signal,
        ...(body && body.byteLength > 0 ? { body: body as Uint8Array<ArrayBuffer> } : {}),
      });
    } catch {
      return jsonError(405, -32000, "Method not allowed.");
    }
  };
  if (BODYLESS.has(method) || (foreign.body == null && typeof foreign.arrayBuffer !== "function"))
    return build();
  const declared = headerOf(foreign.headers, "content-length");
  if (Number(declared) > maxBytes) return tooLarge(maxBytes);
  let bytes: Uint8Array | null | "length-required";
  try {
    bytes = await readBounded(foreign, maxBytes, signal, declared !== null && declared !== "");
  } catch {
    return jsonError(400, -32700, "Parse error: the request body could not be read");
  }
  if (bytes === "length-required")
    return jsonError(
      411,
      -32000,
      "a body that can only be read whole needs a Content-Length within the bound",
    );
  if (bytes === null) return tooLarge(maxBytes);
  return build(bytes);
}

const tooLarge = (maxBytes: number) =>
  jsonError(413, -32000, `Payload Too Large: Request body must not exceed ${maxBytes} bytes`);

/** Every header of a Headers-like object, a Map, an array of pairs or a plain record. */
function headerEntries(headers: unknown): [string, string][] {
  if (!headers || typeof headers !== "object") return [];
  const h = headers as {
    forEach?: (f: (value: unknown, name: unknown) => void) => void;
    [Symbol.iterator]?: () => Iterator<unknown>;
  };
  const out: [string, string][] = [];
  if (typeof h.forEach === "function" && !Array.isArray(headers))
    h.forEach((value, name) => {
      out.push([String(name), String(value)]);
    });
  else if (typeof h[Symbol.iterator] === "function")
    for (const pair of headers as Iterable<unknown>)
      if (Array.isArray(pair) && pair.length === 2) out.push([String(pair[0]), String(pair[1])]);
      else return [];
  else
    for (const [name, value] of Object.entries(headers))
      if (typeof value === "string") out.push([name, value]);
  return out;
}

function headerOf(headers: unknown, name: string): string | null {
  const get = (headers as { get?: (n: string) => unknown } | null)?.get;
  if (typeof get === "function") {
    const v = get.call(headers, name);
    return v == null ? null : String(v);
  }
  return headerEntries(headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
}

/** One chunk of any realm as bytes of this one. */
function chunkBytes(value: unknown): Uint8Array {
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer as ArrayBuffer, value.byteOffset, value.byteLength);
  if (
    value &&
    typeof value === "object" &&
    typeof (value as ArrayBuffer).byteLength === "number" &&
    Object.prototype.toString.call(value) === "[object ArrayBuffer]"
  )
    return new Uint8Array(value as ArrayBuffer);
  throw new Error("a body chunk is not bytes");
}

/**
 * A foreign request's body, at most `maxBytes` (null: more arrived). Read through its reader, or
 * its async iterator, chunk by chunk, each read raced against `signal` (a stalled body ends with
 * the caller, never holds the exchange); or, offering neither, through `arrayBuffer()`, which
 * reads it whole, so only when a length within the bound was declared ("length-required"
 * otherwise). Then copied into this realm.
 */
async function readBounded(
  request: { body?: unknown; arrayBuffer?: () => Promise<ArrayBuffer> },
  maxBytes: number,
  signal: AbortSignal,
  declared: boolean,
): Promise<Uint8Array | null | "length-required"> {
  const body = request.body as {
    getReader?: () => {
      read(): Promise<{ done?: boolean; value?: unknown }>;
      releaseLock?(): void;
      cancel?(reason?: unknown): Promise<unknown>;
    };
    [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
  } | null;
  const parts: Uint8Array[] = [];
  let received = 0;
  const add = (value: unknown) => {
    const part = chunkBytes(value);
    received += part.byteLength;
    if (received > maxBytes) return false;
    parts.push(part.slice());
    return true;
  };
  /** `next()` unless the signal aborts first; an abort rejects. */
  const raced = <T>(next: () => Promise<T>): Promise<T> => {
    if (signal.aborted) return Promise.reject(new Error("aborted"));
    let stop = () => {};
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(new Error("aborted"));
      signal.addEventListener("abort", stop, { once: true });
    });
    return Promise.race([next(), aborted]).finally(() => signal.removeEventListener("abort", stop));
  };
  /** A reader's or iterator's cancel: best effort, never a throw of its own. */
  const quietly = async (cancel: (() => unknown) | undefined) => {
    try {
      await cancel?.();
    } catch {}
  };
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await raced(() => reader.read());
        if (done) break;
        if (value === undefined) continue;
        if (!add(value)) {
          await quietly(() => reader.cancel?.());
          return null;
        }
      }
    } catch (error) {
      await quietly(() => reader.cancel?.());
      throw error;
    } finally {
      try {
        reader.releaseLock?.();
      } catch {}
    }
  } else if (body && typeof body[Symbol.asyncIterator] === "function") {
    const iterator = (body[Symbol.asyncIterator] as () => AsyncIterator<unknown>)();
    try {
      for (;;) {
        const { done, value } = await raced(() => iterator.next());
        if (done) break;
        if (!add(value)) {
          await quietly(() => iterator.return?.());
          return null;
        }
      }
    } catch (error) {
      await quietly(() => iterator.return?.());
      throw error;
    }
  } else if (typeof request.arrayBuffer === "function") {
    if (!declared) return "length-required";
    if (!add(await raced(() => (request.arrayBuffer as () => Promise<ArrayBuffer>)()))) return null;
  } else if (body != null) throw new Error("the request body cannot be read");
  const out = new Uint8Array(received);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
