import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { Principal } from "../src/contracts.ts";
import { createHttpHandler, type HttpOptions } from "../src/http.ts";
import { createWorld, principal, readRpc, type World } from "./harness.ts";

// Streamable HTTP: every check happens before an MCP message is parsed, and (0.16.0) every
// request is served statelessly for the principal it authenticated as, in either protocol era.

let world: World;
afterEach(() => world?.dispose());

const HOST = "mcp.example.test";
const ORIGIN = "https://agent.example.test";
const TOKENS: Record<string, Principal> = {
  "token-reader": principal(["read-only"]),
  "token-other": { id: "other", profiles: ["read-only"], repositories: "*" },
  "token-publisher": { id: "pub", profiles: ["executor", "publisher"], repositories: "*" },
};

function handler(extra: Partial<HttpOptions> = {}) {
  return createHttpHandler({
    repositories: [world.binding],
    host: world.host(),
    authenticate: (req) =>
      TOKENS[(req.headers.get("authorization") ?? "").replace(/^Bearer /, "")] ?? null,
    allowedHosts: [HOST],
    allowedOrigins: [ORIGIN],
    challenge:
      'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource"',
    ...extra,
  });
}

const rpc = (method: string, params: Record<string, unknown> = {}, id: number | null = 1) =>
  JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params });

function request(body: string | null, headers: Record<string, string> = {}, method = "POST") {
  return new Request(`https://${HOST}/mcp`, {
    method,
    headers: {
      host: HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer token-reader",
      ...headers,
    },
    ...(body === null ? {} : { body }),
  });
}

const INIT = rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "t", version: "0" },
});

/** A 2025-era client's opening: `initialize`, then `initialized`. No session id is issued. */
async function session(h: ReturnType<typeof handler>, token = "token-reader") {
  const r = await h.handle(request(INIT, { authorization: `Bearer ${token}` }));
  expect(r.status).toBe(200);
  expect(r.headers.get("mcp-session-id")).toBeNull();
  const headers = {
    authorization: `Bearer ${token}`,
    "mcp-protocol-version": "2025-06-18",
  };
  await h.handle(request(rpc("notifications/initialized", {}, null), headers));
  return { headers };
}

describe("checks before any MCP message", () => {
  test("host, origin, method, size and authentication, in that order", async () => {
    world = createWorld();
    const h = handler();
    expect((await h.handle(request(INIT, { host: "evil.test" }))).status).toBe(421);
    expect((await h.handle(request(INIT, { origin: "https://evil.test" }))).status).toBe(403);
    expect((await h.handle(request(INIT, {}, "PUT"))).status).toBe(405);
    expect((await h.handle(request(INIT, { "content-length": "5000000" }))).status).toBe(413);
    const anonymous = await h.handle(request(INIT, { authorization: "" }));
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata");
    expect((await h.handle(request(INIT, { authorization: "Bearer forged" }))).status).toBe(401);
    expect(h.sessions()).toBe(0);
  });

  test("a malformed principal from authentication is treated as no principal", async () => {
    world = createWorld();
    const h = handler({
      authenticate: () => ({ id: "", profiles: ["root"], repositories: "*" }) as never,
    });
    expect((await h.handle(request(INIT))).status).toBe(401);
  });

  test("a body that is not JSON-RPC is refused by the transport without a session", async () => {
    world = createWorld();
    const h = handler();
    const r = await h.handle(request("{not json"));
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(h.sessions()).toBe(0);
  });
});

describe("stateless for both eras (0.16.0)", () => {
  test("no session: each request is its own principal's; GET and DELETE are 405; old session ids are ignored", async () => {
    world = createWorld();
    const h = handler();
    const { headers } = await session(h);
    const names = async (r: Response) =>
      ((await readRpc(r)) as { result: { tools: { name: string }[] } }).result.tools.map(
        (t) => t.name,
      );
    const reader = await names(await h.handle(request(rpc("tools/list", {}, 2), headers)));
    expect(reader).toContain("comforge_status");
    expect(reader).not.toContain("comforge_publish_specification");
    // What a client presents besides its credential selects nothing: another principal's
    // request is that principal's listing, and a session id from an earlier server is ignored.
    const other = await names(
      await h.handle(
        request(rpc("tools/list", {}, 3), { ...headers, authorization: "Bearer token-publisher" }),
      ),
    );
    expect(other).toContain("comforge_publish_specification");
    expect(
      await names(
        await h.handle(
          request(rpc("tools/list", {}, 4), { ...headers, "mcp-session-id": crypto.randomUUID() }),
        ),
      ),
    ).toEqual(reader);
    expect((await h.handle(request(null, headers, "GET"))).status).toBe(405);
    expect((await h.handle(request(null, headers, "DELETE"))).status).toBe(405);
    expect(h.sessions()).toBe(0);
  });

  test("the deprecated session limits are accepted and change nothing", async () => {
    world = createWorld();
    const h = handler({ limits: { maxSessions: 1, sessionIdleMs: 1 } });
    await session(h);
    await session(h);
    expect((await h.handle(request(INIT))).status).toBe(200);
  });

  test("answers are private to the principal: never stored by a shared cache", async () => {
    world = createWorld();
    const h = handler();
    const { headers } = await session(h);
    const r = await h.handle(request(rpc("tools/list", {}, 2), headers));
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("vary")?.toLowerCase()).toContain("authorization");
    const refused = await h.handle(request(INIT, { authorization: "" }));
    expect(refused.headers.get("cache-control")).toBe("no-store");
  });

  test('legacy: "reject" makes the endpoint 2026-07-28 only', async () => {
    world = createWorld();
    const h = handler({ legacy: "reject" });
    const r = await h.handle(request(INIT));
    expect(r.status).toBe(400);
    expect(JSON.stringify(await readRpc(r))).toContain("2026-07-28");
  });
});

describe("limits and remote execution", () => {
  test("a 2025-era JSON-RPC batch counts each message against the rate and concurrency limits", async () => {
    world = createWorld();
    const batch = (n: number) =>
      JSON.stringify(
        Array.from({ length: n }, (_, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          method: "tools/call",
          params: { name: "comforge_capabilities", arguments: {} },
        })),
      );
    const headers = { "mcp-protocol-version": "2025-03-26" };
    const calls: string[] = [];
    const audited = handler({
      limits: { requestsPerMinute: 60, maxConcurrentPerPrincipal: 4 },
      host: world.host({ audit: (e) => calls.push(e.tool) }),
    });
    // Over the concurrency bound in one request: refused before anything runs.
    const big = await audited.handle(request(batch(50), headers));
    expect(big.status).toBe(429);
    expect(await big.text()).toContain("a batch of 50 messages needs 50 of 4");
    expect(calls).toEqual([]);
    // Within it: served, and charged as three requests.
    const small = await audited.handle(request(batch(3), headers));
    expect(small.status).toBe(200);
    expect(calls).toHaveLength(3);
    // The rate window counts messages, not requests.
    const rated = handler({ limits: { requestsPerMinute: 2, maxConcurrentPerPrincipal: 4 } });
    expect((await rated.handle(request(batch(3), headers))).status).toBe(429);
  });

  test("per-principal rate limit", async () => {
    world = createWorld();
    const h = handler({ limits: { requestsPerMinute: 3 } });
    const { headers } = await session(h);
    // initialize + initialized used two of three.
    expect((await h.handle(request(rpc("tools/list", {}, 2), headers))).status).toBe(200);
    expect((await h.handle(request(rpc("tools/list", {}, 3), headers))).status).toBe(429);
    // Another principal has its own window.
    expect((await h.handle(request(INIT, { authorization: "Bearer token-other" }))).status).toBe(
      200,
    );
  });

  test("without host isolation, an executor-publisher discovers no executing tool and cannot call one", async () => {
    world = createWorld();
    const h = handler();
    const { headers } = await session(h, "token-publisher");
    const listed = (await readRpc(await h.handle(request(rpc("tools/list", {}, 2), headers)))) as {
      result: { tools: { name: string }[] };
    };
    const names = listed.result.tools.map((t) => t.name);
    for (const n of [
      "comforge_start",
      "comforge_verify",
      "comforge_deliver",
      "comforge_recover",
      "comforge_cleanup",
    ])
      expect(names).not.toContain(n);
    const called = (await readRpc(
      await h.handle(
        request(
          rpc(
            "tools/call",
            { name: "comforge_start", arguments: { repository: "widgets", initiative: "ACME-1" } },
            3,
          ),
          headers,
        ),
      ),
    )) as { result?: { isError?: boolean }; error?: unknown };
    expect(called.error ?? called.result?.isError).toBeTruthy();
    expect((await world.cli(["status"])).json.initiatives).toEqual([]);
  });

  test("a tool result over HTTP never shows the host's paths", async () => {
    world = createWorld();
    const h = handler({ isolation: { id: "test-vm", runtime: (b) => world.rt(b.root) } });
    const { headers } = await session(h, "token-publisher");
    const issue = world.specIssue("ACME-1");
    const started = (await readRpc(
      await h.handle(
        request(
          rpc(
            "tools/call",
            {
              name: "comforge_start",
              arguments: { repository: "widgets", initiative: "ACME-1", issue },
            },
            2,
          ),
          headers,
        ),
      ),
    )) as { result: { content: { text: string }[]; isError?: boolean } };
    const text = started.result.content[0]?.text ?? "";
    expect(started.result.isError).toBeUndefined();
    expect(text).toContain("<host>");
    expect(text).not.toContain(world.root);
  });
});

describe("an authenticator that consumes the body", () => {
  test("is refused with 400 before any server is built, never thrown", async () => {
    world = createWorld();
    const h = handler({
      authenticate: async (req) => {
        await req.text();
        return principal(["read-only"]);
      },
    });
    const r = await h.handle(request(rpc("tools/list", {}, 2)));
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("authenticate must not read it");
  });
});

describe("no per-request retention (SDK 2.5.0 legacy leg)", () => {
  // SDK 2.5.0 leaves a once-only teardown listener on each request's signal. Where that signal
  // outlives the request (Node 26.13 shares one between requests; an in-process client passes one
  // for all its requests), every served instance stays reachable: about 240 KB a request here.
  // perRequest.ts gives each exchange its own signal and aborts it at the end. Measured under the
  // Node on PATH (the CI matrix runs 22, 24 and 26), where the executable runs.
  for (const mode of ["own", "shared"] as const)
    test(`a long run of 2025-era requests does not grow the heap (${mode} caller signal)`, () => {
      const r = Bun.spawnSync(
        [
          "node",
          "--expose-gc",
          path.join(import.meta.dir, "fixtures", "retention.ts"),
          "1500",
          mode,
        ],
        { timeout: 120_000 },
      );
      expect(r.exitCode).toBe(0);
      const { grownBytes } = JSON.parse(r.stdout.toString()) as { grownBytes: number };
      expect(grownBytes).toBeLessThan(25 * 1024 * 1024);
    }, 130_000);
});

describe("a concurrency slot is held until the call's work is done", () => {
  test("a 2026-07-28 client that disconnects does not free its slot while the tool still runs", async () => {
    world = createWorld();
    const { HANDLERS } = await import("../src/tools.ts");
    const { Client, StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
    const original = HANDLERS.comforge_capabilities;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started: () => void = () => {};
    const running = new Promise<void>((r) => {
      started = r;
    });
    // A handler that ignores cancellation, as most reads do.
    (HANDLERS as Record<string, unknown>).comforge_capabilities = async (...a: unknown[]) => {
      started();
      await gate;
      return (original as (...x: unknown[]) => unknown)(...a);
    };
    try {
      const h = handler({ limits: { maxConcurrentPerPrincipal: 1 } });
      const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const r = new Request(input, init);
        r.headers.set("host", HOST);
        r.headers.set("authorization", "Bearer token-reader");
        return h.handle(r);
      };
      const c = new Client(
        { name: "t", version: "0" },
        { versionNegotiation: { mode: { pin: "2026-07-28" } } },
      );
      await c.connect(new StreamableHTTPClientTransport(new URL(`https://${HOST}/mcp`), { fetch }));
      const abort = new AbortController();
      const pending = c.callTool(
        { name: "comforge_capabilities", arguments: {} },
        { signal: abort.signal },
      );
      await running;
      abort.abort();
      await expect(pending).rejects.toThrow();
      // The work is still running: the principal's only slot is still taken.
      expect((await h.handle(request(rpc("tools/list", {}, 9)))).status).toBe(429);
      release();
      await new Promise((r) => setTimeout(r, 50));
      expect((await h.handle(request(INIT))).status).toBe(200);
      await c.close();
    } finally {
      (HANDLERS as Record<string, unknown>).comforge_capabilities = original;
      release();
    }
  });
});
