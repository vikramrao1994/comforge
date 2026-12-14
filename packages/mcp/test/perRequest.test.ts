import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  Client,
  type FetchLike,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Principal } from "../src/contracts.ts";
import { createPrincipalServing, type PrincipalServing } from "../src/perRequest.ts";
import { readRpc } from "./harness.ts";

// #155 (#158 B): `serve` must work with a request that is not this runtime's
// own `Request`. Under `next start` on Bun a route handler's request, its headers, body stream and
// signal are other classes; Bun reads a foreign object handed to `new Request(x, init)` as a URL
// (a bodiless GET, 405 for every call) and refuses a foreign signal outright. Every test before
// this file built its requests with the runtime's own `Request`, which is why none failed.

const ALICE: Principal = { id: "alice", profiles: ["read-only"], repositories: "*" };
const URL_ = "https://mcp.example.test/mcp";

/** A server of one tool: the transport is under test here, not the comforge tools. */
function echoServer(principal: Principal) {
  const server = new McpServer({ name: "echo", version: "1.0.0" });
  server.registerTool(
    "echo",
    { description: "echo", inputSchema: z.object({ text: z.string() }) },
    async ({ text }) => ({ content: [{ type: "text", text: `${principal.id}:${text}` }] }),
  );
  return server;
}

const serving = (extra: Partial<Parameters<typeof createPrincipalServing>[0]> = {}) =>
  createPrincipalServing({ build: (p) => echoServer(p), ...extra });

// --- foreign request fixtures ------------------------------------------------------------------

type Mode = "native" | "structural" | "realm" | "unbranded";

/** A signal that is not an AbortSignal: what a framework or another realm hands the route. */
function foreignSignal() {
  const listeners = new Set<() => void>();
  return {
    aborted: false,
    reason: undefined as unknown,
    addEventListener(_type: string, l: () => void) {
      listeners.add(l);
    },
    removeEventListener(_type: string, l: () => void) {
      listeners.delete(l);
    },
    abort(reason: unknown = new Error("aborted")) {
      this.aborted = true;
      this.reason = reason;
      for (const l of [...listeners]) l();
    },
    listeners,
  };
}

/** A body stream that is not a ReadableStream: `getReader()` over chunks, optionally delayed. */
function foreignStream(chunks: Uint8Array[], delayMs = 0) {
  let i = 0;
  const stream = {
    locked: false,
    getReader() {
      stream.locked = true;
      return {
        async read() {
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          return i < chunks.length
            ? { done: false, value: chunks[i++] as Uint8Array }
            : { done: true, value: undefined };
        },
        releaseLock() {
          stream.locked = false;
        },
        async cancel() {
          i = chunks.length;
        },
      };
    },
  };
  return stream;
}

/**
 * The same request rebuilt so nothing in it is native: a plain object with Map-backed headers, a
 * `getReader()` body and a plain-object signal (`structural`), or the same built inside another
 * V8 context, whose objects have that realm's prototypes (`realm`).
 */
const REALM = vm.createContext({});
const makeInRealm = vm.runInContext(
  `(function make(url, method, entries, chunks, signal) {
    const map = new Map(entries.map(([k, v]) => [k.toLowerCase(), v]));
    const headers = {
      get: (k) => (map.has(k.toLowerCase()) ? map.get(k.toLowerCase()) : null),
      has: (k) => map.has(k.toLowerCase()),
      forEach: (f) => map.forEach((v, k) => f(v, k)),
      [Symbol.iterator]: () => map.entries(),
      entries: () => map.entries(),
    };
    let i = 0;
    const body = chunks === null ? null : {
      locked: false,
      getReader() {
        body.locked = true;
        return {
          read: async () => (i < chunks.length ? { done: false, value: new Uint8Array(chunks[i++]) } : { done: true }),
          releaseLock() { body.locked = false; },
          cancel: async () => { i = chunks.length; },
        };
      },
    };
    return { url, method, headers, body, bodyUsed: false, signal };
  })`,
  REALM,
) as (
  url: string,
  method: string,
  entries: [string, string][],
  chunks: number[][] | null,
  signal: unknown,
) => Request;

async function foreignOf(
  request: Request,
  mode: Mode,
  options: { signal?: unknown; delayMs?: number; chunkBytes?: number; dropLength?: boolean } = {},
): Promise<Request> {
  if (mode === "native") return request;
  const bytes = request.body ? new Uint8Array(await request.arrayBuffer()) : null;
  const size = options.chunkBytes ?? 7;
  const chunks: Uint8Array[] = [];
  if (bytes) for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
  const entries = [...request.headers.entries()].filter(
    ([k]) => !(options.dropLength && k === "content-length"),
  );
  const signal = options.signal ?? foreignSignal();
  if (mode === "realm")
    return makeInRealm(
      request.url,
      request.method,
      entries,
      bytes ? chunks.map((c) => [...c]) : null,
      signal,
    );
  const map = new Map(entries);
  if (mode === "unbranded") {
    // What `next start` on Bun hands a route: `Request.prototype` in its chain, so `instanceof
    // Request` holds, but not a real instance (the built-in getters refuse it). Its own fields are
    // public properties, its body and signal native.
    const body = bytes ? new Blob([bytes]).stream() : null;
    const fields = {
      url: request.url,
      method: request.method,
      headers: new Headers(entries),
      body,
      bodyUsed: false,
      signal: new AbortController().signal,
    };
    const unbranded = Object.create(Request.prototype);
    for (const [k, v] of Object.entries(fields)) Object.defineProperty(unbranded, k, { value: v });
    return unbranded as Request;
  }
  return {
    url: request.url,
    method: request.method,
    headers: {
      get: (k: string) => map.get(k.toLowerCase()) ?? null,
      has: (k: string) => map.has(k.toLowerCase()),
      forEach: (f: (v: string, k: string) => void) => {
        for (const [k, v] of map) f(v, k);
      },
      entries: () => map.entries(),
      [Symbol.iterator]: () => map.entries(),
    },
    body: bytes ? foreignStream(chunks, options.delayMs) : null,
    bodyUsed: false,
    signal,
  } as unknown as Request;
}

/** A real SDK client whose every request reaches `serve` as `mode` requests. */
async function clientOf(s: PrincipalServing, era: "legacy" | "modern", mode: Mode) {
  const fetch: FetchLike = async (input, init) => {
    const native = new Request(input, init);
    return s.serve(await foreignOf(native, mode), ALICE);
  };
  const c = new Client(
    { name: "t", version: "0" },
    era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
  );
  await c.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch }));
  return c;
}

const rpc = (method: string, params: Record<string, unknown> = {}, id: number | null = 1) =>
  JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params });
const LEGACY_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-06-18",
};
const INIT = rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "t", version: "0" },
});
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: "POST", headers: { ...LEGACY_HEADERS, ...headers }, body });

describe("serve accepts a request that is not this runtime's own (#155)", () => {
  for (const mode of ["native", "structural", "realm", "unbranded"] as const)
    for (const era of ["legacy", "modern"] as const)
      test(`${mode} request, ${era} era: discovery, listing and a call are served, never 405 or 500`, async () => {
        const s = serving();
        const c = await clientOf(s, era, mode);
        expect(c.getProtocolEra()).toBe(era);
        expect((await c.listTools()).tools.map((t) => t.name)).toEqual(["echo"]);
        const r = await c.callTool({ name: "echo", arguments: { text: "hi" } });
        expect((r.content as { text: string }[])[0]?.text).toBe("alice:hi");
        await c.close();
        await s.close();
      });

  test("a foreign body that arrives slowly, in small chunks, is read whole", async () => {
    const s = serving();
    const r = await s.serve(
      await foreignOf(post(INIT), "structural", { delayMs: 5, chunkBytes: 3 }),
      ALICE,
    );
    expect(r.status).toBe(200);
    expect((await readRpc(r)).result.serverInfo.name).toBe("echo");
  });

  test("a body without Content-Length, and one whose declared length the copy no longer carries", async () => {
    const s = serving();
    const bare = await s.serve(await foreignOf(post(INIT), "realm", { dropLength: true }), ALICE);
    expect(bare.status).toBe(200);
    // A stale length (the body was re-encoded upstream): the copy carries its own, not this one.
    const stale = await s.serve(
      await foreignOf(post(INIT, { "content-length": "3" }), "structural"),
      ALICE,
    );
    expect(stale.status).toBe(200);
  });

  test("bodyless methods and notifications keep their meaning: GET and DELETE 405, a notification 202", async () => {
    const s = serving();
    for (const method of ["GET", "DELETE"]) {
      const r = await s.serve(
        await foreignOf(new Request(URL_, { method, headers: LEGACY_HEADERS }), "structural"),
        ALICE,
      );
      expect(r.status).toBe(405);
      expect(r.headers.get("cache-control")).toBe("private, no-store");
    }
    const note = await s.serve(
      await foreignOf(post(rpc("notifications/initialized", {}, null)), "realm"),
      ALICE,
    );
    expect(note.status).toBe(202);
    expect(await note.text()).toBe("");
  });

  test("an oversize foreign body is 413 by its declared length (nothing read) and by what arrives", async () => {
    const s = serving({ maxBodyBytes: 2_000 });
    const big = rpc("tools/call", { name: "echo", arguments: { text: "x".repeat(5_000) } });
    let reads = 0;
    const declared = (await foreignOf(
      post(big, { "content-length": String(big.length) }),
      "structural",
    )) as unknown as {
      body: { getReader(): { read(): Promise<unknown> } };
    };
    const original = declared.body.getReader.bind(declared.body);
    declared.body.getReader = () => {
      const reader = original();
      return {
        ...reader,
        read: () => {
          reads++;
          return reader.read();
        },
      };
    };
    const r1 = await s.serve(declared as unknown as Request, ALICE);
    expect(r1.status).toBe(413);
    expect(reads).toBe(0);
    const r2 = await s.serve(await foreignOf(post(big), "realm", { dropLength: true }), ALICE);
    expect(r2.status).toBe(413);
    const body = await r2.json();
    expect(body.error.code).toBe(-32000);
    expect(body.error.message).toContain("2000 bytes");
  });

  test("a foreign body that fails while read is a parse error, not a thrown exception", async () => {
    const s = serving();
    const req = (await foreignOf(post(INIT), "structural")) as unknown as { body: unknown };
    req.body = {
      locked: false,
      getReader: () => ({
        read: async () => {
          throw new Error("connection reset");
        },
        releaseLock() {},
        cancel: async () => {},
      }),
    };
    const r = await s.serve(req as unknown as Request, ALICE);
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe(-32700);
  });

  test("a foreign request whose body was already read is refused with 400, never thrown", async () => {
    const s = serving();
    const req = (await foreignOf(post(INIT), "structural")) as unknown as { bodyUsed: boolean };
    req.bodyUsed = true;
    const r = await s.serve(req as unknown as Request, ALICE);
    expect(r.status).toBe(400);
  });

  test("a foreign signal is followed and its listener removed when the exchange ends", async () => {
    const s = serving();
    const signal = foreignSignal();
    const r = await s.serve(await foreignOf(post(INIT), "structural", { signal }), ALICE);
    expect(r.status).toBe(200);
    expect(signal.listeners.size).toBe(0);
  });

  test("a caller signal already aborted cancels the exchange; signal: null serves it whole", async () => {
    // A framework signal that aborts once the body is read (reported downstream, unproven in
    // production) would cut a 2026-07-28 exchange short: the host can opt out of following it.
    const s = serving();
    const aborted = foreignSignal();
    aborted.abort();
    const discover = () =>
      new Request(URL_, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "server/discover",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "server/discover",
          params: {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
    const followed = await s.serve(
      await foreignOf(discover(), "structural", { signal: aborted }),
      ALICE,
    );
    expect(followed.status).not.toBe(200);
    const own = await s.serve(
      await foreignOf(discover(), "structural", { signal: aborted }),
      ALICE,
      {
        signal: null,
      },
    );
    expect(own.status).toBe(200);
  });

  test("concurrent foreign requests of several principals are each served as their own", async () => {
    const s = createPrincipalServing({ build: (p) => echoServer(p) });
    const call = (id: number, who: string) =>
      foreignOf(
        post(rpc("tools/call", { name: "echo", arguments: { text: `n${id}` } }, id)),
        id % 2 ? "realm" : "structural",
      ).then((r) =>
        s.serve(r, { id: who, profiles: ["read-only"], repositories: "*" }).then(readRpc),
      );
    const answers = await Promise.all(
      Array.from({ length: 16 }, (_, i) => call(i + 1, i % 3 ? "bob" : "carol")),
    );
    for (const [i, a] of answers.entries())
      expect(a.result.content[0].text).toBe(`${i % 3 ? "bob" : "carol"}:n${i + 1}`);
  });

  test("a URL that is not absolute is refused with 400", async () => {
    const s = serving();
    const req = (await foreignOf(post(INIT), "structural")) as unknown as { url: string };
    req.url = "/mcp";
    const r = await s.serve(req as unknown as Request, ALICE);
    expect(r.status).toBe(400);
  });
});

describe("review findings on the rebuilt request (#158 revision)", () => {
  test("a foreign body that stalls ends when the caller's signal aborts, not never", async () => {
    const s = serving();
    const signal = foreignSignal();
    const req = (await foreignOf(post(INIT), "structural", { signal })) as unknown as {
      body: unknown;
    };
    let cancelled = false;
    req.body = {
      locked: false,
      getReader: () => ({
        read: () => new Promise(() => {}),
        releaseLock() {},
        cancel: async () => {
          cancelled = true;
        },
      }),
    };
    const answer = s.serve(req as unknown as Request, ALICE);
    setTimeout(() => signal.abort(), 30);
    const r = await Promise.race([
      answer,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
    ]);
    expect(r).not.toBeNull();
    expect((r as Response).status).toBe(400);
    expect(cancelled).toBe(true);
    expect(signal.listeners.size).toBe(0);
  });

  test("a body readable only whole is read only with a declared length within the bound", async () => {
    const s = serving({ maxBodyBytes: 2_000 });
    const bytes = new TextEncoder().encode(INIT);
    let reads = 0;
    const whole = (length: string | null) =>
      ({
        url: URL_,
        method: "POST",
        headers: new Map(
          Object.entries({
            ...LEGACY_HEADERS,
            ...(length === null ? {} : { "content-length": length }),
          }),
        ),
        bodyUsed: false,
        arrayBuffer: async () => {
          reads++;
          return bytes.buffer;
        },
      }) as unknown as Request;
    expect((await s.serve(whole(null), ALICE)).status).toBe(411);
    expect(reads).toBe(0);
    expect((await s.serve(whole(String(bytes.length)), ALICE)).status).toBe(200);
  });

  test("a reader whose cancel throws still answers 413", async () => {
    const s = serving({ maxBodyBytes: 10 });
    const req = (await foreignOf(post(INIT), "structural", { dropLength: true })) as unknown as {
      body: { getReader(): Record<string, unknown> };
    };
    const original = req.body.getReader.bind(req.body);
    req.body.getReader = () => ({
      ...original(),
      cancel: () => {
        throw new Error("cannot cancel");
      },
    });
    expect((await s.serve(req as unknown as Request, ALICE)).status).toBe(413);
  });

  test("a method Fetch refuses is a 405 envelope, never a thrown error", async () => {
    const s = serving();
    for (const method of ["TRACE", "CONNECT", "BAD METHOD"]) {
      const req = (await foreignOf(
        new Request(URL_, { headers: LEGACY_HEADERS }),
        "structural",
      )) as unknown as {
        method: string;
      };
      req.method = method;
      const r = await s.serve(req as unknown as Request, ALICE);
      expect(r.status).toBe(405);
      expect((await r.json()).jsonrpc).toBe("2.0");
    }
  });

  test("hop-by-hop headers and a content encoding do not reach the copy", async () => {
    let seen: Record<string, string> = {};
    const s = createPrincipalServing({
      build: (p) => {
        const server = echoServer(p);
        return server;
      },
    });
    const req = (await foreignOf(
      post(INIT, {
        connection: "keep-alive, x-secret",
        "content-encoding": "gzip",
        te: "trailers",
        upgrade: "h2c",
      }),
      "structural",
    )) as unknown as Request;
    const original = globalThis.Request;
    // The copy is built with this runtime's Request: observe its headers.
    globalThis.Request = class extends original {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        if (init?.headers) seen = Object.fromEntries(new Headers(init.headers).entries());
      }
    } as typeof Request;
    try {
      expect((await s.serve(req, ALICE)).status).toBe(200);
    } finally {
      globalThis.Request = original;
    }
    for (const h of ["connection", "content-encoding", "te", "upgrade"])
      expect(seen[h]).toBeUndefined();
    expect(seen["content-type"]).toBe("application/json");
  });
});

describe("one SDK copy (#158 B)", () => {
  test("a server from a real second copy of the SDK: 2025 still served, 2026-07-28 failure names the cause", async () => {
    // What a bundler that inlines a second copy of @modelcontextprotocol/server produces: the same
    // SDK, loaded again from another path, so its McpServer is another class.
    const sdk = path.dirname(
      path.dirname(Bun.resolveSync("@modelcontextprotocol/server", import.meta.dir)),
    );
    const cache = path.join(sdk, "..", "..", ".cache");
    mkdirSync(cache, { recursive: true });
    const copyDir = mkdtempSync(path.join(cache, "sdk-copy-"));
    try {
      cpSync(sdk, copyDir, { recursive: true, dereference: true });
      const second = (await import(path.join(copyDir, "dist", "index.mjs"))) as {
        McpServer: typeof McpServer;
      };
      expect(second.McpServer).not.toBe(McpServer);
      const s = createPrincipalServing({
        build: () => new second.McpServer({ name: "copy", version: "1" }),
      });
      expect((await s.serve(post(INIT), ALICE)).status).toBe(200);
      const modern = await s.serve(
        new Request(URL_, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2026-07-28",
            "mcp-method": "server/discover",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "server/discover",
            params: {
              _meta: {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" },
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          }),
        }),
        ALICE,
      );
      expect(modern.status).toBe(500);
      expect((await modern.json()).error.message).toContain(
        "another copy of @modelcontextprotocol/server",
      );
      expect(modern.headers.get("cache-control")).toBe("private, no-store");
    } finally {
      rmSync(copyDir, { recursive: true, force: true });
    }
  });

  test("a server of this copy, subclassed, is served as before", async () => {
    class Mine extends McpServer {}
    const s = createPrincipalServing({ build: () => new Mine({ name: "m", version: "1" }) });
    expect((await s.serve(post(INIT), ALICE)).status).toBe(200);
  });
});
