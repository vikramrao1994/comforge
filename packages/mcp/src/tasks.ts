/**
 * The MCP Tasks extension (`io.modelcontextprotocol/tasks`, SEP-2663, protocol 2026-07-28) for the
 * two tools whose work is long: `comforge_verify`, and `comforge_tdd` with `red` or `green`.
 * Wire shapes are the official `@modelcontextprotocol/ext-tasks` 0.2.3 `core/v2` schemas: a
 * task-capable `tools/call` answers `{resultType: "task", taskId, status, createdAt,
 * lastUpdatedAt, ttlMs, pollIntervalMs}`; `tasks/get` answers the detailed task (`working`,
 * `completed` with `result`, `failed` with `error`, `cancelled`) and `tasks/cancel` answers
 * `{resultType: "complete"}`. `input_required` and `tasks/update` are not used: no tool asks the
 * client anything.
 *
 * Off unless the host passes `tasks` ({ store, worker }). Offered only to a 2026-07-28 request
 * whose client declared the extension in its `_meta` envelope; every other call (2025-era, a
 * client without the extension, any other tool or TDD action) is the ordinary synchronous call.
 * No new authority: the per-call checks run when the task is submitted and again in the worker,
 * and a task is visible only to the principal that submitted it.
 *
 * Execution is a host worker. The reference worker (`createThreadTaskWorker`) runs the call on a
 * Node worker thread with the CLI's default runtime, as the `comforge-mcp` executable does: the
 * CLI's commands block that thread, never the server's. It is local execution, so a server over
 * HTTP refuses it; a remote host supplies a worker that runs inside its isolation.
 *
 * A task's scheduling state (this store) is not the operation ledger and not validation
 * evidence: `verify` and `tdd` record their evidence in the initiative's state, exactly as a
 * synchronous call does. Nothing is retried: a worker that stops before finishing leaves the task
 * `failed`, and the caller decides whether to run it again.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import {
  ProtocolError,
  ProtocolErrorCode,
  type ServerExtension,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { INPUTS, type Principal, type ToolName } from "./contracts.ts";
import type { RepositoryBinding } from "./host.ts";
import { fromRefusal, ToolRefusal } from "./results.ts";

export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const TASK_RECORD_SCHEMA = "comforge-mcp-task/v1";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

/** The calls that may run as a task: a long validation or a test run, nothing that writes to GitHub. */
export function taskEligible(tool: string, input: Record<string, unknown>): boolean {
  if (tool === "comforge_verify") return true;
  return tool === "comforge_tdd" && (input.action === "red" || input.action === "green");
}

export type TaskStatus = "working" | "completed" | "failed" | "cancelled";

/** A task as stored: everything the wire shows, plus what binds it and who owns it. */
export interface TaskRecord {
  schema: typeof TASK_RECORD_SCHEMA;
  taskId: string;
  status: TaskStatus;
  statusMessage?: string;
  createdAt: string;
  lastUpdatedAt: string;
  ttlMs: number;
  /** The submitting principal's id; no other principal can read or cancel the task. */
  principal: string;
  repository: string;
  tool: "comforge_verify" | "comforge_tdd";
  action: string | null;
  initiative: string;
  /** sha256 of the canonical tool input: what was asked, without storing it. */
  inputDigest: string;
  /** The initiative checkout's head when execution began; verify runs at exactly this commit. */
  head: string | null;
  attempt: 1;
  /** The server instance whose worker runs the task, and until when its claim holds. */
  owner: string;
  leaseUntil: number;
  cancelRequested: boolean;
  /** A completed task's tool result: the call's ordinary result envelope. */
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: Record<string, unknown> };
}

/**
 * Durable task storage. `update` is an atomic read-modify-write of one task; `exclusive` runs
 * `work` while no other `exclusive` section of the same store runs (in any process sharing it),
 * so a submission's limit check, join and create are one step.
 */
export interface TaskStore {
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  create(record: TaskRecord): Promise<void>;
  get(taskId: string): Promise<TaskRecord | null>;
  update(taskId: string, change: (r: TaskRecord) => TaskRecord): Promise<TaskRecord | null>;
  list(): Promise<TaskRecord[]>;
  delete(taskId: string): Promise<void>;
}

const TERMINAL = new Set<TaskStatus>(["completed", "failed", "cancelled"]);
/** The only transitions: working to any terminal state. A terminal task never changes. */
function transitionAllowed(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || (from === "working" && TERMINAL.has(to));
}
const TASK_ID = /^task_[0-9a-f]{32}$/;

/** A store in one directory: a JSON file per task, written by rename, changed under a lock. */
export function createFileTaskStore(directory: string): TaskStore {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = (id: string) => {
    if (!TASK_ID.test(id)) throw new Error("not a task id");
    return path.join(directory, `${id}.json`);
  };
  const write = (r: TaskRecord) => {
    const target = file(r.taskId);
    const temporary = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(r)}\n`, { mode: 0o600 });
    renameSync(temporary, target);
  };
  const read = (id: string): TaskRecord | null => {
    try {
      return JSON.parse(readFileSync(file(id), "utf8")) as TaskRecord;
    } catch {
      return null;
    }
  };
  // mkdir is atomic: whoever creates a lock directory owns it, marked with a token only it knows.
  // A lock older than 30 s is a crashed writer's: it is renamed away first (a rename succeeds for
  // exactly one taker), so two waiters never both take it, and a holder removes only its own.
  const acquire = async (lock: string, what: string): Promise<string> => {
    const token = randomBytes(8).toString("hex");
    for (let attempt = 0; ; attempt++) {
      try {
        mkdirSync(lock);
        writeFileSync(path.join(lock, "owner"), token);
        return token;
      } catch {
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30_000) {
            const stale = `${lock}.stale.${randomBytes(4).toString("hex")}`;
            renameSync(lock, stale);
            rmSync(stale, { recursive: true, force: true });
          }
        } catch {}
        if (attempt > 2_000) throw new Error(`${what} is locked`);
        await new Promise((r) => setTimeout(r, 5));
      }
    }
  };
  const release = (lock: string, token: string) => {
    try {
      if (readFileSync(path.join(lock, "owner"), "utf8") === token)
        rmSync(lock, { recursive: true, force: true });
    } catch {}
  };
  const withLock = async <T>(id: string, work: () => T): Promise<T> => {
    const lock = `${file(id)}.lock`;
    const token = await acquire(lock, `task ${id}`);
    try {
      return work();
    } finally {
      release(lock, token);
    }
  };
  /** Leftovers of a crashed writer: temporary files and stale lock directories. */
  const sweepLeftovers = () => {
    for (const f of readdirSync(directory))
      if (/\.(tmp|stale\.[0-9a-f]+)$/.test(f))
        try {
          if (Date.now() - statSync(path.join(directory, f)).mtimeMs > 60_000)
            rmSync(path.join(directory, f), { recursive: true, force: true });
        } catch {}
  };
  return {
    async exclusive(work) {
      const lock = path.join(directory, "store.lock");
      const token = await acquire(lock, "the task store");
      try {
        sweepLeftovers();
        return await work();
      } finally {
        release(lock, token);
      }
    },
    async create(r) {
      await withLock(r.taskId, () => {
        if (read(r.taskId)) throw new Error(`task ${r.taskId} exists`);
        write(r);
      });
    },
    async get(id) {
      return TASK_ID.test(id) ? read(id) : null;
    },
    async update(id, change) {
      if (!TASK_ID.test(id)) return null;
      return withLock(id, () => {
        const current = read(id);
        if (!current) return null;
        const next = change(current);
        if (!transitionAllowed(current.status, next.status))
          throw new Error(`task ${id}: ${current.status} cannot become ${next.status}`);
        write(next);
        return next;
      });
    },
    async list() {
      return readdirSync(directory)
        .filter((f) => /^task_[0-9a-f]{32}\.json$/.test(f))
        .map((f) => read(f.slice(0, -5)))
        .filter((r): r is TaskRecord => r !== null);
    },
    async delete(id) {
      if (TASK_ID.test(id)) rmSync(file(id), { force: true });
    },
  };
}

/** A store in memory, for one process (tests, a single-instance host without restarts). */
export function createMemoryTaskStore(): TaskStore {
  const tasks = new Map<string, TaskRecord>();
  const copy = (r: TaskRecord) => structuredClone(r);
  let queue: Promise<unknown> = Promise.resolve();
  return {
    exclusive(work) {
      const run = queue.then(work, work);
      queue = run.catch(() => {});
      return run;
    },
    async create(r) {
      if (tasks.has(r.taskId)) throw new Error(`task ${r.taskId} exists`);
      tasks.set(r.taskId, copy(r));
    },
    async get(id) {
      const r = tasks.get(id);
      return r ? copy(r) : null;
    },
    async update(id, change) {
      const current = tasks.get(id);
      if (!current) return null;
      const next = change(copy(current));
      if (!transitionAllowed(current.status, next.status))
        throw new Error(`task ${id}: ${current.status} cannot become ${next.status}`);
      tasks.set(id, copy(next));
      return copy(next);
    },
    async list() {
      return [...tasks.values()].map(copy);
    },
    async delete(id) {
      tasks.delete(id);
    },
  };
}

/** What a worker runs: one tool call for one principal on one repository. */
export interface TaskJob {
  taskId: string;
  tool: "comforge_verify" | "comforge_tdd";
  arguments: Record<string, unknown>;
  repository: RepositoryBinding;
  principal: Principal;
}

export type TaskOutcome =
  | { kind: "result"; result: Record<string, unknown> }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string; code: string };

export interface TaskRun {
  /** Settles when the call ended, however it ended. */
  readonly done: Promise<TaskOutcome>;
  /** Cooperative: the call stops at its next checkpoint, or finishes if it is past the last. */
  cancel(): void;
  /**
   * Hard stop for a timeout (`task-timeout`) or shutdown (`task-stopped`); the outcome is
   * `failed` with that code. A command already running is not interrupted by it: it ends at its
   * own configured timeout, and its result is discarded.
   */
  terminate(code: "task-timeout" | "task-stopped"): void;
}

export interface TaskWorker {
  /** "local": runs the call in this process's environment, which a server over HTTP refuses. */
  readonly kind: "local" | "isolated";
  start(job: TaskJob, events: { started(head: string | null): void }): TaskRun;
}

/**
 * The reference worker: the call on a Node worker thread, with the CLI's default runtime and the
 * configuration's own credential source, as the `comforge-mcp` executable runs it locally.
 */
export function createThreadTaskWorker(
  options: {
    /** The environment repository commands run with; default this process's. */
    env?: Record<string, string>;
  } = {},
): TaskWorker {
  const entry = new URL(
    import.meta.url.endsWith(".ts") ? "./taskWorker.ts" : "./taskWorker.js",
    import.meta.url,
  );
  return {
    kind: "local",
    start(job, events) {
      // The cancel flag is shared memory, not a message: the thread is often blocked running a
      // command, and the CLI reads the flag at its next checkpoint without the thread's event loop.
      const cancelFlag = new SharedArrayBuffer(4);
      const thread = new Worker(entry, {
        workerData: { job, cancelFlag, ...(options.env ? { env: options.env } : {}) },
      });
      let settle: (o: TaskOutcome) => void = () => {};
      const done = new Promise<TaskOutcome>((resolve) => {
        settle = resolve;
      });
      let ended = false;
      const end = (o: TaskOutcome) => {
        if (ended) return;
        ended = true;
        settle(o);
        void thread.terminate();
      };
      thread.on("message", (m: { type: string; head?: string | null; outcome?: TaskOutcome }) => {
        if (m.type === "started") events.started(m.head ?? null);
        else if (m.type === "outcome" && m.outcome) end(m.outcome);
      });
      // A worker's own error text can name host paths: the task records a fixed message.
      thread.on("error", () =>
        end({ kind: "failed", message: "the worker failed", code: "worker-failed" }),
      );
      thread.on("exit", () =>
        end({ kind: "failed", message: "the worker stopped", code: "worker-failed" }),
      );
      return {
        done,
        cancel: () => {
          Atomics.store(new Int32Array(cancelFlag), 0, 1);
          thread.postMessage({ type: "cancel" });
        },
        terminate: (code) =>
          end({
            kind: "failed",
            message:
              code === "task-timeout"
                ? "the task did not finish within its time limit"
                : "the server stopped the task",
            code,
          }),
      };
    },
  };
}

export interface TaskLimits {
  /** Tasks working at once in the store, all principals. */
  maxWorking: number;
  maxWorkingPerPrincipal: number;
  /** How long a finished task stays readable. */
  ttlMs: number;
  pollIntervalMs: number;
  /** A claim not renewed for this long is a lost worker. */
  leaseMs: number;
  /** A task still working after this long is stopped and failed. */
  timeoutMs: number;
}

export const DEFAULT_TASK_LIMITS: TaskLimits = {
  maxWorking: 8,
  maxWorkingPerPrincipal: 2,
  ttlMs: 60 * 60_000,
  pollIntervalMs: 1_000,
  leaseMs: 30_000,
  timeoutMs: 30 * 60_000,
};

/** What a host passes to offer tasks: where they are kept and what runs them. */
export interface TaskHost {
  store: TaskStore;
  worker: TaskWorker;
  limits?: Partial<TaskLimits>;
  now?: () => number;
}

/** Runs that are in flight in this process, per host (a host outlives per-request servers). */
interface Runner {
  instance: string;
  runs: Map<string, { run: TaskRun; timers: ReturnType<typeof setInterval>[] }>;
}
const runners = new WeakMap<TaskHost, Runner>();
function runnerOf(host: TaskHost): Runner {
  let r = runners.get(host);
  if (!r) {
    r = {
      instance: `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`,
      runs: new Map(),
    };
    runners.set(host, r);
  }
  return r;
}

export const limitsOf = (host: TaskHost): TaskLimits => ({
  ...DEFAULT_TASK_LIMITS,
  ...host.limits,
});

/** Wire form of a stored task (the ext-tasks v2 detailed task). */
function wire(r: TaskRecord): Record<string, unknown> {
  return {
    taskId: r.taskId,
    status: r.status,
    ...(r.statusMessage ? { statusMessage: r.statusMessage } : {}),
    createdAt: r.createdAt,
    lastUpdatedAt: r.lastUpdatedAt,
    ttlMs: r.ttlMs,
    ...(r.status === "working" ? { pollIntervalMs: 0 } : {}),
    ...(r.status === "completed" && r.result ? { result: r.result } : {}),
    ...(r.status === "failed" && r.error ? { error: r.error } : {}),
  };
}

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(",")}}`
      : JSON.stringify(v);

/** What the extension needs from the server it is installed on. */
export interface TaskContext {
  host: TaskHost;
  principal: Principal;
  /** The tools this server lists for the principal. */
  listed: readonly ToolName[];
  /** The repository binding the principal may name, or null (then the call runs synchronously and is refused there). */
  binding(repository: unknown): RepositoryBinding | null;
  audit?(event: {
    tool: string;
    outcome: "ok" | "error" | "refused";
    code: string | null;
    repository: string;
    durationMs: number;
  }): void;
}

/** A refusal in the ordinary result envelope, for a task that cannot be created. */
const refusal = (code: string, message: string) => ({
  content: [{ type: "text", text: JSON.stringify(fromRefusal(new ToolRefusal(code, message))) }],
  isError: true,
});

/** A lost worker's task: failed, never run again. */
const lost = (x: TaskRecord, at: string): TaskRecord => ({
  ...x,
  status: "failed",
  lastUpdatedAt: at,
  statusMessage: "the worker stopped before the task finished",
  error: {
    code: -32603,
    message: "the worker stopped before the task finished; nothing was retried",
    data: { code: "worker-lost" },
  },
});

/** The extension object for one server (one principal). */
export function tasksExtension(ctx: TaskContext): ServerExtension {
  const limits = limitsOf(ctx.host);
  const now = ctx.host.now ?? Date.now;
  const runner = runnerOf(ctx.host);
  const { store } = ctx.host;

  /** A task the principal may see: its own, unexpired, for a tool it still holds. */
  const visible = async (taskId: string): Promise<TaskRecord> => {
    const r = typeof taskId === "string" ? await store.get(taskId) : null;
    const expired = r && TERMINAL.has(r.status) && Date.parse(r.lastUpdatedAt) + r.ttlMs < now();
    if (
      !r ||
      expired ||
      r.principal !== ctx.principal.id ||
      !ctx.listed.includes(r.tool) ||
      ctx.binding(r.repository) === null
    )
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "unknown task");
    // A claim nobody renewed is a lost worker: the task failed, and nothing is retried.
    if (r.status === "working" && r.leaseUntil < now() && !runner.runs.has(r.taskId))
      return (
        (await store.update(r.taskId, (x) =>
          x.status === "working" ? lost(x, new Date(now()).toISOString()) : x,
        )) ?? r
      );
    return r;
  };

  const finish = async (taskId: string, outcome: TaskOutcome, started: number) => {
    const at = new Date(now()).toISOString();
    const r = await store.update(taskId, (x) => {
      if (x.status !== "working") return x;
      if (outcome.kind === "result")
        return {
          ...x,
          status: "completed",
          lastUpdatedAt: at,
          result: { ...outcome.result, resultType: "complete" },
        };
      if (outcome.kind === "cancelled")
        return {
          ...x,
          status: "cancelled",
          lastUpdatedAt: at,
          statusMessage: "cancelled before it finished",
        };
      return {
        ...x,
        status: "failed",
        lastUpdatedAt: at,
        statusMessage: outcome.message,
        error: {
          code: -32603,
          message: outcome.message,
          data: { code: outcome.code },
        },
      };
    });
    if (r)
      ctx.audit?.({
        tool: r.tool,
        outcome:
          r.status === "completed"
            ? r.result?.isError
              ? "refused"
              : "ok"
            : r.status === "cancelled"
              ? "refused"
              : "error",
        code:
          r.status === "completed"
            ? null
            : r.status === "cancelled"
              ? "cancelled"
              : ((r.error?.data?.code as string) ?? "task-failed"),
        repository: r.repository,
        durationMs: now() - started,
      });
  };

  const submit = async (
    tool: TaskRecord["tool"],
    input: Record<string, unknown>,
    binding: RepositoryBinding,
  ) => {
    const inputDigest = createHash("sha256").update(canonical({ tool, input })).digest("hex");
    // One step under the store's lock: sweep, limit check, join and create, so concurrent
    // submissions (one client pipelining, or several instances on one store) cannot overrun a
    // limit or start the same call twice.
    const decided = await store.exclusive(async () => {
      const at = new Date(now()).toISOString();
      for (const r of await store.list()) {
        // Bounded retention: finished tasks past their lifetime are removed.
        if (TERMINAL.has(r.status) && Date.parse(r.lastUpdatedAt) + r.ttlMs < now())
          await store.delete(r.taskId);
        // A claim nobody renewed and no run here: a lost worker, whoever submitted it.
        else if (r.status === "working" && r.leaseUntil < now() && !runner.runs.has(r.taskId))
          await store.update(r.taskId, (x) => (x.status === "working" ? lost(x, at) : x));
      }
      const working = (await store.list()).filter((r) => r.status === "working");
      // The same call already working for this principal is that task, not a second run,
      // unless it is being cancelled.
      const same = working.find(
        (r) =>
          r.principal === ctx.principal.id && r.inputDigest === inputDigest && !r.cancelRequested,
      );
      if (same) return { record: same, created: false as const };
      if (
        working.length >= limits.maxWorking ||
        working.filter((r) => r.principal === ctx.principal.id).length >=
          limits.maxWorkingPerPrincipal
      )
        return {
          refused: refusal(
            "task-limit",
            "too many tasks are working; poll or cancel one, or call without a task",
          ),
        };
      const record: TaskRecord = {
        schema: TASK_RECORD_SCHEMA,
        taskId: `task_${randomBytes(16).toString("hex")}`,
        status: "working",
        statusMessage: "queued",
        createdAt: at,
        lastUpdatedAt: at,
        ttlMs: limits.ttlMs,
        principal: ctx.principal.id,
        repository: binding.id,
        tool,
        action: typeof input.action === "string" ? input.action : null,
        initiative: String(input.initiative),
        inputDigest,
        head: null,
        attempt: 1,
        owner: runner.instance,
        leaseUntil: now() + limits.leaseMs,
        cancelRequested: false,
      };
      await store.create(record);
      return { record, created: true as const };
    });
    if (!("record" in decided) || !decided.created) return decided;
    const record = decided.record;

    const started = now();
    const run = ctx.host.worker.start(
      {
        taskId: record.taskId,
        tool,
        arguments: input,
        repository: binding,
        principal: ctx.principal,
      },
      {
        started: (head) =>
          void store
            .update(record.taskId, (x) =>
              x.status === "working"
                ? {
                    ...x,
                    head,
                    statusMessage: "running",
                    lastUpdatedAt: new Date(now()).toISOString(),
                  }
                : x,
            )
            // The lease and the finish record the task; a lost head note is not fatal.
            .catch(() => {}),
      },
    );
    // While it runs: renew the claim, pass on a cancellation requested through any instance,
    // and stop it at the timeout.
    const heartbeat = setInterval(
      () => {
        void store
          .update(record.taskId, (x) =>
            x.status === "working" ? { ...x, leaseUntil: now() + limits.leaseMs } : x,
          )
          .then((x) => {
            if (x?.cancelRequested) run.cancel();
          })
          .catch(() => {});
      },
      Math.max(50, Math.min(limits.leaseMs / 3, 5_000)),
    );
    const timeout = setTimeout(() => run.terminate("task-timeout"), limits.timeoutMs);
    heartbeat.unref?.();
    timeout.unref?.();
    runner.runs.set(record.taskId, { run, timers: [heartbeat] });
    void run.done
      .then(async (outcome) => {
        clearInterval(heartbeat);
        clearTimeout(timeout);
        runner.runs.delete(record.taskId);
        await finish(record.taskId, outcome, started);
      })
      // A finish that could not be stored leaves the task working until its lease lapses; it
      // then reads as worker-lost. Never an unhandled rejection in the server.
      .catch(() => {});
    return decided;
  };

  return {
    id: TASKS_EXTENSION,
    setup(ext) {
      ext.capability({});
      ext.setRequestHandler(
        "tasks/get",
        { params: z.object({ taskId: z.string() }).passthrough() },
        async (params) => {
          const r = await visible(params.taskId);
          return {
            ...wire(r),
            ...(r.status === "working" ? { pollIntervalMs: limits.pollIntervalMs } : {}),
            resultType: "complete",
          } as never;
        },
      );
      ext.setRequestHandler(
        "tasks/cancel",
        { params: z.object({ taskId: z.string() }).passthrough() },
        async (params) => {
          const r = await visible(params.taskId);
          if (r.status === "working") {
            await store.update(r.taskId, (x) =>
              x.status === "working"
                ? { ...x, cancelRequested: true, statusMessage: "cancelling" }
                : x,
            );
            runner.runs.get(r.taskId)?.run.cancel();
          }
          return { resultType: "complete" } as never;
        },
      );
      ext.use("tools/call", async (request, requestCtx, next) => {
        const params =
          (request as { params?: { name?: unknown; arguments?: unknown } }).params ?? {};
        const declared = (requestCtx.mcpReq.envelope as Record<string, unknown> | undefined)?.[
          CLIENT_CAPABILITIES
        ] as { extensions?: Record<string, unknown> } | undefined;
        const tool = params.name;
        const input = (params.arguments ?? {}) as Record<string, unknown>;
        if (
          !declared?.extensions ||
          !Object.hasOwn(declared.extensions, TASKS_EXTENSION) ||
          typeof tool !== "string" ||
          !ctx.listed.includes(tool as ToolName) ||
          !taskEligible(tool, input)
        )
          return next(request, requestCtx);
        // The input is checked exactly as the call would check it; a refusal of any kind is the
        // synchronous call's, which refuses before anything runs.
        const parsed = INPUTS[tool as "comforge_verify"].safeParse(input);
        const binding = parsed.success ? ctx.binding(input.repository) : null;
        if (!parsed.success || !binding) return next(request, requestCtx);
        const submitted = await submit(
          tool as TaskRecord["tool"],
          parsed.data as Record<string, unknown>,
          binding,
        );
        if ("refused" in submitted) return submitted.refused as never;
        const r = submitted.record;
        return {
          resultType: "task",
          ...wire(r),
          pollIntervalMs: limits.pollIntervalMs,
        } as never;
      });
    },
  };
}

/** Stops every run this process holds for `host` (shutdown); their tasks become `failed`. */
export function stopTasks(host: TaskHost): void {
  for (const { run } of runnerOf(host).runs.values()) run.terminate("task-stopped");
}
