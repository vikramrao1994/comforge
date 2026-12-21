import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import type { JobRecord } from "../src/index.ts";
import { probeRemote } from "../src/mcpProbe.ts";
import { checkDestination, openRemoteSession, privateAddress } from "../src/mcpRemote.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Issue #206 R5: remote MCP servers over Streamable HTTP, reached by the dispatcher's broker
// only. A local test server speaks the protocol with a synthetic OAuth token that expires.

const ACCESS = ["at-one-1111", "at-two-2222"];
const REFRESH = "rt-secret-3333";
const SEARCH = {
  name: "search",
  inputSchema: { type: "object" },
  annotations: { readOnlyHint: true },
};
const WRITE = { name: "write_note", inputSchema: { type: "object" } };

interface Seen {
  path: string;
  method: string;
  rpc: string | null;
  tool: string | null;
  auth: string | null;
  session: string | null;
}
const seen: Seen[] = [];
let issued = 0;
let callsWithFirstToken = 0;
let server: ReturnType<typeof Bun.serve>;
let base = "";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await req.text());
        if (form.get("grant_type") !== "refresh_token" || form.get("refresh_token") !== REFRESH)
          return new Response("{}", { status: 400 });
        const token = ACCESS[Math.min(issued, 1)] as string;
        issued += 1;
        return Response.json({ access_token: token, token_type: "Bearer", expires_in: 60 });
      }
      if (url.pathname === "/redirect")
        return new Response(null, {
          status: 307,
          headers: { location: "https://elsewhere.example/" },
        });
      if (url.pathname !== "/mcp") return new Response("not found", { status: 404 });
      if (req.method === "DELETE") return new Response(null, { status: 204 });
      const body = (await req.json()) as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };
      const auth = req.headers.get("authorization");
      seen.push({
        path: url.pathname,
        method: req.method,
        rpc: body.method ?? null,
        tool: body.params?.name ?? null,
        auth,
        session: req.headers.get("mcp-session-id"),
      });
      const token = auth?.replace(/^Bearer /, "");
      if (!token || !ACCESS.includes(token)) return new Response("unauthorized", { status: 401 });
      // The first token expires after two tool calls.
      if (token === ACCESS[0] && body.method === "tools/call" && ++callsWithFirstToken > 2)
        return new Response("expired", { status: 401 });
      if (body.method === "initialize")
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "remote-notes", version: "1.0.0" },
            },
          },
          { headers: { "mcp-session-id": "sess-abc" } },
        );
      if (req.headers.get("mcp-session-id") !== "sess-abc")
        return new Response("no session", { status: 400 });
      if (body.id === undefined) return new Response(null, { status: 202 });
      if (body.method === "tools/list")
        return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [SEARCH, WRITE] } });
      if (body.method === "tools/call")
        // Answered as an event stream, as Streamable HTTP allows.
        return new Response(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "found" }] } })}\n\n`,
          {
            headers: { "content-type": "text/event-stream" },
          },
        );
      return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "no" } });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));

// The credential only: the rig keeps its own PATH (its fake agent), whatever this machine has.
const ENV = { NOTES_REFRESH: REFRESH };
const oauth = () => ({
  kind: "oauth" as const,
  tokenUrl: `${base}/token`,
  clientId: "comforge-test",
  refreshSecret: "NOTES_REFRESH",
});

describe("#206 R5: destinations", () => {
  const resolve = (map: Record<string, string[]>) => async (h: string) => map[h] ?? [];
  test("HTTPS to a public address; nothing private unless the owner allows it; no credentials in a URL", async () => {
    const r = resolve({ "mcp.example": ["93.184.216.34"], "inside.example": ["10.0.0.5"] });
    expect(await checkDestination({ url: "https://mcp.example/mcp" }, r)).toBeNull();
    expect(await checkDestination({ url: "http://mcp.example/mcp" }, r)).toBe("url-not-https");
    expect(await checkDestination({ url: "https://inside.example/mcp" }, r)).toBe(
      "destination-private",
    );
    expect(
      await checkDestination({ url: "https://inside.example/mcp", allowPrivate: true }, r),
    ).toBeNull();
    expect(await checkDestination({ url: "http://127.0.0.1:9/mcp" }, r)).toBe("url-not-https");
    expect(
      await checkDestination({ url: "http://127.0.0.1:9/mcp", allowPrivate: true }, r),
    ).toBeNull();
    expect(
      await checkDestination({ url: `https://${"user"}:${"pw"}${"@"}mcp.example/mcp` }, r),
    ).toBe("url-not-https");
    expect(await checkDestination({ url: "https://nowhere.example/mcp" }, r)).toBe(
      "destination-unresolved",
    );
    expect(
      ["169.254.169.254", "192.168.1.1", "::1", "fd00::1", "::ffff:10.1.2.3", "100.64.0.1"].every(
        privateAddress,
      ),
    ).toBe(true);
    expect(privateAddress("93.184.216.34")).toBe(false);
  });
});

describe("#206 R5: a session over Streamable HTTP", () => {
  test("OAuth refresh, session id, SSE answers; an expired token is refreshed once, never a blind retry", async () => {
    seen.length = 0;
    const got: unknown[] = [];
    const s = await openRemoteSession({
      server: { id: "notes", url: `${base}/mcp`, auth: oauth(), allowPrivate: true },
      env: ENV,
      onMessage: (m) => got.push(m),
    });
    await s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    await s.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search" } });
    await s.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search" } });
    // The third call meets the expired token: refreshed, sent once more, answered.
    await s.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search" } });
    await s.close();
    expect(got.map((m) => (m as { id: number }).id)).toEqual([1, 2, 3, 4]);
    const calls = seen.filter((x) => x.rpc === "tools/call");
    expect(calls.map((c) => c.auth)).toEqual([
      `Bearer ${ACCESS[0]}`,
      `Bearer ${ACCESS[0]}`,
      `Bearer ${ACCESS[0]}`,
      `Bearer ${ACCESS[1]}`,
    ]);
    expect(calls.every((c) => c.session === "sess-abc")).toBe(true);
  });

  test("a redirect is refused; a missing credential refuses before any request; a bearer the server rejects is not retried", async () => {
    await expect(
      openRemoteSession({
        server: { id: "x", url: `${base}/redirect`, auth: { kind: "none" }, allowPrivate: true },
        env: {},
        onMessage: () => {},
      }).then((s) => s.send({ jsonrpc: "2.0", id: 1, method: "initialize" })),
    ).rejects.toMatchObject({ reason: "redirect-refused" });
    await expect(
      openRemoteSession({
        server: {
          id: "x",
          url: `${base}/mcp`,
          auth: { kind: "bearer", secret: "MISSING" },
          allowPrivate: true,
        },
        env: {},
        onMessage: () => {},
      }),
    ).rejects.toMatchObject({ reason: "auth-missing" });
    seen.length = 0;
    const s = await openRemoteSession({
      server: {
        id: "x",
        url: `${base}/mcp`,
        auth: { kind: "bearer", secret: "T" },
        allowPrivate: true,
      },
      env: { T: "wrong" },
      onMessage: () => {},
    });
    await expect(s.send({ jsonrpc: "2.0", id: 1, method: "initialize" })).rejects.toMatchObject({
      reason: "auth-expired",
    });
    expect(seen.length).toBe(1);
  });

  test("the owner's probe lists tools with pins; a refusal says why, never the credential", async () => {
    issued = 0;
    callsWithFirstToken = 0;
    const p = await probeRemote(
      { id: "notes", url: `${base}/mcp`, auth: oauth(), allowPrivate: true },
      ENV,
      5000,
    );
    expect(p).toMatchObject({ ok: true, server: { name: "remote-notes" } });
    expect(p.tools.map((t) => t.name)).toEqual(["search", "write_note"]);
    const refused = await probeRemote(
      { id: "notes", url: `${base}/mcp`, auth: oauth() },
      ENV,
      5000,
    );
    expect(refused).toMatchObject({ ok: false, failure: "remote:url-not-https" });
    expect(JSON.stringify([p, refused])).not.toContain(REFRESH);
  });
});

describe("#206 R5: through the dispatcher, with an agent that speaks MCP", () => {
  test("permitted read call, refused mutation and unknown tool; no credential anywhere the agent sees", async () => {
    issued = 0;
    callsWithFirstToken = 0;
    seen.length = 0;
    const r = rig({
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: {
              mode: "enforce",
              commands: ["sh check.sh"],
              mcp: {
                notes: {
                  url: `${base}/mcp`,
                  auth: oauth(),
                  allowPrivate: true,
                  tools: ["search"],
                  readOnly: true,
                },
              },
            },
          },
        },
      }),
      env: ENV,
    });
    let entry: { command: string; args: string[]; env?: Record<string, string> } | null = null;
    r.world.agent.mcpClient = async (cfg) => {
      const s = JSON.parse(cfg).mcpServers.notes;
      entry = s;
      const child = spawn(s.command, s.args, {
        stdio: ["pipe", "pipe", "ignore"],
        env: { ...s.env, PATH: process.env.PATH ?? "" },
      });
      let out = "";
      child.stdout.on("data", (c) => {
        out += String(c);
      });
      const answered = async (id: number) => {
        const until = Date.now() + 20_000;
        while (!out.split("\n").some((l) => l.includes(`"id":${id}`))) {
          if (Date.now() > until) throw new Error(`no answer to ${id}`);
          await Bun.sleep(20);
        }
      };
      const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
      await answered(1);
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      await answered(2);
      send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "search", arguments: { q: "x" } },
      });
      await answered(3);
      send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "write_note" } });
      await answered(4);
      send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "drop_everything" } });
      await answered(5);
      child.stdin.end();
      await new Promise((res) => child.on("exit", res));
    };
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.list()).find((j) => j.operationId === id);
    const notes = job?.attempts.at(-1)?.tools?.servers.find((s) => s.server === "notes");
    expect(notes?.coverage).toBe("observed");
    expect(notes?.used.map((u) => [u.tool, u.succeeded, u.refused])).toEqual([
      ["drop_everything", 0, 1],
      ["search", 1, 0],
      ["write_note", 0, 1],
    ]);
    // The server saw the listing and the one permitted call: never the refused ones.
    expect(seen.filter((x) => x.rpc === "tools/call").map((x) => x.tool)).toEqual(["search"]);
    // No credential in the client's configuration, the agent's environment, or the record.
    const agentSpawn = r.world.spawned.find((s) => s.args[0] === "-p");
    const visible = JSON.stringify([entry, agentSpawn?.env, job]);
    for (const secret of [REFRESH, ...ACCESS]) expect(visible).not.toContain(secret);
    expect(JSON.stringify(entry)).not.toContain(base);
  }, 60_000);
});

describe("#206 R5: a remote server that goes away", () => {
  test("a call after the server stopped fails, once, and the broker says why", async () => {
    const { startMcpBroker, BROKER_HELLO } = await import("../src/mcpBroker.ts");
    const { connect } = await import("node:net");
    const gone = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { id?: number; method?: string };
        if (body.id === undefined) return new Response(null, { status: 202 });
        if (body.method === "tools/list")
          return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [SEARCH] } });
        return Response.json({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    });
    const broker = await startMcpBroker({
      attempt: 1,
      env: {},
      servers: [
        {
          id: "notes",
          tools: ["search"],
          pins: {},
          remote: {
            id: "notes",
            url: `http://127.0.0.1:${gone.port}/mcp`,
            auth: { kind: "none" },
            allowPrivate: true,
          },
        },
      ],
    });
    const conn = connect(broker.socket);
    let got = "";
    conn.on("data", (c) => {
      got += String(c);
    });
    await new Promise((r) => conn.once("connect", r));
    const send = (m: unknown) => conn.write(`${JSON.stringify(m)}\n`);
    send({ hello: BROKER_HELLO, server: "notes", token: broker.tokens.notes });
    send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const until = Date.now() + 10_000;
    while (!got.includes('"id":1') && Date.now() < until) await Bun.sleep(20);
    gone.stop(true);
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search" } });
    while (!got.includes('"id":2') && Date.now() < until) await Bun.sleep(20);
    conn.end();
    await Bun.sleep(100);
    expect(broker.records().map((r) => [r.tool, r.outcome])).toEqual([["search", "failed"]]);
    expect(broker.failures().map((f) => f.reason)).toEqual(["http-error"]);
    expect(got).toContain("could not be reached");
    await broker.close();
  }, 30_000);
});

describe("#206 R5: readiness probes the hosted servers a policy declares, on request", () => {
  test("stage by stage: handshake reached, a destination the policy refuses, a missing credential; nothing without --probe", async () => {
    issued = 0;
    callsWithFirstToken = 0;
    const r = rig({
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: {
              mode: "enforce",
              commands: ["sh check.sh"],
              mcp: {
                notes: {
                  url: `${base}/mcp`,
                  auth: oauth(),
                  allowPrivate: true,
                  tools: ["search"],
                  readOnly: true,
                },
                // Plain HTTP to a public host: refused by policy, never reached.
                plain: { url: "http://mcp.example/mcp", tools: ["search"], readOnly: true },
                keyed: {
                  url: "https://mcp.example/mcp",
                  auth: { kind: "bearer", secret: "KEYED_TOKEN" },
                  tools: ["search"],
                  readOnly: true,
                },
              },
            },
          },
        },
      }),
      env: ENV,
    });
    const quiet = await r.dispatcher.readiness({ repository: "widgets" });
    const quietMcp = (quiet.readiness[0] as { mcp: { probe?: unknown }[] }).mcp;
    expect(quietMcp.every((m) => m.probe === undefined)).toBe(true);
    const probed = await r.dispatcher.readiness({ repository: "widgets", probe: true });
    const mcp = (
      probed.readiness[0] as {
        mcp: {
          server: string;
          status: string;
          reasons: string[];
          probe?: { stage: string; tools: number };
        }[];
      }
    ).mcp;
    const of = (id: string) => mcp.find((m) => m.server === id);
    expect(of("notes")?.probe).toMatchObject({ stage: "ok", tools: 2 });
    expect(of("notes")?.status).toBe("ready");
    expect(of("plain")).toMatchObject({ status: "missing", probe: { stage: "policy" } });
    // A missing credential is said before any request is made.
    expect(of("keyed")).toMatchObject({ status: "missing", reasons: ["auth-missing"] });
    expect(of("keyed")?.probe).toBeUndefined();
    expect(JSON.stringify(probed)).not.toContain(REFRESH);
  }, 60_000);
});
