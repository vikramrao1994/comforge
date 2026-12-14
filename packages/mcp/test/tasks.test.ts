import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import {
  Client,
  type ClientExtension,
  InMemoryTransport,
  ProtocolError,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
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
async function initiative(s: Awaited<ReturnType<typeof serve>>, seconds: number, ticket = TICKET) {
  const issue = world.specIssue(ticket);
  const started = await s.request("tools/call", {
    name: "comforge_start",
    arguments: { repository: "widgets", initiative: ticket, issue },
  });
  const body = JSON.parse(started.content[0].text);
  const checkout = body.data.checkout as string;
  world.commitFile(
    checkout,
    "check.sh",
    `#!/bin/sh\nsleep ${seconds}\nexit 0\n`,
    `feat: slow check\n\nTicket: ${ticket}`,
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

  test("the same call at the same head joins; the initiative runs one task; the per-principal limit holds", async () => {
    world = createWorld();
    const host = taskHost({ maxWorkingPerPrincipal: 1 });
    const s = await serve(options(host), taskClient());
    const { head } = await initiative(s, 2);
    await initiative(s, 0, "DEMO-302");
    const args = { repository: "widgets", initiative: TICKET };
    const first = await s.request("tools/call", { name: "comforge_verify", arguments: args });
    const again = await s.request("tools/call", { name: "comforge_verify", arguments: args });
    expect(again.taskId).toBe(first.taskId);
    // Another call on the same initiative shares its checkout and evidence: busy, not run.
    const other = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { ...args, with: ["check"] },
    });
    // The caller's own working task is named: a client that lost the id can poll it.
    expect(JSON.parse(other.content[0].text)).toMatchObject({
      code: "initiative-busy",
      retryable: true,
      detail: { taskId: first.taskId },
    });
    // Another initiative: the principal's one slot is taken.
    const elsewhere = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: "DEMO-302" },
    });
    expect(JSON.parse(elsewhere.content[0].text).code).toBe("task-limit");
    const done = await settle(s, first.taskId);
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent.data).toMatchObject({ status: "PASS", commit: head });
    expect(await host.store.list()).toHaveLength(1);
    await s.close();
  }, 60_000);

  test("a head that moves between submission and start is refused: nothing runs", async () => {
    world = createWorld();
    const thread = createThreadTaskWorker({ env: world.env as Record<string, string> });
    let checkout = "";
    // A commit lands after the task was submitted, before its worker starts.
    const worker: TaskHost["worker"] = {
      kind: "local",
      start: (job, events) => {
        world.commitFile(checkout, "later.txt", "x\n", `chore: later\n\nTicket: ${TICKET}`);
        return thread.start(job, events);
      },
    };
    const host = { ...taskHost(), worker };
    const s = await serve(options(host), taskClient());
    const marker = path.join(world.root, "ran");
    ({ checkout } = await initiative(s, 0));
    world.commitFile(
      checkout,
      "check.sh",
      `#!/bin/sh\ntouch ${marker}\nexit 0\n`,
      `feat: marked check\n\nTicket: ${TICKET}`,
    );
    const head = world.sh(checkout, "git", "rev-parse", "HEAD");
    const task = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    const done = await settle(s, task.taskId);
    expect(done).toMatchObject({
      status: "failed",
      error: {
        data: { code: "head-moved", retryable: false, hint: expect.stringContaining("call again") },
      },
    });
    expect(existsSync(marker)).toBe(false);
    expect((await host.store.get(task.taskId))?.head).toBe(head);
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
  test("red and green run the pinned test runner on the worker and record verified evidence; status stays synchronous", async () => {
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
    expect(done.result.structuredContent.data.tests).toEqual(["adds"]);
    const status = await tdd("status");
    expect(status.resultType ?? "complete").toBe("complete");
    let cli = await world.cli(["tdd", "status", TICKET]);
    expect(cli.json.tdd.currentCycle.phase).toBe("red-verified");

    // GREEN before the implementation: a task whose result is the call's own refusal.
    const early = await tdd("green");
    expect(early.resultType).toBe("task");
    const refused = await settle(s, early.taskId);
    expect(refused.status).toBe("completed");
    expect(refused.result.isError).toBe(true);
    expect(JSON.parse(refused.result.content[0].text).detail.reason).toBe(
      "tdd-invalid-green-evidence",
    );

    // GREEN with the implementation: the same frozen test, now passing, recorded as evidence.
    mkdirSync(path.join(checkout, "src"), { recursive: true });
    writeFileSync(
      path.join(checkout, "src/sum.ts"),
      "export const sum = (a: number, b: number) => a + b;\n",
    );
    const green = await tdd("green");
    expect(green.resultType).toBe("task");
    const passed = await settle(s, green.taskId);
    expect(passed.status).toBe("completed");
    expect(passed.result.structuredContent).toMatchObject({
      tool: "comforge_tdd",
      ok: true,
      data: {
        classification: "accepted",
        phase: "green-verified",
        tests: ["test/sum.test.ts::adds"],
        counts: { total: 1, passed: 1, failed: 0, errored: 0, skipped: 0 },
      },
    });
    cli = await world.cli(["tdd", "status", TICKET]);
    expect(cli.json.tdd.currentCycle.phase).toBe("green-verified");
    // Every task is bound to the commit it was submitted at.
    const head = world.sh(checkout, "git", "rev-parse", "HEAD");
    for (const id of [red.taskId, early.taskId, green.taskId])
      expect((await host.store.get(id))?.head).toBe(head);
    await s.close();
  }, 120_000);
});

describe("tasks over Streamable HTTP", () => {
  test("a host-isolated worker serves tasks; two instances share the store without affinity", async () => {
    world = createWorld();
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-http-"));
    stores.push(dir);
    const thread = createThreadTaskWorker({ env: world.env as Record<string, string> });
    // Stands in for a host's isolated worker: the test's isolation is the synthetic world.
    // A wrapper, not the reference worker relabelled: that is refused over HTTP (below).
    const isolated = {
      kind: "isolated" as const,
      start: (job: never, events: never) => thread.start(job, events),
    };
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
    // No host path reaches an HTTP caller, through a task either: a stored result naming the
    // checkout is presented as a synchronous HTTP result is.
    expect(JSON.stringify(done)).not.toContain(world.root);
    await host().store.update(created.taskId, (x) => x);
    const at = new Date().toISOString();
    const named = `task_${"b".repeat(32)}`;
    await host().store.create({
      ...((await host().store.get(created.taskId)) as TaskRecord),
      taskId: named,
      createdAt: at,
      lastUpdatedAt: at,
      result: { content: [{ type: "text", text: `failed in ${world.primary}/src` }] },
    });
    const shown = await request("tasks/get", { taskId: named });
    expect(JSON.stringify(shown)).not.toContain(world.root);
    expect(shown.result.content[0].text).toBe("failed in <host>/src");
    await c.close();
  }, 60_000);

  test("the reference worker is refused over HTTP, however it is labelled", async () => {
    world = createWorld();
    const { createHttpHandler } = await import("../src/http.ts");
    const relabelled = {
      ...createThreadTaskWorker(),
      kind: "isolated" as const,
    };
    expect(() =>
      createHttpHandler({
        repositories: [world.binding],
        host: world.host(),
        authenticate: () => executor,
        allowedHosts: ["h"],
        allowedOrigins: [],
        isolation: { id: "test-vm", runtime: (b) => world.rt(b.root) },
        tasks: { store: createMemoryTaskStore(), worker: relabelled },
      }),
    ).toThrow(/isolated worker/);
  });
});

describe("what a task host cannot be configured to do", () => {
  test("the local worker where the host replaces state, policy or credentials; limits that cannot work", () => {
    world = createWorld();
    const local: TaskHost = { store: createMemoryTaskStore(), worker: createThreadTaskWorker() };
    for (const extra of [
      { state: () => undefined },
      { hostPolicy: () => undefined },
      { credentials: () => undefined },
    ])
      expect(() =>
        createComforgeMcpServer({ ...options(local), host: world.host(extra as never) }),
      ).toThrow(/local task worker/);
    for (const limits of [
      { leaseMs: 100 },
      { maxWorking: 0 },
      { maxWorkingPerPrincipal: 1.5 },
      { timeoutMs: -1 },
    ])
      expect(() => createComforgeMcpServer(options({ ...local, limits }))).toThrow(/tasks:/);
  });

  test("finished tasks beyond maxStored go, oldest first, before their lifetime ends", async () => {
    world = createWorld();
    const host = taskHost({ maxStored: 1 });
    const s = await serve(options(host), taskClient());
    const ids: string[] = [];
    for (const ticket of ["DEMO-311", "DEMO-312", "DEMO-313"]) {
      await initiative(s, 0, ticket);
      const t = await s.request("tools/call", {
        name: "comforge_verify",
        arguments: { repository: "widgets", initiative: ticket },
      });
      expect((await settle(s, t.taskId)).status).toBe("completed");
      ids.push(t.taskId);
    }
    // The third submission's sweep kept one finished task: the second; the first is gone.
    const kept = (await host.store.list()).map((r) => r.taskId).sort();
    expect(kept).toEqual([ids[1], ids[2]].sort());
    await expect(s.request("tasks/get", { taskId: ids[0] })).rejects.toThrow(/unknown task/);
    await s.close();
  }, 90_000);

  test("a 2025-era call that carries the declaration anyway is synchronous", async () => {
    world = createWorld();
    const host = taskHost();
    const s = await serve(options(host), new Client({ name: "legacy", version: "0" }));
    await initiative(s, 0);
    const r = await s.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
      _meta: {
        "io.modelcontextprotocol/clientCapabilities": { extensions: { [TASKS_EXTENSION]: {} } },
      },
    });
    expect(r.resultType).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ tool: "comforge_verify", ok: true });
    expect(await host.store.list()).toEqual([]);
    await s.close();
  }, 60_000);
});

describe("tasks under concurrency, limits and failure", () => {
  const args = { repository: "widgets", initiative: TICKET };
  const call = (s: Awaited<ReturnType<typeof serve>>, extra: Record<string, unknown> = {}) =>
    s.request("tools/call", { name: "comforge_verify", arguments: { ...args, ...extra } });

  test("concurrent identical calls create one task; concurrent distinct calls are refused", async () => {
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
    // The working task holds the initiative: both are refused, none started.
    for (const r of distinct) expect(JSON.parse(r.content[0].text).code).toBe("initiative-busy");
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

describe("the file store and its tasks across real processes", () => {
  const fixture = (name: string) => path.join(import.meta.dir, "fixtures", name);

  test("a stale lock is broken once: six processes never hold the store at the same time", async () => {
    for (let round = 0; round < 3; round++) {
      const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-lock-"));
      const marks = mkdtempSync(path.join(tmpdir(), "comforge-tasks-marks-"));
      stores.push(dir, marks);
      // A crashed writer's lock: old, and no holder to ask.
      mkdirSync(path.join(dir, "store.lock"));
      const old = new Date(Date.now() - 120_000);
      utimesSync(path.join(dir, "store.lock"), old, old);
      const startAt = Date.now() + 1_500;
      const runs = Array.from({ length: 6 }, () =>
        Bun.spawn(
          [process.execPath, fixture("storeChild.ts"), dir, marks, String(startAt), "100"],
          {
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      );
      const outputs = await Promise.all(runs.map((p) => new Response(p.stdout).text()));
      await Promise.all(runs.map((p) => p.exited));
      expect(outputs.join("")).not.toContain("OVERLAP");
      expect(outputs.filter((o) => o.includes("DONE"))).toHaveLength(6);
    }
  }, 60_000);

  test("a store directory others can write to is refused: its records would be trusted", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-open-"));
    stores.push(dir);
    chmodSync(dir, 0o777);
    expect(() => createFileTaskStore(dir)).toThrow(/mode 700/);
    chmodSync(dir, 0o700);
    expect(() => createFileTaskStore(dir)).not.toThrow();
  });

  test("a lock whose holder died on this host is taken at once, not after it ages", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-lock-"));
    stores.push(dir);
    const gone = Bun.spawn([process.execPath, "-e", "0"]);
    await gone.exited;
    mkdirSync(path.join(dir, "store.lock"));
    writeFileSync(
      path.join(dir, "store.lock", "owner"),
      JSON.stringify({ token: "x", pid: gone.pid, host: hostname() }),
    );
    const t0 = Date.now();
    await createFileTaskStore(dir).exclusive(async () => {});
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  test("a server killed mid-task: the next one reports worker-lost, runs nothing again and records no evidence", async () => {
    world = createWorld();
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tasks-restart-"));
    stores.push(dir);
    const envFile = path.join(world.root, "env.json");
    writeFileSync(envFile, JSON.stringify(world.env));
    const issue = world.specIssue(TICKET);
    const started = await world.cli(["start", TICKET, "--issue", String(issue)]);
    expect(started.code).toBe(0);
    const checkout = (started.json.checkout ??
      (started.json.data as { checkout?: string })?.checkout) as string;
    const marker = path.join(world.root, "runs.log");
    world.commitFile(
      checkout,
      "check.sh",
      `#!/bin/sh\necho start >> ${marker}\nsleep 3\necho done >> ${marker}\nexit 0\n`,
      `feat: slow check\n\nTicket: ${TICKET}`,
    );
    const head = world.sh(checkout, "git", "rev-parse", "HEAD");
    const server = async () => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [fixture("taskServer.ts"), world.primary, dir, envFile],
        stderr: "ignore",
      });
      const client = taskClient();
      await client.connect(transport);
      // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
      const request = (method: string, params: Record<string, unknown>): Promise<any> =>
        client.request({ method, params } as never, z.looseObject({}) as never);
      return { client, transport, request };
    };
    const runs = () => (existsSync(marker) ? readFileSync(marker, "utf8") : "");
    const until = async (ok: () => boolean, ms: number) => {
      for (const end = Date.now() + ms; Date.now() < end && !ok(); )
        await new Promise((r) => setTimeout(r, 50));
      return ok();
    };

    const a = await server();
    const task = await a.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect(task.resultType).toBe("task");
    expect(await until(() => runs().includes("start"), 15_000)).toBe(true);
    process.kill(a.transport.pid as number, "SIGKILL");
    await a.client.close().catch(() => {});

    const b = await server();
    let seen: { status: string; error?: { data?: { code?: string } } } = { status: "working" };
    await until(() => seen.status !== "working", 10_000);
    for (const end = Date.now() + 10_000; seen.status === "working" && Date.now() < end; ) {
      seen = await b.request("tasks/get", { taskId: task.taskId });
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(seen).toMatchObject({ status: "failed", error: { data: { code: "worker-lost" } } });
    // The killed server's command was not interrupted: it ends on its own, and nothing ran twice.
    expect(await until(() => runs().includes("done"), 10_000)).toBe(true);
    expect(runs().match(/start/g)).toHaveLength(1);
    // No evidence: the process that would have recorded the validation is gone.
    const status = await world.cli(["status", TICKET]);
    expect((status.json.lastValidation as { commit?: string } | null)?.commit).not.toBe(head);
    // Running it again is the caller's decision, and works.
    const again = await b.request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: TICKET },
    });
    expect(again.taskId).not.toBe(task.taskId);
    let done = again;
    for (const end = Date.now() + 20_000; done.status === "working" && Date.now() < end; ) {
      await new Promise((r) => setTimeout(r, 100));
      done = await b.request("tasks/get", { taskId: again.taskId });
    }
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent.data).toMatchObject({ status: "PASS", commit: head });
    expect(runs().match(/start/g)).toHaveLength(2);
    await b.client.close();
  }, 90_000);
});
