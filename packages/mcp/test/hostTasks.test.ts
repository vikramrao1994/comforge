import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  Client,
  type ClientExtension,
  InMemoryTransport,
  ProtocolError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio as serveSdkStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import type { Principal } from "../src/contracts.ts";
import { createPrincipalServing } from "../src/perRequest.ts";
import { createComforgeMcpServer } from "../src/server.ts";
import {
  createFileTaskStore,
  createMemoryTaskStore,
  createThreadTaskWorker,
  type HostTaskStore,
  hostTasksExtension,
  type RecordedCharge,
  reconcileHostTaskCharges,
  stopTasks,
  TASK_RECORD_SCHEMA,
  TASKS_EXTENSION,
  type TaskCharge,
  type TaskRecord,
  type TaskStore,
  type TaskToolDescriptor,
} from "../src/tasks.ts";
import { createCostfulHost } from "./fixtures/costfulHost.ts";
import { createWorld, principal, type World } from "./harness.ts";

// #153 (#158 C): a host offers its own, already registered tools as tasks, through the package's
// store, admission, limits, lease and retention. Real 2026-07-28 wire through the SDK's client;
// the renderer is a fake (fixtures/costfulHost.ts): no provider, no write.

const ALICE: Principal = { id: "alice", profiles: ["read-only"], repositories: "*" };
const BOB: Principal = { id: "bob", profiles: ["read-only"], repositories: "*" };
const MALLORY: Principal = { id: "mallory", profiles: ["read-only"], repositories: "*" };

let dirs: string[] = [];
let world: World | null = null;
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
  world?.dispose();
  world = null;
});

function fileStore() {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-host-tasks-"));
  dirs.push(dir);
  return { dir, store: createFileTaskStore(dir) };
}

function taskClient(declare = true, era: "modern" | "legacy" = "modern") {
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
      ...(era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {}),
      ...(declare ? { extensions: [tasks] } : {}),
    },
  );
}

const Any = z.looseObject({});
/** One principal's connection to `build` over the in-process transport. */
async function connect(build: () => McpServer, client = taskClient()) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const serving = serveSdkStdio(build, { transport: a });
  await client.connect(b);
  // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
  const request = (method: string, params: Record<string, unknown>): Promise<any> =>
    client.request({ method, params } as never, Any as never);
  return {
    request,
    call: (name: string, args: Record<string, unknown>) =>
      request("tools/call", { name, arguments: args }),
    close: async () => {
      await client.close();
      await serving.close();
    },
  };
}
type Conn = Awaited<ReturnType<typeof connect>>;

async function settle(c: Conn, taskId: string) {
  for (let i = 0; i < 400; i++) {
    const t = await c.request("tasks/get", { taskId });
    if (t.status !== "working") return t;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("task did not settle");
}

async function refused(p: Promise<unknown>) {
  try {
    await p;
  } catch (error) {
    if (error instanceof ProtocolError) return error.message;
    throw error;
  }
  throw new Error("expected a protocol error");
}

const input = (recordId = "rec_one", tone = "warm") => ({ recordId, tone });
const tasksOf = (store: TaskStore, limits: HostTaskStore["limits"] = {}): HostTaskStore => ({
  store,
  limits: { pollIntervalMs: 20, leaseMs: 300, ...limits },
});

describe("a host's own tool as a task (2026-07-28)", () => {
  test("tools/call answers a task; tasks/get completes it with the tool's ordinary result", async () => {
    const g = createCostfulHost({ providerMs: 80 });
    const { dir, store } = fileStore();
    const tasks = tasksOf(store);
    const c = await connect(() => g.server(ALICE, tasks));
    const created = await c.call("render_report", input("rec_one", "secret-tone-x"));
    expect(created).toMatchObject({ resultType: "task", status: "working", ttlMs: 3_600_000 });
    expect(created.taskId).toMatch(/^task_[0-9a-f]{32}$/);
    const done = await settle(c, created.taskId);
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent).toEqual({
      documentId: "doc_report_rec_one_r1",
      revision: "1",
      tone: "secret-tone-x",
    });
    expect(done.result.content[0].text).toBe("rendered doc_report_rec_one_r1");
    // The record holds what binds the task and the host's reference, never the input.
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    const raw = readFileSync(path.join(dir, files[0] as string), "utf8");
    const record = JSON.parse(raw) as TaskRecord;
    expect(record).toMatchObject({
      schema: TASK_RECORD_SCHEMA,
      kind: "host",
      tool: "render_report",
      principal: "alice",
      repository: "",
      hostTask: { revision: "1", reference: "record:rec_one", costful: true, started: true },
    });
    expect(raw).not.toContain('rec_one","tone');
    expect(record.inputDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(g.charges).toHaveLength(1);
    await c.close();
  });

  test("synchronous: a client without the declaration, a 2025-era client, a server without tasks, an invalid input", async () => {
    const g = createCostfulHost();
    const tasks = tasksOf(createMemoryTaskStore());
    for (const [build, client] of [
      [() => g.server(ALICE, tasks), taskClient(false)],
      [() => g.server(ALICE, tasks), taskClient(true, "legacy")],
      [() => g.server(ALICE, null), taskClient(true)],
    ] as const) {
      const c = await connect(build, client);
      const r = await c.call("render_summary", input());
      expect(r.resultType ?? "complete").toBe("complete");
      expect(r.structuredContent.documentId).toBe("doc_summary_rec_one_r1");
      await c.close();
    }
    // An input the descriptor rejects is the synchronous call's, which refuses it.
    const c = await connect(() => g.server(ALICE, tasks));
    const bad = await c.call("render_summary", input("rec_unknown"));
    expect(bad.resultType ?? "complete").toBe("complete");
    expect(await tasks.store.list()).toHaveLength(0);
    await c.close();
  });

  test("the identical call joins and is charged once; a distinct input never joins", async () => {
    const g = createCostfulHost({ providerMs: 150 });
    const tasks = tasksOf(createMemoryTaskStore(), { maxWorkingPerPrincipal: 4 });
    const c = await connect(() => g.server(ALICE, tasks));
    const [a, b, d] = await Promise.all([
      c.call("render_report", input()),
      c.call("render_report", input()),
      c.call("render_report", input("rec_one", "formal")),
    ]);
    expect(a.taskId).toBe(b.taskId);
    expect(d.taskId).not.toBe(a.taskId);
    expect(g.charges).toHaveLength(2);
    // Another tool with the same input is another task.
    const summary = await c.call("render_summary", input());
    expect(summary.taskId).not.toBe(a.taskId);
    await Promise.all([a, d, summary].map((t) => settle(c, t.taskId)));
    expect(g.provider).toHaveLength(3);
    await c.close();
  });

  test("one quota for synchronous calls and tasks; concurrent submissions never overrun it", async () => {
    const g = createCostfulHost({ quota: 3, providerMs: 30 });
    const tasks = tasksOf(createMemoryTaskStore(), { maxWorking: 50, maxWorkingPerPrincipal: 50 });
    // One synchronous call uses one of the three.
    const sync = await connect(() => g.server(ALICE, tasks), taskClient(false));
    expect((await sync.call("render_report", input())).structuredContent.documentId).toBeDefined();
    await sync.close();
    const c = await connect(() => g.server(ALICE, tasks));
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => c.call("render_report", input("rec_two", `t${i}`))),
    );
    const created = answers.filter((r) => r.resultType === "task");
    const refusals = answers.filter((r) => r.resultType !== "task");
    expect(created).toHaveLength(2);
    expect(refusals).toHaveLength(6);
    for (const r of refusals) {
      expect(r.isError).toBe(true);
      expect(JSON.parse(r.content[0].text)).toMatchObject({
        code: "quota-exceeded",
        retryable: false,
      });
    }
    expect(g.used.get("alice")).toBe(3);
    await Promise.all(created.map((t) => settle(c, t.taskId)));
    await c.close();
  });

  test("a revision that moves between submission and claim fails the task: nothing runs, the charge is refunded", async () => {
    const g = createCostfulHost();
    const tasks = tasksOf(createMemoryTaskStore());
    const c = await connect(() => g.server(ALICE, tasks));
    g.moveRevisionAfter(1); // the read at submission, then the record changes
    const created = await c.call("render_report", input());
    const done = await settle(c, created.taskId);
    expect(done.status).toBe("failed");
    expect(done.error.data).toMatchObject({ code: "revision-moved", retryable: false });
    expect(g.provider).toHaveLength(0);
    expect(g.refunds).toHaveLength(1);
    expect(g.used.get("alice")).toBe(0);
    await c.close();
  });

  test("authorization: refused at submission; after revocation the task is unknown to reads and cancels; another principal never sees it", async () => {
    const g = createCostfulHost({ providerMs: 200 });
    const tasks = tasksOf(createMemoryTaskStore());
    const m = await connect(() => g.server(MALLORY, tasks));
    const denied = await m.call("render_report", input());
    expect(denied.isError).toBe(true);
    expect(JSON.parse(denied.content[0].text).code).toBe("task-unauthorized");
    expect(g.charges).toHaveLength(0);
    await m.close();

    const a = await connect(() => g.server(ALICE, tasks));
    const b = await connect(() => g.server(BOB, tasks));
    const created = await a.call("render_report", input());
    expect(await refused(b.request("tasks/get", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    expect(await refused(b.request("tasks/cancel", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    g.revoke("alice");
    expect(await refused(a.request("tasks/get", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    expect(await refused(a.request("tasks/cancel", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    // A started provider call is not clawed back: the documented limit.
    await new Promise((r) => setTimeout(r, 300));
    expect(g.provider).toHaveLength(1);
    await a.close();
    await b.close();
  });

  test("cancel: a handler that stops is cancelled; one that finishes anyway is completed (the result wins)", async () => {
    for (const ignoreAbort of [false, true]) {
      const g = createCostfulHost({ providerMs: 200, ignoreAbort });
      const tasks = tasksOf(createMemoryTaskStore());
      const c = await connect(() => g.server(ALICE, tasks));
      const created = await c.call("render_report", input());
      await new Promise((r) => setTimeout(r, 40));
      await c.request("tasks/cancel", { taskId: created.taskId });
      const done = await settle(c, created.taskId);
      expect(g.provider[0]?.aborted).toBe(true);
      expect(done.status).toBe(ignoreAbort ? "completed" : "cancelled");
      expect(g.refunds).toHaveLength(0);
      await c.close();
    }
  });

  test("timeout, a failing handler and a shutdown fail with their own codes and fixed text", async () => {
    const slow = createCostfulHost({ providerMs: 5_000 });
    const t1 = tasksOf(createMemoryTaskStore(), { timeoutMs: 60 });
    const c1 = await connect(() => slow.server(ALICE, t1));
    const timed = await settle(c1, (await c1.call("render_report", input())).taskId);
    expect(timed.error.data.code).toBe("task-timeout");
    await c1.close();

    const broken = createCostfulHost({ fail: true });
    const t2 = tasksOf(createMemoryTaskStore());
    const c2 = await connect(() => broken.server(ALICE, t2));
    const failed = await settle(c2, (await c2.call("render_report", input())).taskId);
    expect(failed.error.data.code).toBe("task-failed");
    expect(JSON.stringify(failed)).not.toContain("/srv/secret");
    await c2.close();

    const g = createCostfulHost({ providerMs: 5_000, ignoreAbort: true });
    const t3 = tasksOf(createMemoryTaskStore());
    const c3 = await connect(() => g.server(ALICE, t3));
    const working = await c3.call("render_report", input());
    await new Promise((r) => setTimeout(r, 30));
    await stopTasks(t3);
    const stopped = await c3.request("tasks/get", { taskId: working.taskId });
    // Its costful handler ignored the stop and still runs: whether it took effect is unknown.
    expect(stopped.error.data.code).toBe("outcome-unknown");
    await c3.close();
  });

  test("a lost worker: a costful call that started is outcome-unknown, one that had not is worker-lost; neither runs again", async () => {
    const g = createCostfulHost();
    const store = createMemoryTaskStore();
    const at = new Date().toISOString();
    const base = (taskId: string, started: boolean): TaskRecord => ({
      schema: TASK_RECORD_SCHEMA,
      taskId,
      status: "working",
      statusMessage: "running",
      createdAt: at,
      lastUpdatedAt: at,
      ttlMs: 60_000,
      principal: "alice",
      repository: "",
      tool: "render_report",
      kind: "host",
      hostTask: { revision: "1", reference: null, costful: true, started },
      action: null,
      initiative: "",
      inputDigest: "0".repeat(64),
      head: null,
      attempt: 1,
      owner: "a-crashed-instance",
      leaseUntil: Date.now() - 1,
      cancelRequested: false,
    });
    const startedId = `task_${"a".repeat(32)}`;
    const queuedId = `task_${"b".repeat(32)}`;
    await store.create(base(startedId, true));
    await store.create(base(queuedId, false));
    // The restarted instance: a new runner on the same store.
    const c = await connect(() => g.server(ALICE, tasksOf(store)));
    const s1 = await c.request("tasks/get", { taskId: startedId });
    const s2 = await c.request("tasks/get", { taskId: queuedId });
    expect(s1.status).toBe("failed");
    expect(s1.error.data.code).toBe("outcome-unknown");
    expect(s2.error.data.code).toBe("worker-lost");
    await new Promise((r) => setTimeout(r, 50));
    expect(g.provider).toHaveLength(0);
    // A retry is an explicit new task.
    const again = await c.call("render_report", input());
    expect(again.taskId).not.toBe(startedId);
    await settle(c, again.taskId);
    await c.close();
  });

  test("records of either kind stay where they belong; a finished task expires", async () => {
    world = createWorld();
    const store = createMemoryTaskStore();
    let clock = Date.now();
    const at = new Date(clock).toISOString();
    // A 0.16.0 record (no kind): a host-only server does not see it.
    const legacyId = `task_${"c".repeat(32)}`;
    await store.create({
      schema: TASK_RECORD_SCHEMA,
      taskId: legacyId,
      status: "completed",
      createdAt: at,
      lastUpdatedAt: at,
      ttlMs: 60_000,
      principal: "alice",
      repository: "widgets",
      tool: "comforge_verify",
      action: null,
      initiative: "DEMO-1",
      inputDigest: "1".repeat(64),
      head: "abc",
      attempt: 1,
      owner: "x",
      leaseUntil: 0,
      cancelRequested: false,
      result: { content: [], resultType: "complete" },
    });
    const g = createCostfulHost();
    const tasks = { ...tasksOf(store), now: () => clock };
    const c = await connect(() => g.server(ALICE, tasks));
    expect(await refused(c.request("tasks/get", { taskId: legacyId }))).toContain("unknown task");
    const created = await c.call("render_report", input());
    const done = await settle(c, created.taskId);
    expect(done.status).toBe("completed");
    await c.close();
    // The native server reads its own record and never a host tool's.
    const native = await connect(() =>
      createComforgeMcpServer({
        repositories: [(world as World).binding],
        host: (world as World).host(),
        principal: { ...principal(["executor", "read-only"]), id: "alice" },
        transport: "stdio",
        tasks: {
          store,
          worker: createThreadTaskWorker(),
          now: () => clock,
        },
      }),
    );
    expect((await native.request("tasks/get", { taskId: legacyId })).status).toBe("completed");
    expect(await refused(native.request("tasks/get", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    await native.close();
    // Past its lifetime the finished task is gone.
    clock += 3_600_000 + 61_000;
    const later = await connect(() => g.server(ALICE, tasks));
    expect(await refused(later.request("tasks/get", { taskId: created.taskId }))).toContain(
      "unknown task",
    );
    await later.close();
  });

  test("per-principal and global limits hold for host tasks", async () => {
    const g = createCostfulHost({ providerMs: 200 });
    const tasks = tasksOf(createMemoryTaskStore(), { maxWorking: 3, maxWorkingPerPrincipal: 2 });
    const a = await connect(() => g.server(ALICE, tasks));
    const b = await connect(() => g.server(BOB, tasks));
    const r = await Promise.all([
      a.call("render_report", input("rec_one", "1")),
      a.call("render_report", input("rec_one", "2")),
      a.call("render_report", input("rec_one", "3")),
    ]);
    expect(r.filter((x) => x.resultType === "task")).toHaveLength(2);
    expect(JSON.parse(r.find((x) => x.resultType !== "task").content[0].text).code).toBe(
      "task-limit",
    );
    const b1 = await b.call("render_report", input("rec_one", "4"));
    const b2 = await b.call("render_report", input("rec_one", "5"));
    expect(b1.resultType).toBe("task");
    expect(JSON.parse(b2.content[0].text).code).toBe("task-limit");
    // A refusal charged nothing.
    expect(g.charges).toHaveLength(3);
    await new Promise((res) => setTimeout(res, 350));
    await a.close();
    await b.close();
  });
});

describe("host tasks after independent review (#158 revision)", () => {
  /** A one-tool host built around `descriptor`, to exercise one hook at a time. */
  function hostWith(descriptor: TaskToolDescriptor) {
    const tasks = tasksOf(createMemoryTaskStore());
    const build = () => {
      const s = new McpServer(
        { name: "one", version: "1" },
        {
          extensions: [
            hostTasksExtension({ tasks, principal: ALICE, tools: { render_one: descriptor } }),
          ],
        },
      );
      s.registerTool(
        "render_one",
        { description: "x", inputSchema: z.object({ n: z.number() }) },
        async () => ({ content: [{ type: "text", text: "sync" }] }),
      );
      return s;
    };
    return { tasks, build };
  }
  const base = (over: Partial<TaskToolDescriptor> = {}): TaskToolDescriptor => ({
    parse: (i) => i as Record<string, unknown>,
    revision: () => "1",
    authorize: () => true,
    run: async () => ({ content: [{ type: "text", text: "done" }] }),
    ...over,
  });

  test("a refund that throws synchronously never leaves the task working or rejects unhandled", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    let reads = 0;
    const h = hostWith(
      base({
        revision: () => String(++reads),
        quota: {
          charge: () => ({ ok: true }),
          refund: () => {
            throw new Error("refund store down");
          },
        },
      }),
    );
    const c = await connect(h.build);
    const created = await c.call("render_one", { n: 1 });
    const done = await settle(c, created.taskId);
    expect(done.error.data.code).toBe("revision-moved");
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
    await c.close();
  });

  test("a task cancelled before its claim never runs and is refunded", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let calls = 0;
    let ran = 0;
    const refunds: TaskCharge[] = [];
    const h = hostWith(
      base({
        // The second call is the claim's: it waits until the test has cancelled.
        authorize: async () => {
          if (++calls === 2) await gate;
          return true;
        },
        quota: { charge: () => ({ ok: true }), refund: (c) => void refunds.push(c) },
        run: async () => {
          ran++;
          return { content: [{ type: "text", text: "done" }] };
        },
      }),
    );
    const c = await connect(h.build);
    const created = await c.call("render_one", { n: 1 });
    await c.request("tasks/cancel", { taskId: created.taskId });
    release();
    const done = await settle(c, created.taskId);
    expect(done.status).toBe("cancelled");
    expect(ran).toBe(0);
    expect(refunds).toHaveLength(1);
    const stored = await h.tasks.store.get(created.taskId);
    expect(stored?.hostTask?.started).toBe(false);
    await c.close();
  });

  test("a host hook that fails or overflows is a refusal: nothing created, nothing charged", async () => {
    let charged = 0;
    for (const over of [
      { binding: () => "x".repeat(513) },
      {
        revision: () => {
          throw new Error("db at /srv/secret down");
        },
      },
      { reference: async () => 42 as unknown as string },
    ] as Partial<TaskToolDescriptor>[]) {
      const h = hostWith(
        base({
          ...over,
          quota: {
            charge: () => {
              charged++;
              return { ok: true };
            },
          },
        }),
      );
      const c = await connect(h.build);
      const r = await c.call("render_one", { n: 1 });
      expect(r.isError).toBe(true);
      expect(JSON.parse(r.content[0].text).code).toBe("task-failed");
      expect(JSON.stringify(r)).not.toContain("/srv/secret");
      expect(await h.tasks.store.list()).toHaveLength(0);
      await c.close();
    }
    expect(charged).toBe(0);
  });

  test("a result larger than a task may keep fails the task instead of being stored", async () => {
    const h = hostWith(
      base({ run: async () => ({ content: [{ type: "text", text: "x".repeat(1_100_000) }] }) }),
    );
    const c = await connect(h.build);
    const created = await c.call("render_one", { n: 1 });
    const done = await settle(c, created.taskId);
    expect(done.status).toBe("failed");
    expect(done.error.data.code).toBe("task-failed");
    await c.close();
  });
});

describe("a handler that does not stop (#158 revision, M1)", () => {
  /** A one-tool host whose handler waits for the test, ignoring its abort signal. */
  function stubborn(options: { costful: boolean; limits?: HostTaskStore["limits"] }) {
    const tasks = tasksOf(createMemoryTaskStore(), {
      maxWorkingPerPrincipal: 1,
      ...options.limits,
    });
    const pending: { resolve(v: unknown): void; reject(e: unknown): void; aborted: boolean }[] = [];
    const descriptor: TaskToolDescriptor = {
      parse: (i) => i as Record<string, unknown>,
      revision: () => "1",
      authorize: () => true,
      costful: options.costful,
      run: (_job, signal) =>
        new Promise((resolve, reject) => {
          const entry = { resolve, reject, aborted: false };
          signal.addEventListener("abort", () => {
            entry.aborted = true;
          });
          pending.push(entry as never);
        }),
    };
    const build = () => {
      const s = new McpServer(
        { name: "stubborn", version: "1" },
        {
          extensions: [
            hostTasksExtension({ tasks, principal: ALICE, tools: { slow: descriptor } }),
          ],
        },
      );
      s.registerTool(
        "slow",
        { description: "x", inputSchema: z.object({ n: z.number() }) },
        async () => ({ content: [{ type: "text", text: "sync" }] }),
      );
      return s;
    };
    return { tasks, build, pending };
  }

  test("past the hard limit a costful handler that never stops is outcome-unknown, and keeps its slot until it ends", async () => {
    const h = stubborn({ costful: true, limits: { timeoutMs: 40 } });
    const c = await connect(h.build);
    const first = await c.call("slow", { n: 1 });
    const failed = await settle(c, first.taskId);
    expect(failed.status).toBe("failed");
    expect(failed.error.data.code).toBe("outcome-unknown");
    expect(h.pending[0]?.aborted).toBe(true);
    // The handler still runs: its slot is held (one per principal here), and retention keeps it.
    const record = await h.tasks.store.get(first.taskId);
    expect(record?.hostTask?.uncontained).toBe(true);
    const refused = await c.call("slow", { n: 2 });
    expect(JSON.parse(refused.content[0].text).code).toBe("task-limit");
    // It ends late, with a result: not kept, the task stays failed, and the slot is free.
    h.pending[0]?.resolve({ content: [{ type: "text", text: "LATE-RESULT-7f3" }] });
    for (let i = 0; i < 100 && (await h.tasks.store.get(first.taskId))?.hostTask?.uncontained; i++)
      await new Promise((r) => setTimeout(r, 10));
    const after = await c.request("tasks/get", { taskId: first.taskId });
    expect(after.status).toBe("failed");
    expect(JSON.stringify(after)).not.toContain("LATE-RESULT-7f3");
    expect(after.statusMessage).toContain("not kept");
    const next = await c.call("slow", { n: 3 });
    expect(next.resultType).toBe("task");
    h.pending[1]?.resolve({ content: [{ type: "text", text: "ok" }] });
    await settle(c, next.taskId);
    await c.close();
  });

  test("a handler that is not costful is task-timeout; a late error is not kept either", async () => {
    const h = stubborn({ costful: false, limits: { timeoutMs: 40 } });
    const c = await connect(h.build);
    const t = await c.call("slow", { n: 1 });
    const failed = await settle(c, t.taskId);
    expect(failed.error.data.code).toBe("task-timeout");
    h.pending[0]?.reject(new Error("late failure at /srv/secret"));
    for (let i = 0; i < 100 && (await h.tasks.store.get(t.taskId))?.hostTask?.uncontained; i++)
      await new Promise((r) => setTimeout(r, 10));
    const after = await c.request("tasks/get", { taskId: t.taskId });
    expect(after.error.data.code).toBe("task-timeout");
    expect(JSON.stringify(after)).not.toContain("/srv/secret");
    await c.close();
  });

  test("a cancelled handler that finishes anyway is completed; one that never does stays working until its time limit", async () => {
    const h = stubborn({ costful: true, limits: { timeoutMs: 60, maxWorkingPerPrincipal: 2 } });
    const c = await connect(h.build);
    const a = await c.call("slow", { n: 1 });
    const b = await c.call("slow", { n: 2 });
    await new Promise((r) => setTimeout(r, 10));
    await c.request("tasks/cancel", { taskId: a.taskId });
    await c.request("tasks/cancel", { taskId: b.taskId });
    expect((await c.request("tasks/get", { taskId: b.taskId })).status).toBe("working");
    h.pending[0]?.resolve({ content: [{ type: "text", text: "finished anyway" }] });
    const doneA = await settle(c, a.taskId);
    expect(doneA.status).toBe("completed");
    const doneB = await settle(c, b.taskId);
    expect(doneB.error.data.code).toBe("outcome-unknown");
    h.pending[1]?.resolve({ content: [] });
    await c.close();
  });

  test("an uncontained task whose owner's claim lapsed (that process is gone) frees its slot", async () => {
    const h = stubborn({ costful: true });
    const at = new Date().toISOString();
    await h.tasks.store.create({
      schema: TASK_RECORD_SCHEMA,
      taskId: `task_${"d".repeat(32)}`,
      status: "failed",
      createdAt: at,
      lastUpdatedAt: at,
      ttlMs: 60_000,
      principal: "alice",
      repository: "",
      tool: "slow",
      kind: "host",
      hostTask: { revision: "1", reference: null, costful: true, started: true, uncontained: true },
      action: null,
      initiative: "",
      inputDigest: "2".repeat(64),
      head: null,
      attempt: 1,
      owner: "a-crashed-instance",
      leaseUntil: Date.now() - 1,
      cancelRequested: false,
    });
    const c = await connect(h.build);
    const t = await c.call("slow", { n: 1 });
    expect(t.resultType).toBe("task");
    h.pending[0]?.resolve({ content: [] });
    await settle(c, t.taskId);
    await c.close();
  });

  test("shutdown does not wait for a handler that never stops", async () => {
    const h = stubborn({ costful: false });
    const c = await connect(h.build);
    const t = await c.call("slow", { n: 1 });
    await new Promise((r) => setTimeout(r, 20));
    const stopped = await Promise.race([
      stopTasks(h.tasks).then(() => "stopped"),
      new Promise((r) => setTimeout(() => r("hung"), 2_000)),
    ]);
    expect(stopped).toBe("stopped");
    expect((await c.request("tasks/get", { taskId: t.taskId })).error.data.code).toBe(
      "task-stopped",
    );
    await c.close();
  });
});

describe("charges recorded and reconciled (#158 revision, M2)", () => {
  const at = new Date().toISOString();
  const charged = (
    taskId: string,
    started: boolean,
    status: TaskRecord["status"] = "failed",
  ): TaskRecord => ({
    schema: TASK_RECORD_SCHEMA,
    taskId,
    status,
    createdAt: at,
    lastUpdatedAt: at,
    ttlMs: 60_000,
    principal: "alice",
    repository: "",
    tool: "render_report",
    kind: "host",
    hostTask: { revision: "1", reference: null, costful: true, started, charged: true },
    action: null,
    initiative: "",
    inputDigest: "3".repeat(64),
    head: null,
    attempt: 1,
    owner: "gone",
    leaseUntil: Date.now() - 1,
    cancelRequested: false,
  });

  test("a crash before the handler started is refunded once; after it started, never", async () => {
    const store = createMemoryTaskStore();
    const before = `task_${"e".repeat(32)}`;
    const after = `task_${"f".repeat(32)}`;
    const working = `task_${"9".repeat(32)}`;
    await store.create(charged(before, false));
    await store.create(charged(after, true));
    await store.create(charged(working, false, "working"));
    const refunds: RecordedCharge[] = [];
    let fail = true;
    const refund = (c: RecordedCharge) => {
      if (fail) throw new Error("quota store down");
      refunds.push(c);
    };
    // The host's refund fails: nothing is marked, so it is offered again.
    expect(await reconcileHostTaskCharges({ tasks: { store }, refund })).toEqual({
      refunded: 0,
      failed: 1,
    });
    fail = false;
    expect(await reconcileHostTaskCharges({ tasks: { store }, refund })).toEqual({
      refunded: 1,
      failed: 0,
    });
    expect(refunds.map((r) => r.taskId)).toEqual([before]);
    expect(refunds[0]).toEqual({
      taskId: before,
      principal: "alice",
      tool: "render_report",
      inputDigest: "3".repeat(64),
    });
    // Reconciliation is idempotent: a second run offers nothing.
    expect(await reconcileHostTaskCharges({ tasks: { store }, refund })).toEqual({
      refunded: 0,
      failed: 0,
    });
    expect((await store.get(after))?.hostTask?.refunded).toBeUndefined();
  });

  test("a task created, charged and refused at claim is recorded charged and refunded", async () => {
    const g = createCostfulHost();
    const tasks = tasksOf(createMemoryTaskStore());
    const c = await connect(() => g.server(ALICE, tasks));
    g.moveRevisionAfter(1);
    const created = await c.call("render_report", input());
    await settle(c, created.taskId);
    const record = await tasks.store.get(created.taskId);
    expect(record?.hostTask).toMatchObject({ charged: true, refunded: true, started: false });
    expect(g.refunds.map((r) => r.taskId)).toEqual([created.taskId]);
    // Nothing is left to reconcile.
    expect(await reconcileHostTaskCharges({ tasks, refund: () => {} })).toEqual({
      refunded: 0,
      failed: 0,
    });
    await c.close();
  });

  test("a store that fails after the charge refunds that same charge at once; nothing is created", async () => {
    const g = createCostfulHost();
    const memory = createMemoryTaskStore();
    const store: TaskStore = {
      ...memory,
      create: async () => {
        throw new Error("disk full");
      },
    };
    const c = await connect(() => g.server(ALICE, tasksOf(store)));
    await expect(c.call("render_report", input())).rejects.toThrow();
    expect(g.charges).toHaveLength(1);
    expect(g.refunds.map((r) => r.taskId)).toEqual([g.charges[0]?.taskId]);
    expect(g.used.get("alice")).toBe(0);
    expect(await memory.list()).toHaveLength(0);
    await c.close();
  });

  test("concurrent identical calls are charged once; a join after revocation is refused, not charged", async () => {
    const g = createCostfulHost({ providerMs: 150 });
    const tasks = tasksOf(createMemoryTaskStore());
    const c = await connect(() => g.server(ALICE, tasks));
    const all = await Promise.all(
      Array.from({ length: 6 }, () => c.call("render_report", input())),
    );
    expect(new Set(all.map((r) => r.taskId)).size).toBe(1);
    expect(g.charges).toHaveLength(1);
    g.revoke("alice");
    const denied = await c.call("render_report", input());
    expect(JSON.parse(denied.content[0].text).code).toBe("task-unauthorized");
    expect(g.charges).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 200));
    await c.close();
  });
});

describe("what a host cannot configure", () => {
  test("a name in the package's namespace, a descriptor without its hooks, no tools, taskTools without tasks", () => {
    const g = createCostfulHost();
    const tasks = tasksOf(createMemoryTaskStore());
    const d = g.tools.render_report;
    expect(() =>
      hostTasksExtension({ tasks, principal: ALICE, tools: { comforge_verify: d } }),
    ).toThrow("own namespace");
    expect(() => hostTasksExtension({ tasks, principal: ALICE, tools: { Comforge_x: d } })).toThrow(
      "own namespace",
    );
    expect(() =>
      hostTasksExtension({
        tasks,
        principal: ALICE,
        tools: { x: { ...d, revision: undefined } as never },
      }),
    ).toThrow("revision must be a function");
    expect(() => hostTasksExtension({ tasks, principal: ALICE, tools: {} })).toThrow(
      "at least one",
    );
    world = createWorld();
    expect(() =>
      createComforgeMcpServer({
        repositories: [world?.binding as never],
        host: (world as World).host(),
        principal: ALICE,
        transport: "stdio",
        taskTools: { render_report: d },
      }),
    ).toThrow("taskTools needs tasks");
  });

  test("a descriptor for a tool the server never registered never becomes a task", async () => {
    const g = createCostfulHost();
    const tasks = tasksOf(createMemoryTaskStore());
    const c = await connect(
      () =>
        new McpServer(
          { name: "bare", version: "1" },
          { extensions: [hostTasksExtension({ tasks, principal: ALICE, tools: g.tools })] },
        ),
    );
    await expect(c.call("render_report", input())).rejects.toThrow();
    expect(await tasks.store.list()).toHaveLength(0);
    expect(g.provider).toHaveLength(0);
    await c.close();
  });
});

describe("host tasks over Streamable HTTP, through createPrincipalServing", () => {
  test("submit and poll over per-request servers; the task outlives the request that made it", async () => {
    const g = createCostfulHost({ providerMs: 60 });
    const tasks = tasksOf(fileStore().store);
    const serving = createPrincipalServing({ build: (p) => g.server(p, tasks) });
    const client = taskClient();
    await client.connect(
      new StreamableHTTPClientTransport(new URL("https://host.example.test/mcp"), {
        fetch: async (input, init) => serving.serve(new Request(input, init), ALICE),
      }),
    );
    // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
    const request = (method: string, params: Record<string, unknown>): Promise<any> =>
      client.request({ method, params } as never, Any as never);
    const created = await request("tools/call", {
      name: "render_summary",
      arguments: input("rec_two"),
    });
    expect(created.resultType).toBe("task");
    let done = created;
    for (let i = 0; i < 200 && done.status === "working"; i++) {
      await new Promise((r) => setTimeout(r, 20));
      done = await request("tasks/get", { taskId: created.taskId });
    }
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent.documentId).toBe("doc_summary_rec_two_r1");
    await client.close();
    await serving.close();
  });

  test("createComforgeMcpServer offers the host's tools as tasks next to the native ones", async () => {
    world = createWorld();
    const g = createCostfulHost({ providerMs: 20 });
    const store = createMemoryTaskStore();
    const build = () => {
      const s = createComforgeMcpServer({
        repositories: [(world as World).binding],
        host: (world as World).host(),
        principal: { ...principal(["read-only"]), id: "alice" },
        transport: "stdio",
        tasks: { store, worker: createThreadTaskWorker(), limits: { pollIntervalMs: 20 } },
        taskTools: { render_report: g.tools.render_report },
      });
      // The host registers its tool on the returned server, as with any composition.
      s.registerTool(
        "render_report",
        { description: "x", inputSchema: z.object({ recordId: z.string(), tone: z.string() }) },
        async () => ({ content: [{ type: "text", text: "sync" }] }),
      );
      return s;
    };
    const c = await connect(build);
    const created = await c.call("render_report", input());
    expect(created.resultType).toBe("task");
    expect((await settle(c, created.taskId)).status).toBe("completed");
    await c.close();
  });
});
