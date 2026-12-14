import { afterEach, describe, expect, test } from "bun:test";
import {
  Client,
  type FetchLike,
  ProtocolError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Client as V1Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as V1StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Principal } from "../src/contracts.ts";
import { createHttpHandler, type HttpHandler, type HttpOptions } from "../src/http.ts";
import { type CallContext, HANDLERS } from "../src/tools.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// Wire tests for the two protocol eras over Streamable HTTP (0.16.0, SDK v2): real clients, not
// hand-written JSON-RPC. The 2026-07-28 client is the v2 SDK pinned to that revision (a pin never
// falls back); the 2025-era clients are the v2 SDK's default handshake and the v1 SDK (1.x), the
// one most hosts still ship. Every request crosses the handler's own checks first.

let world: World;
afterEach(() => world?.dispose());

const HOST = "mcp.example.test";
const URL_ = new URL(`https://${HOST}/mcp`);
const TOKENS: Record<string, Principal> = {
  reader: principal(["read-only"]),
  publisher: { id: "pub", profiles: ["read-only", "publisher"], repositories: "*" },
  elsewhere: { id: "far", profiles: ["read-only"], repositories: ["elsewhere"] },
};

function handler(extra: Partial<HttpOptions> = {}) {
  return createHttpHandler({
    repositories: [world.binding],
    host: world.host(),
    authenticate: (r) =>
      TOKENS[(r.headers.get("authorization") ?? "").replace(/^Bearer /, "")] ?? null,
    allowedHosts: [HOST],
    allowedOrigins: [],
    ...extra,
  });
}

interface Trace {
  method: string;
  rpc: string;
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** A fetch that reaches `targets` in turn (no affinity) and records every exchange. */
function wire(targets: readonly HttpHandler[], token: string, trace: Trace[] = []): FetchLike {
  let next = 0;
  return async (input, init) => {
    const request = new Request(input, init);
    request.headers.set("host", HOST);
    request.headers.set("authorization", `Bearer ${token}`);
    const sent = request.method === "POST" ? await request.clone().text() : "";
    const target = targets[next++ % targets.length] as HttpHandler;
    const response = await target.handle(request);
    const body = await response.clone().text();
    let rpc = "";
    try {
      rpc = (JSON.parse(sent) as { method?: string }).method ?? "";
    } catch {}
    trace.push({
      method: request.method,
      rpc,
      status: response.status,
      headers: Object.fromEntries(request.headers),
      body,
    });
    return response;
  };
}

type Era = "modern" | "legacy-v2" | "legacy-v1";
const ERAS: Era[] = ["modern", "legacy-v2", "legacy-v1"];

/** One client of `era` over `fetch`: list, call, close. */
async function client(era: Era, fetch: FetchLike) {
  if (era === "legacy-v1") {
    const c = new V1Client({ name: "v1", version: "0" });
    await c.connect(
      new V1StreamableHTTPClientTransport(URL_, { fetch: fetch as typeof globalThis.fetch }),
    );
    return {
      era: "legacy" as const,
      list: async () => (await c.listTools()).tools.map((t) => t.name),
      call: (name: string, args: Record<string, unknown>) =>
        c.callTool({ name, arguments: args }) as Promise<{
          structuredContent?: unknown;
          isError?: boolean;
          content: unknown;
        }>,
      close: () => c.close(),
    };
  }
  const c = new Client(
    { name: era, version: "0" },
    era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
  );
  await c.connect(new StreamableHTTPClientTransport(URL_, { fetch }));
  return {
    era: c.getProtocolEra(),
    list: async () => (await c.listTools()).tools.map((t) => t.name),
    call: (name: string, args: Record<string, unknown>) => c.callTool({ name, arguments: args }),
    close: () => c.close(),
  };
}

describe("both protocol eras over Streamable HTTP", () => {
  test("each era negotiates as it asks, lists the same tools and gets the same result", async () => {
    world = createWorld();
    const h = handler();
    const seen: Record<string, unknown> = {};
    for (const era of ERAS) {
      const trace: Trace[] = [];
      const c = await client(era, wire([h], "reader", trace));
      expect(c.era).toBe(era === "modern" ? "modern" : "legacy");
      const tools = await c.list();
      const r = await c.call("comforge_status", { repository: "widgets" });
      seen[era] = { tools, result: r.structuredContent, isError: r.isError ?? false };
      await c.close();
      // The opening tells the eras apart on the wire: no `initialize` for 2026-07-28, and no
      // session id in either.
      const methods = trace.map((t) => t.rpc).filter(Boolean);
      if (era === "modern") {
        expect(methods).not.toContain("initialize");
        expect(trace.every((t) => t.headers["mcp-protocol-version"] !== "2025-06-18")).toBe(true);
      } else expect(methods[0]).toBe("initialize");
      expect(trace.every((t) => t.headers["mcp-session-id"] === undefined)).toBe(true);
    }
    expect(seen["legacy-v2"]).toEqual(seen.modern);
    expect(seen["legacy-v1"]).toEqual(seen.modern);
    expect(h.sessions()).toBe(0);
  });

  test("auto negotiation lands on 2026-07-28; legacy: reject refuses 2025 clients only", async () => {
    world = createWorld();
    const auto = new Client(
      { name: "auto", version: "0" },
      { versionNegotiation: { mode: "auto" } },
    );
    await auto.connect(
      new StreamableHTTPClientTransport(URL_, { fetch: wire([handler()], "reader") }),
    );
    expect(auto.getProtocolEra()).toBe("modern");
    await auto.close();

    const strict = handler({ legacy: "reject" });
    const modern = await client("modern", wire([strict], "reader"));
    expect(await modern.list()).toContain("comforge_status");
    await modern.close();
    await expect(client("legacy-v2", wire([strict], "reader"))).rejects.toThrow();
    await expect(client("legacy-v1", wire([strict], "reader"))).rejects.toThrow();
  });

  test("two instances with no affinity serve one client of each era, request by request", async () => {
    world = createWorld();
    const a = handler();
    const b = handler();
    const trace: Trace[] = [];
    for (const era of ERAS) {
      const c = await client(era, wire([a, b], "reader", trace));
      expect(await c.list()).toContain("comforge_status");
      const r = await c.call("comforge_status", { repository: "widgets" });
      expect(r.isError ?? false).toBe(false);
      await c.close();
    }
    expect(trace.length).toBeGreaterThan(6);
    expect(a.sessions() + b.sessions()).toBe(0);
  });

  test("interleaved principals on one instance never see each other's tools or repositories", async () => {
    world = createWorld();
    const h = handler();
    const reader = await client("modern", wire([h], "reader"));
    const publisher = await client("legacy-v1", wire([h], "publisher"));
    const far = await client("modern", wire([h], "elsewhere"));
    const [r1, p1, f1] = await Promise.all([reader.list(), publisher.list(), far.list()]);
    expect(r1).not.toContain("comforge_publish_specification");
    expect(p1).toContain("comforge_publish_specification");
    // The same call, concurrently, is answered for each principal's own allowlist.
    const [rs, fs] = await Promise.all([
      reader.call("comforge_status", { repository: "widgets" }),
      far.call("comforge_status", { repository: "widgets" }),
    ]);
    expect(rs.isError ?? false).toBe(false);
    expect(fs.isError).toBe(true);
    expect(JSON.stringify(fs.content)).toContain("unknown-repository");
    expect(f1).toEqual(r1);
    // A tool the principal does not hold is not listed and not callable, in either era.
    await expect(
      reader.call("comforge_publish_specification", { repository: "widgets" }),
    ).rejects.toBeInstanceOf(ProtocolError);
    for (const c of [reader, publisher, far]) await c.close();
  });
});

describe("advertised capabilities", () => {
  test("tools never change for a server, so list_changed is not advertised in either era", async () => {
    world = createWorld();
    for (const era of ["modern", "legacy"] as const) {
      const c = await connect(
        {
          repositories: [world.binding],
          host: world.host(),
          principal: principal(["read-only"]),
          transport: "stdio",
        },
        era,
      );
      expect(c.client.getServerCapabilities()?.tools).toEqual({ listChanged: false });
      await c.close();
    }
  });
});

describe("cacheable discovery (2026-07-28)", () => {
  const listed = (trace: Trace[]) => {
    const t = trace.find((x) => x.rpc === "tools/list") as Trace;
    const data = t.body.includes("data:")
      ? (t.body.split("\n").find((l) => l.startsWith("data:")) as string).slice(5)
      : t.body;
    return JSON.parse(data).result as Record<string, unknown>;
  };

  test("private and uncached by default; a host may allow private reuse, never a shared cache", async () => {
    world = createWorld();
    const off: Trace[] = [];
    const c1 = await client("modern", wire([handler()], "reader", off));
    await c1.list();
    await c1.close();
    expect(listed(off)).toMatchObject({ ttlMs: 0, cacheScope: "private" });

    const on: Trace[] = [];
    const c2 = await client(
      "modern",
      wire([handler({ discoveryCacheTtlMs: 60_000 })], "reader", on),
    );
    await c2.list();
    await c2.close();
    expect(listed(on)).toMatchObject({ ttlMs: 60_000, cacheScope: "private" });

    // 2025-era results carry no cache fields.
    const legacy: Trace[] = [];
    const c3 = await client(
      "legacy-v2",
      wire([handler({ discoveryCacheTtlMs: 60_000 })], "reader", legacy),
    );
    await c3.list();
    await c3.close();
    expect(listed(legacy).ttlMs).toBeUndefined();
  });

  test("a cached listing never grants: a narrowed principal is refused what its cache still lists", async () => {
    world = createWorld();
    let current: Principal = TOKENS.publisher as Principal;
    const h = createHttpHandler({
      repositories: [world.binding],
      host: world.host(),
      authenticate: () => current,
      allowedHosts: [HOST],
      allowedOrigins: [],
      discoveryCacheTtlMs: 600_000,
    });
    const trace: Trace[] = [];
    const c = new Client(
      { name: "cache", version: "0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await c.connect(new StreamableHTTPClientTransport(URL_, { fetch: wire([h], "any", trace) }));
    const first = (await c.listTools()).tools.map((t) => t.name);
    expect(first).toContain("comforge_publish_specification");
    // The role is narrowed while the client's cached listing is still fresh.
    current = TOKENS.reader as Principal;
    const lists = () => trace.filter((t) => t.rpc === "tools/list").length;
    const listed = lists();
    const again = (await c.listTools()).tools.map((t) => t.name);
    // Whether or not this client reused its private cache, the call is checked against the
    // principal as it is now.
    expect(lists() === listed ? again : first).toEqual(first);
    await expect(
      c.callTool({
        name: "comforge_publish_specification",
        arguments: { repository: "widgets", ticket: "ACME-1", title: "t", body: "b" },
      }),
    ).rejects.toBeInstanceOf(ProtocolError);
    await c.close();
  });

  test("no option yields a public cache scope", async () => {
    world = createWorld();
    for (const ttl of [undefined, 0, 1, 86_400_000]) {
      const trace: Trace[] = [];
      const c = await client(
        "modern",
        wire([handler({ discoveryCacheTtlMs: ttl })], "reader", trace),
      );
      await c.list();
      await c.close();
      for (const t of trace) {
        expect(t.body).not.toContain('"cacheScope":"public"');
        expect(t.body).not.toContain('"cacheScope": "public"');
      }
    }
  });

  test("an invalid lifetime is a construction error", () => {
    world = createWorld();
    expect(() => handler({ discoveryCacheTtlMs: -1 })).toThrow("discoveryCacheTtlMs");
    expect(() => handler({ discoveryCacheTtlMs: 1.5 })).toThrow("discoveryCacheTtlMs");
  });
});

describe("in-process composition, both eras", () => {
  test("the era-aware entry serves the same listing and results to either era", async () => {
    world = createWorld();
    const options = {
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio" as const,
    };
    const modern = await connect(options, "modern");
    const legacy = await connect(options, "legacy");
    expect(modern.client.getProtocolEra()).toBe("modern");
    expect(legacy.client.getProtocolEra()).toBe("legacy");
    expect((await modern.client.listTools()).tools).toEqual(
      (await legacy.client.listTools()).tools,
    );
    const a = await modern.call("comforge_capabilities");
    const b = await legacy.call("comforge_capabilities");
    expect(a.structured).toEqual(b.structured);
    expect(modern.client.getInstructions()).toEqual(legacy.client.getInstructions());
    await modern.close();
    await legacy.close();
  });
});

describe("cancellation reaches the call's context", () => {
  // 2026-07-28: abandoning a call closes its response stream, the SDK aborts the handler's signal,
  // and this package hands that signal to the call's services. 2025-era clients cancel with a
  // separate `notifications/cancelled` POST, which in stateless serving reaches a fresh server
  // that holds no such request: the call runs to its own bounds (the 2025 revisions let a
  // receiver ignore a cancellation). Pinned here so an SDK change surfaces. Whether a service
  // stops mid-request is its own boundary: GitHub requests are bounded by their timeout, not by
  // the call's signal (docs/reports/mcp-modernization-001.md, finding F-6).
  for (const era of ["modern", "legacy-v2", "legacy-v1"] as const)
    test(`${era}: abandoning a call ${era === "modern" ? "aborts" : "does not reach"} the signal its handler holds`, async () => {
      world = createWorld();
      const original = HANDLERS.comforge_capabilities;
      let observed: AbortSignal | undefined;
      let arrived: () => void = () => {};
      const waiting = new Promise<void>((r) => {
        arrived = r;
      });
      (HANDLERS as Record<string, unknown>).comforge_capabilities = (c: CallContext) => {
        observed = c.signal;
        arrived();
        return new Promise((_, reject) =>
          c.signal.addEventListener("abort", () => reject(new Error("cancelled"))),
        );
      };
      try {
        const h = handler();
        const controller = new AbortController();
        const fetch = wire([h], "reader");
        let call: Promise<unknown>;
        let close: () => Promise<void>;
        if (era === "legacy-v1") {
          const c = new V1Client({ name: "v1", version: "0" });
          await c.connect(
            new V1StreamableHTTPClientTransport(URL_, { fetch: fetch as typeof globalThis.fetch }),
          );
          call = c.callTool({ name: "comforge_capabilities", arguments: {} }, undefined, {
            signal: controller.signal,
          });
          close = () => c.close();
        } else {
          const c = new Client(
            { name: era, version: "0" },
            era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
          );
          await c.connect(new StreamableHTTPClientTransport(URL_, { fetch }));
          call = c.callTool(
            { name: "comforge_capabilities", arguments: {} },
            { signal: controller.signal },
          );
          close = () => c.close();
        }
        await waiting;
        expect(observed?.aborted).toBe(false);
        controller.abort();
        await expect(call).rejects.toThrow();
        for (let i = 0; i < 20 && !observed?.aborted; i++)
          await new Promise((r) => setTimeout(r, 10));
        expect(observed?.aborted).toBe(era === "modern");
        await close();
      } finally {
        (HANDLERS as Record<string, unknown>).comforge_capabilities = original;
      }
    });
});
