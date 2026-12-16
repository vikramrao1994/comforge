import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { z } from "zod";
import { type DispatchEvent, deliverWebhooks, fileWebhookState, type JobRecord, signWebhook, toCloudEvent } from "../../packages/dispatch/src/index.ts";
import { JOB_STATES } from "../../packages/dispatch/src/model.ts";
import {
  createDispatchReceiver,
  type DispatchReceiver,
  openEventStore,
  type openStoreReader,
  RECEIVER_CONFIG_SCHEMA,
  ReceiverConfigSchema,
} from "../../packages/dispatch/src/receiver.ts";
import { config, DIGEST, REPO, rig } from "../../packages/dispatch/test/harness.ts";
import { DISPATCH_JOB_STATES, INPUTS, type Principal } from "../../packages/mcp/src/contracts.ts";
import { createStoreDispatch } from "../../packages/mcp/src/dispatchStore.ts";
import type { DispatchHost, RemoteHost } from "../../packages/mcp/src/host.ts";
import { createHttpHandler } from "../../packages/mcp/src/http.ts";

// The remote path end to end, in one process: a real dispatcher's journal → signed webhooks →
// a developer-owned receiver and its store → a remote MCP server over Streamable HTTP, with
// bearer-token principals per tenant → an MCP client. Nothing in it reaches the dispatcher.

const HOST = "monitor.example.test";
const OTHER = "globex/tools";
const SECRET_A = randomBytes(24).toString("base64url");
const SECRET_B = randomBytes(24).toString("base64url");
const receivers: DispatchReceiver[] = [];
afterEach(() => {
  for (const r of receivers.splice(0)) r.close();
});

/** Remote repositories are served without a checkout; monitoring never reads a configuration. */
const REMOTE: RemoteHost = {
  trustedConfig: () => {
    throw new Error("monitoring must not read a configuration");
  },
  credentials: () => {
    throw new Error("monitoring must not read a credential");
  },
};

describe("the MCP contract restates the dispatcher's own", () => {
  test("a receiver's feed is a DispatchHost's feed, as the docs show it (checked by the type-check)", () => {
    const host = (reader: ReturnType<typeof openStoreReader>): DispatchHost => ({
      feed: (r) => reader.feed(`${r.owner}/${r.name}`) ?? undefined,
    });
    expect(typeof host).toBe("function");
  });

  test("job states are the dispatch package's, in order", () => {
    expect([...DISPATCH_JOB_STATES]).toEqual([...JOB_STATES]);
  });

  test("a job id is the dispatcher's: the schema accepts one and refuses a path", () => {
    const schema = INPUTS.comforge_dispatch_job as unknown as z.ZodType;
    expect(schema.safeParse({ repository: "widgets", job: `job-${"a".repeat(32)}` }).success).toBe(true);
    expect(schema.safeParse({ repository: "widgets", job: "../state.json" }).success).toBe(false);
  });
});

async function deployment() {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-monitor-"));
  const receiverConfig = ReceiverConfigSchema.parse({
    schema: RECEIVER_CONFIG_SCHEMA,
    sources: [
      { id: "acme-laptop", secretEnv: "SOURCE_A", repositories: [REPO] },
      { id: "globex-ci", secretEnv: "SOURCE_B", repositories: [OTHER] },
    ],
  });
  const configFile = path.join(dir, "receiver.json");
  writeFileSync(configFile, JSON.stringify(receiverConfig));
  const store = path.join(dir, "store");
  const receiver = createDispatchReceiver({
    config: receiverConfig,
    store: openEventStore(store, receiverConfig.retention),
    env: { SOURCE_A: SECRET_A, SOURCE_B: SECRET_B },
  });
  receivers.push(receiver);
  const dispatch = await createStoreDispatch({ directory: store, configFile });
  if (!dispatch) throw new Error("the dispatch package is in the workspace");
  // Bearer tokens per principal, as a host would keep them; revoking is deleting one.
  const tokens = new Map<string, Principal>([
    ["acme-token", { id: "acme-dev", profiles: ["read-only"], repositories: ["widgets"] }],
    ["globex-token", { id: "globex-dev", profiles: ["read-only"], repositories: ["tools"] }],
  ]);
  const mcp = createHttpHandler({
    repositories: [],
    remoteRepositories: [
      { id: "widgets", owner: "acme", name: "widgets" },
      { id: "tools", owner: "globex", name: "tools" },
    ],
    remote: REMOTE,
    host: { runtime: () => ({}) as never },
    dispatch,
    authenticate: (req) => tokens.get((req.headers.get("authorization") ?? "").replace(/^Bearer /, "")) ?? null,
    allowedHosts: [HOST],
    allowedOrigins: [],
  });
  const client = async (token: string) => {
    const c = new Client({ name: "monitor-test", version: "0" });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`https://${HOST}/mcp`), {
        fetch: (input, init) => {
          const r = new Request(input, init);
          r.headers.set("host", HOST);
          r.headers.set("authorization", `Bearer ${token}`);
          return mcp.handle(r);
        },
      }),
    );
    return c;
  };
  return { receiver, tokens, client, mcp };
}

const data = (r: unknown) => (r as { structuredContent?: { data?: Record<string, unknown> } }).structuredContent?.data ?? {};

describe("a real dispatcher run, seen remotely", () => {
  test("events reach the remote MCP server through the receiver, scoped per tenant", async () => {
    const d = await deployment();
    const clock = { now: Date.now() };
    const r = rig({ clock, config: config({}) });
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.list())[0] as JobRecord;
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const finalState = (await r.store.get(job.operationId))?.state;
    const report = await deliverWebhooks({
      targets: [
        {
          id: "monitor",
          url: "https://receiver.example.test/hooks",
          secretEnv: "SOURCE_A",
          repositories: [REPO],
          heartbeatSeconds: 60,
        },
      ],
      source: { events: (o) => r.dispatcher.events(o) },
      state: fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-"))),
      env: { SOURCE_A: SECRET_A },
      fetch: ((_u: string, init: RequestInit) => d.receiver.handle(new Request("https://receiver.example.test/hooks", init))) as unknown as typeof fetch,
      now: () => clock.now,
    });
    expect(report[0]).toMatchObject({ status: "ok", heartbeat: true });

    const acme = await d.client("acme-token");
    const status = await acme.callTool({ name: "comforge_dispatch_status", arguments: { repository: "widgets" } });
    expect(data(status)).toMatchObject({
      repository: "widgets",
      reportedBy: "dispatcher",
      heartbeat: { state: "fresh" },
      jobs: { total: 1 },
    });
    const one = await acme.callTool({
      name: "comforge_dispatch_job",
      arguments: { repository: "widgets", job: job.operationId },
    });
    expect((data(one).job as { state: string }).state).toBe(finalState as string);
    // Paged by cursor, oldest first, until done.
    let after: number | undefined;
    let seen = 0;
    for (let i = 0; i < 20; i++) {
      const page = data(
        await acme.callTool({
          name: "comforge_dispatch_events",
          arguments: { repository: "widgets", pageSize: 3, ...(after !== undefined ? { after } : {}) },
        }),
      );
      seen += (page.events as unknown[]).length;
      if (!page.more) break;
      after = page.nextCursor as number;
    }
    expect(seen).toBe((await r.dispatcher.events({})).events.length);

    // The other tenant's repository is declared: it has an idle feed (no events, heartbeat
    // "never") from the start, and nothing of acme's.
    const globex = await d.client("globex-token");
    const idle = await globex.callTool({ name: "comforge_dispatch_status", arguments: { repository: "tools" } });
    expect(data(idle)).toMatchObject({ repositoryId: null, events: { retained: 0 }, heartbeat: { state: "never" } });
    const denied = await globex.callTool({ name: "comforge_dispatch_status", arguments: { repository: "widgets" } });
    expect(JSON.stringify(denied.content)).toContain("repository-not-served");
    await globex.close();
    // Once its own dispatcher reports, it sees its repository and still never acme's.
    const event = toCloudEvent({
      ...((await r.dispatcher.events({})).events[0] as DispatchEvent),
      eventId: `job-${"e".repeat(32)}:1`,
      jobId: `job-${"e".repeat(32)}`,
      repository: OTHER,
      repositoryId: 777,
      ticket: "GLOBEX-1",
    });
    const body = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const stored = await d.receiver.handle(
      new Request("https://receiver.example.test/hooks", {
        method: "POST",
        headers: {
          "webhook-id": event.id,
          "webhook-timestamp": String(ts),
          "webhook-signature": signWebhook(SECRET_B, event.id, ts, body),
        },
        body,
      }),
    );
    expect(stored.status).toBe(200);
    const later = await d.client("globex-token");
    const own = await later.callTool({ name: "comforge_dispatch_jobs", arguments: { repository: "tools" } });
    expect((data(own).jobs as { ticket: string }[]).map((j) => j.ticket)).toEqual(["GLOBEX-1"]);
    const cross = await later.callTool({ name: "comforge_dispatch_jobs", arguments: { repository: "widgets" } });
    expect(cross.isError).toBe(true);
    expect(JSON.stringify(cross.content)).toContain("repository-not-served");
    expect(JSON.stringify(cross.content)).not.toContain(job.operationId);
    await later.close();

    // Revoking a token takes effect on the next request: there is no session to keep.
    d.tokens.delete("acme-token");
    await expect(acme.callTool({ name: "comforge_dispatch_status", arguments: { repository: "widgets" } })).rejects.toThrow();
    await acme.close().catch(() => {});
    await globex.close();
  });

  test("nothing the MCP server offers writes, executes or reaches a dispatcher", async () => {
    const d = await deployment();
    const c = await d.client("acme-token");
    const tools = (await c.listTools()).tools;
    for (const t of tools.filter((x) => x.name.startsWith("comforge_dispatch_"))) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
    // Stateless HTTP: the status resource is readable but not subscribable.
    const caps = c.getServerCapabilities()?.resources as { subscribe?: boolean } | undefined;
    expect(caps?.subscribe).toBeUndefined();
    await c.close();
  });
});
