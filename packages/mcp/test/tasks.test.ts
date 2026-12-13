import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  Client,
  type ClientExtension,
  InMemoryTransport,
  ProtocolError,
} from "@modelcontextprotocol/client";
import { serveStdio as serveSdkStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import type { Principal } from "../src/contracts.ts";
import { type ComforgeMcpOptions, createComforgeMcpServer } from "../src/server.ts";
import {
  createFileTaskStore,
  createMemoryTaskStore,
  createThreadTaskWorker,
  TASKS_EXTENSION,
  type TaskHost,
  type TaskRecord,
} from "../src/tasks.ts";
import { baseConfig, clientFor, createWorld, principal, type World } from "./harness.ts";

// The Tasks extension (2026-07-28): comforge_verify and comforge_tdd red/green run on a worker
// thread while the server keeps answering; the result is the ordinary envelope. Real CLI, real
// validation command, real wire through the SDK's own client.

let world: World;
let stores: string[] = [];
afterEach(() => {
  world?.dispose();
  for (const d of stores) rmSync(d, { recursive: true, force: true });
  stores = [];
});
const TICKET = "DEMO-301";

/** A 2026-07-28 client that declares the Tasks extension and accepts task results. */
function taskClient(declare = true) {
  const tasks: ClientExtension = {
    id: TASKS_EXTENSION,
    setup(ctx) {
      ctx.capability({});
      ctx.acceptResultType("tools/call", "task");
    },
  };
  return new Client(
    { name: "tasks", version: "0" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
      ...(declare ? { extensions: [tasks] } : {}),
    },
  );
}

const Any = z.looseObject({});
async function serve(options: ComforgeMcpOptions, client: Client) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const serving = serveSdkStdio(() => createComforgeMcpServer(options), { transport: a });
  await client.connect(b);
  // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
  const request = (method: string, params: Record<string, unknown>): Promise<any> =>
    client.request({ method, params } as never, Any as never);
  return {
    request,
    close: async () => {
      await client.close();
      await serving.close();
    },
  };
}

function taskHost(limits: TaskHost["limits"] = {}): TaskHost {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-"));
  stores.push(dir);
  return {
    store: createFileTaskStore(dir),
    worker: createThreadTaskWorker({ env: world.env as Record<string, string> }),
    limits: { pollIntervalMs: 50, ...limits },
  };
}

/** A started initiative whose commit has a validation that takes `seconds`. */
async function initiative(s: Awaited<ReturnType<typeof serve>>, seconds: number) {
  const issue = world.specIssue(TICKET);
  const started = await s.request("tools/call", {
    name: "comforge_start",
    arguments: { repository: "widgets", initiative: TICKET, issue },
  });
  const body = JSON.parse(started.content[0].text);
  const checkout = body.data.checkout as string;
  world.commitFile(
    checkout,
    "check.sh",
    `#!/bin/sh\nsleep ${seconds}\nexit 0\n`,
    `feat: slow check\n\nTicket: ${TICKET}`,
  );
  return { checkout, head: world.sh(checkout, "git", "rev-parse", "HEAD") };
}

async function settle(s: Awaited<ReturnType<typeof serve>>, taskId: string) {
  for (let i = 0; i < 400; i++) {
    const t = await s.request("tasks/get", { taskId });
    if (t.status !== "working") return t;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("task did not settle");
}

const executor = principal(["executor", "read-only"]);
const options = (host: TaskHost | undefined, p: Principal = executor): ComforgeMcpOptions => ({
  repositories: [world.binding],
  host: world.host(),
  principal: p,
  transport: "stdio",
  ...(host ? { tasks: host } : {}),
});

describe("comforge_verify as a task", () => {
  test("runs on the worker while the server answers; the result is the ordinary envelope at the pinned head", async () => {
    world = createWorld();
    const host = taskHost();
    const s = await serve(options(host), taskClient());
    const { head } = await initiative(s, 2);
    const created = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect(created).toMatchObject({ resultType: "task", status: "working", ttlMs: 3_600_000 });
    expect(created.taskId).toMatch(/^task_[0-9a-f]{32}$/);
    // The server is not blocked by the running validation.
    const t0 = performance.now();
    const listed = await s.request("tools/list", {});
    const foreground = performance.now() - t0;
    expect(listed.tools.length).toBeGreaterThan(3);
    expect(foreground).toBeLessThan(1_000);
    const working = await s.request("tasks/get", { taskId: created.taskId });
    expect(working.status).toBe("working");
    const done = await settle(s, created.taskId);
    expect(done.status).toBe("completed");
    expect(done.result.isError ?? false).toBe(false);
    expect(done.result.structuredContent).toMatchObject({
      schema: "comforge-mcp/v1",
      tool: "comforge_verify",
      ok: true,
      data: { status: "PASS", commit: head },
    });
    const stored = (await host.store.get(created.taskId)) as TaskRecord;
    expect(stored).toMatchObject({ head, principal: executor.id, tool: "comforge_verify" });
    expect(JSON.stringify(stored)).not.toContain("sleep");
    // The validation is the initiative's evidence, as for a synchronous call.
    const cli = await world.cli(["status", TICKET]);
    expect(cli.json.lastValidation).toMatchObject({ status: "PASS", commit: head });
    await s.close();
  }, 60_000);

  test("without the client's declaration, on 2025-era clients and without a task host, the call is synchronous", async () => {
    world = createWorld();
    const host = taskHost();
    const undeclared = await serve(options(host), taskClient(false));
    await initiative(undeclared, 0);
    const sync = await undeclared.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect(sync.resultType ?? "complete").toBe("complete");
    expect(JSON.parse(sync.content[0].text).data.status).toBe("PASS");
    await undeclared.close();

    const legacy = clientFor("legacy");
    const [a, b] = InMemoryTransport.createLinkedPair();
    const serving = serveSdkStdio(() => createComforgeMcpServer(options(host)), { transport: a });
    await legacy.connect(b);
    const r = await legacy.callTool({
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect((r.structuredContent as { data: { status: string } }).data.status).toBe("PASS");
    expect(legacy.getServerCapabilities()?.extensions?.[TASKS_EXTENSION]).toBeDefined();
    await legacy.close();
    await serving.close();
    expect(await host.store.list()).toEqual([]);
  }, 60_000);

  test("advertised only with a task host and a principal that may execute", async () => {
    world = createWorld();
    const caps = async (o: ComforgeMcpOptions) => {
      const s = taskClient();
      const [a, b] = InMemoryTransport.createLinkedPair();
      const serving = serveSdkStdio(() => createComforgeMcpServer(o), { transport: a });
      await s.connect(b);
      const ext = s.getServerCapabilities()?.extensions ?? {};
      await s.close();
      await serving.close();
      return TASKS_EXTENSION in ext;
    };
    expect(await caps(options(undefined))).toBe(false);
    expect(await caps(options(taskHost(), principal(["read-only"])))).toBe(false);
    expect(await caps(options(taskHost()))).toBe(true);
    // Over HTTP a local worker is a configuration error, never silent remote execution.
    expect(() =>
      createComforgeMcpServer({
        ...options(taskHost()),
        transport: "http",
        isolation: { id: "vm", runtime: (bd) => world.rt(bd.root) },
      }),
    ).toThrow("isolated worker");
  });

  test("another principal cannot read or cancel a task; an unknown id is the same refusal", async () => {
    world = createWorld();
    const host = taskHost();
    const owner = await serve(options(host), taskClient());
    await initiative(owner, 1);
    const created = await owner.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    const other = await serve(
      options(host, { id: "someone-else", profiles: ["executor"], repositories: "*" }),
      taskClient(),
    );
    for (const method of ["tasks/get", "tasks/cancel"]) {
      await expect(other.request(method, { taskId: created.taskId })).rejects.toBeInstanceOf(
        ProtocolError,
      );
      await expect(other.request(method, { taskId: `task_${"0".repeat(32)}` })).rejects.toThrow(
        "unknown task",
      );
    }
    expect((await settle(owner, created.taskId)).status).toBe("completed");
    await owner.close();
    await other.close();
  }, 60_000);

  test("a repeated call joins the working task; the per-principal limit refuses a third", async () => {
    world = createWorld();
    const host = taskHost({ maxWorkingPerPrincipal: 1 });
    const s = await serve(options(host), taskClient());
    await initiative(s, 2);
    const args = { repository: "widgets", initiative: TICKET };
    const first = await s.request("tools/call", { name: "comforge_verify", arguments: args });
    const again = await s.request("tools/call", { name: "comforge_verify", arguments: args });
    expect(again.taskId).toBe(first.taskId);
    const other = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { ...args, with: ["check"] },
    });
    expect(other.isError).toBe(true);
    expect(JSON.parse(other.content[0].text).code).toBe("task-limit");
    expect((await settle(s, first.taskId)).status).toBe("completed");
    expect(await host.store.list()).toHaveLength(1);
    await s.close();
  }, 60_000);

  test("cancelling never labels a finished validation cancelled", async () => {
    world = createWorld();
    const host = taskHost();
    const s = await serve(options(host), taskClient());
    const { head } = await initiative(s, 2);
    const created = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    await new Promise((r) => setTimeout(r, 300));
    // The client decodes the `resultType: "complete"` answer away; it resolves, never throws.
    expect(await s.request("tasks/cancel", { taskId: created.taskId })).toBeDefined();
    const done = await settle(s, created.taskId);
    expect(["cancelled", "completed"]).toContain(done.status);
    const cli = await world.cli(["status", TICKET]);
    const recorded = (cli.json.lastValidation as { commit?: string } | null)?.commit === head;
    // A recorded validation is a completed task, and a cancelled task recorded nothing.
    expect(done.status === "completed").toBe(recorded);
    await s.close();
  }, 60_000);

  test("a task whose worker is gone fails, and is not run again", async () => {
    world = createWorld();
    const store = createMemoryTaskStore();
    const host: TaskHost = { store, worker: createThreadTaskWorker() };
    const at = new Date(Date.now() - 120_000).toISOString();
    await store.create({
      schema: "comforge-mcp-task/v1",
      taskId: `task_${"a".repeat(32)}`,
      status: "working",
      createdAt: at,
      lastUpdatedAt: at,
      ttlMs: 3_600_000,
      principal: executor.id,
      repository: "widgets",
      tool: "comforge_verify",
      action: null,
      initiative: TICKET,
      inputDigest: "0".repeat(64),
      head: null,
      attempt: 1,
      owner: "another-instance",
      leaseUntil: Date.now() - 60_000,
      cancelRequested: false,
    });
    const s = await serve(options(host), taskClient());
    const t = await s.request("tasks/get", { taskId: `task_${"a".repeat(32)}` });
    expect(t).toMatchObject({ status: "failed", error: { data: { code: "worker-lost" } } });
    expect((await store.get(`task_${"a".repeat(32)}`))?.attempt).toBe(1);
    await s.close();
  });
});

describe("comforge_tdd red and green as tasks", () => {
  test("red runs the pinned test runner on the worker and records verified evidence; status stays synchronous", async () => {
    world = createWorld({
      config: baseConfig({
        workflow: {
          tdd: {
            mode: "enforce",
            testPaths: ["test/**"],
            runner: {
              kind: "bun",
              run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
            },
          },
        },
      }),
    });
    const host = taskHost();
    const s = await serve(options(host, principal(["executor"])), taskClient());
    const issue = world.specIssue(TICKET);
    const started = JSON.parse(
      (
        await s.request("tools/call", {
          name: "comforge_start",
          arguments: { repository: "widgets", initiative: TICKET, issue },
        })
      ).content[0].text,
    );
    const checkout = started.data.checkout as string;
    const tdd = (action: string, extra: Record<string, unknown> = {}) =>
      s.request("tools/call", {
        name: "comforge_tdd",
        arguments: { repository: "widgets", initiative: TICKET, action, ...extra },
      });
    const begin = await tdd("begin", { criterion: "AC-1", expect: ["adds"], allowMissing: true });
    expect(begin.resultType ?? "complete").toBe("complete");
    mkdirSync(path.join(checkout, "test"), { recursive: true });
    writeFileSync(
      path.join(checkout, "test/sum.test.ts"),
      'import { expect, test } from "bun:test";\nimport { sum } from "../src/sum.ts";\ntest("adds", () => { expect(sum(1, 2)).toBe(3); });\n',
    );
    const red = await tdd("red");
    expect(red.resultType).toBe("task");
    const done = await settle(s, red.taskId);
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent).toMatchObject({
      tool: "comforge_tdd",
      ok: true,
      data: { classification: "accepted" },
    });
    const status = await tdd("status");
    expect(status.resultType ?? "complete").toBe("complete");
    const cli = await world.cli(["tdd", "status", TICKET]);
    expect(cli.json.tdd.currentCycle.phase).toBe("red-verified");
    await s.close();
  }, 90_000);
});

describe("tasks over Streamable HTTP", () => {
  test("a host-isolated worker serves tasks; two instances share the store without affinity", async () => {
    world = createWorld();
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-http-"));
    stores.push(dir);
    const thread = createThreadTaskWorker({ env: world.env as Record<string, string> });
    // Stands in for a host's isolated worker: the test's isolation is the synthetic world.
    const isolated = { kind: "isolated" as const, start: thread.start };
    const host = (): TaskHost => ({
      store: createFileTaskStore(dir),
      worker: isolated,
      limits: { pollIntervalMs: 50 },
    });
    const { createHttpHandler } = await import("../src/http.ts");
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
    const handler = () =>
      createHttpHandler({
        repositories: [world.binding],
        host: world.host(),
        authenticate: () => executor,
        allowedHosts: ["h"],
        allowedOrigins: [],
        isolation: { id: "test-vm", runtime: (b) => world.rt(b.root) },
        tasks: host(),
      });
    const [a, b] = [handler(), handler()];
    let turn = 0;
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const r = new Request(input, init);
      r.headers.set("host", "h");
      return ((turn++ % 2 === 0 ? a : b) as ReturnType<typeof handler>).handle(r);
    };
    const c = taskClient();
    await c.connect(new StreamableHTTPClientTransport(new URL("https://h/mcp"), { fetch }));
    // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
    const request = (method: string, params: Record<string, unknown>): Promise<any> =>
      c.request({ method, params } as never, Any as never);
    // The initiative is set up locally: over HTTP its checkout path is hidden from the caller.
    const local = await serve(options(undefined), taskClient(false));
    const { head } = await initiative(local, 1);
    await local.close();
    const s = { request, close: () => c.close() };
    const created = await request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect(created.resultType).toBe("task");
    const done = await settle(s as never, created.taskId);
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent.data).toMatchObject({ status: "PASS", commit: head });
    // No host path reaches an HTTP caller, through a task either.
    expect(JSON.stringify(done)).not.toContain(world.root);
    await c.close();
  }, 60_000);
});

describe("tasks under concurrency, limits and failure", () => {
  const args = { repository: "widgets", initiative: TICKET };
  const call = (s: Awaited<ReturnType<typeof serve>>, extra: Record<string, unknown> = {}) =>
    s.request("tools/call", { name: "comforge_verify", arguments: { ...args, ...extra } });

  test("concurrent identical calls create one task; concurrent distinct calls respect the limit", async () => {
    world = createWorld();
    const host = taskHost({ maxWorkingPerPrincipal: 1 });
    const s = await serve(options(host), taskClient());
    await initiative(s, 2);
    const same = await Promise.all([call(s), call(s), call(s)]);
    expect(new Set(same.map((r) => r.taskId)).size).toBe(1);
    const distinct = await Promise.all([
      call(s, { with: ["check"] }),
      call(s, { with: ["check"] }),
    ]);
    // The one working task holds the principal's only slot: both are refused, none started.
    for (const r of distinct) expect(JSON.parse(r.content[0].text).code).toBe("task-limit");
    expect(await host.store.list()).toHaveLength(1);
    await settle(s, same[0].taskId);
    await s.close();
  }, 60_000);

  test("a timeout and a shutdown fail the task with their own codes; no task is left working", async () => {
    world = createWorld();
    const host = taskHost({ timeoutMs: 300 });
    const s = await serve(options(host), taskClient());
    await initiative(s, 2);
    const timed = await settle(s, (await call(s)).taskId);
    expect(timed).toMatchObject({ status: "failed", error: { data: { code: "task-timeout" } } });
    const host2 = taskHost();
    const s2 = await serve(options(host2), taskClient());
    const t = await call(s2, { with: ["check"] });
    const { stopTasks } = await import("../src/tasks.ts");
    stopTasks(host2);
    const stopped = await settle(s2, t.taskId);
    expect(stopped).toMatchObject({ status: "failed", error: { data: { code: "task-stopped" } } });
    await s.close();
    await s2.close();
  }, 60_000);

  test("an initiative whose checkout head cannot be read is not run", async () => {
    world = createWorld();
    const s = await serve(options(taskHost()), taskClient());
    const t = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: "DEMO-999" },
    });
    const done = await settle(s, t.taskId);
    expect(done).toMatchObject({ status: "failed", error: { data: { code: "head-unknown" } } });
    await s.close();
  }, 60_000);

  test("a submission sweeps lost tasks of any principal and removes expired ones", async () => {
    world = createWorld();
    // The seeded finished task carries its own 1 ms lifetime; new tasks keep the default.
    const host = taskHost();
    const at = new Date(Date.now() - 120_000).toISOString();
    const base = {
      schema: "comforge-mcp-task/v1" as const,
      createdAt: at,
      lastUpdatedAt: at,
      ttlMs: 1,
      repository: "widgets",
      tool: "comforge_verify" as const,
      action: null,
      initiative: TICKET,
      inputDigest: "0".repeat(64),
      head: null,
      attempt: 1 as const,
      owner: "gone",
      cancelRequested: false,
    };
    await host.store.create({
      ...base,
      taskId: `task_${"b".repeat(32)}`,
      status: "working",
      principal: "someone-else",
      leaseUntil: Date.now() - 60_000,
    });
    await host.store.create({
      ...base,
      taskId: `task_${"c".repeat(32)}`,
      status: "completed",
      principal: executor.id,
      leaseUntil: 0,
      result: { content: [] },
    });
    const s = await serve(options(host), taskClient());
    await initiative(s, 0);
    await settle(s, (await call(s)).taskId);
    expect(await host.store.get(`task_${"c".repeat(32)}`)).toBeNull();
    expect((await host.store.get(`task_${"b".repeat(32)}`))?.error?.data?.code).toBe("worker-lost");
    await s.close();
  }, 60_000);
});
