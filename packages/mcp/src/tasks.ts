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
 * A task is bound to the initiative checkout's head when it is submitted: the same call joins a
 * working task only at that same head, the worker refuses to start if the head moved, and
 * `comforge_verify` runs at exactly that commit. One initiative runs one task at a time.
 *
 * Execution is a host worker. The reference worker (`createThreadTaskWorker`) runs the call on a
 * Node worker thread with the CLI's default runtime, state and policy, as the `comforge-mcp`
 * executable does: the CLI's commands block that thread, never the server's. It is local
 * execution, so a server over HTTP refuses it however it is labelled; a remote host supplies a
 * worker that runs inside its isolation.
 *
 * A task's scheduling state (this store) is not the operation ledger and not validation
 * evidence: `verify` and `tdd` record their evidence in the initiative's state, exactly as a
 * synchronous call does. Nothing is retried: a worker that stops before finishing leaves the task
 * `failed`, and the caller decides whether to run it again.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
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
import { fromRefusal, hintFor, ToolRefusal } from "./results.ts";

export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const TASK_RECORD_SCHEMA = "comforge-mcp-task/v1";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
/** The first protocol revision with the Tasks extension. */
const TASKS_PROTOCOL = "2026-07-28";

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
  /** sha256 of the canonical tool input and the head it was submitted at, without storing them. */
  inputDigest: string;
  /** The initiative checkout's head when the task was submitted (null: it could not be read). */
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
 * Durable task storage. `update` is an atomic read-modify-write of one task (a change that returns
 * its input unchanged writes nothing); `exclusive` runs `work` while no other `exclusive` section
 * of the same store runs (in any process sharing it), so a submission's limit check, join and
 * create are one step.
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
const STATUSES = new Set<string>(["working", ...TERMINAL]);
/** The only transitions: working to any terminal state. A terminal task never changes. */
function transitionAllowed(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || (from === "working" && TERMINAL.has(to));
}
const TASK_ID = /^task_[0-9a-f]{32}$/;
/** A lock older than this whose holder cannot be checked is a crashed writer's. */
const LOCK_STALE_MS = 30_000;
/** How long a writer waits for a lock: longer than a stale lock lives. */
const LOCK_WAIT_MS = 45_000;

/** Whether a process on this host is alive (a permission error means it is, owned by another user). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * A store in one directory: a JSON file per task, written to a temporary file, flushed, renamed
 * into place, and changed under a per-task lock. Several processes, on one host or on several
 * sharing the directory, may use it at once.
 */
export function createFileTaskStore(directory: string): TaskStore {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Records are trusted as written: a directory another user can write to could hold forged ones.
  const own = lstatSync(directory);
  if (
    !own.isDirectory() ||
    (typeof process.getuid === "function" && own.uid !== process.getuid()) ||
    (process.platform !== "win32" && (own.mode & 0o077) !== 0)
  )
    throw new Error(
      "the task store must be a directory owned by this user and closed to others (mode 700)",
    );
  const file = (id: string) => {
    if (!TASK_ID.test(id)) throw new Error("not a task id");
    return path.join(directory, `${id}.json`);
  };
  const syncDirectory = () => {
    try {
      const d = openSync(directory, "r");
      try {
        fsyncSync(d);
      } finally {
        closeSync(d);
      }
    } catch {}
  };
  /** `created`: also flush the directory, so a new record's name survives a crash. */
  const write = (r: TaskRecord, created = false) => {
    const target = file(r.taskId);
    const temporary = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const fd = openSync(temporary, "w", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(r)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
    if (created) syncDirectory();
  };
  /** A record, or null: missing, unreadable, or not a task record of this schema. */
  const read = (id: string): TaskRecord | null => {
    try {
      const r = JSON.parse(readFileSync(file(id), "utf8")) as TaskRecord;
      return r?.schema === TASK_RECORD_SCHEMA &&
        r.taskId === id &&
        STATUSES.has(r.status) &&
        typeof r.principal === "string"
        ? r
        : null;
    } catch {
      return null;
    }
  };

  // Locks are directories (mkdir is atomic: whoever creates one owns it) holding an `owner` file:
  // a token only the holder knows, its pid and host. A lock is stale when its holder is a dead
  // process on this host, or when it is older than LOCK_STALE_MS and its holder cannot be checked.
  // Breaking a stale lock happens under a second lock (`.break`), and only if the lock still has
  // the owner that was judged stale: a waiter that judged an old lock stale never removes the new
  // one another waiter has taken since.
  const owner = (lock: string) => {
    try {
      return readFileSync(path.join(lock, "owner"), "utf8");
    } catch {
      return null;
    }
  };
  const age = (p: string) => {
    try {
      return Date.now() - statSync(p).mtimeMs;
    } catch {
      return 0;
    }
  };
  const stale = (lock: string, seen: string | null) => {
    if (seen !== null)
      try {
        const o = JSON.parse(seen) as { pid?: number; host?: string };
        if (o.host === hostname() && typeof o.pid === "number")
          return o.pid !== process.pid && !alive(o.pid);
      } catch {}
    return age(lock) > LOCK_STALE_MS;
  };
  const breakIfStill = (lock: string, seen: string | null) => {
    const breaker = `${lock}.break`;
    try {
      mkdirSync(breaker);
    } catch {
      // A breaker left by a crash in the few lines below; anything younger is in use.
      if (age(breaker) > LOCK_STALE_MS) rmSync(breaker, { recursive: true, force: true });
      return;
    }
    try {
      if (owner(lock) === seen && stale(lock, seen)) rmSync(lock, { recursive: true, force: true });
    } finally {
      rmSync(breaker, { recursive: true, force: true });
    }
  };
  const acquire = async (lock: string, what: string): Promise<string> => {
    const token = randomBytes(8).toString("hex");
    const mine = JSON.stringify({ token, pid: process.pid, host: hostname() });
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        mkdirSync(lock);
        writeFileSync(path.join(lock, "owner"), mine);
        return mine;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const seen = owner(lock);
      if (stale(lock, seen)) breakIfStill(lock, seen);
      if (Date.now() > deadline) throw new Error(`${what} is locked`);
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  const release = (lock: string, mine: string) => {
    if (owner(lock) === mine) rmSync(lock, { recursive: true, force: true });
  };
  const withLock = async <T>(id: string, work: () => T): Promise<T> => {
    const lock = `${file(id)}.lock`;
    const mine = await acquire(lock, `task ${id}`);
    try {
      return work();
    } finally {
      release(lock, mine);
    }
  };
  /** Leftovers of a crashed writer: temporary files and breakers. */
  const sweepLeftovers = () => {
    for (const f of readdirSync(directory))
      if (/\.(tmp|break)$/.test(f) && age(path.join(directory, f)) > 2 * LOCK_STALE_MS)
        rmSync(path.join(directory, f), { recursive: true, force: true });
  };
  return {
    async exclusive(work) {
      const lock = path.join(directory, "store.lock");
      const mine = await acquire(lock, "the task store");
      try {
        sweepLeftovers();
        return await work();
      } finally {
        release(lock, mine);
      }
    },
    async create(r) {
      await withLock(r.taskId, () => {
        if (read(r.taskId)) throw new Error(`task ${r.taskId} exists`);
        write(r, true);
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
        if (next === current) return current;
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
      if (TASK_ID.test(id)) await withLock(id, () => rmSync(file(id), { force: true }));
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
      const given = copy(current);
      const next = change(given);
      if (next === given) return given;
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
  /**
   * The initiative checkout's head the task was submitted at, or null when it could not be read.
   * A worker refuses to start (`head-moved`) when the head is no longer this one, and runs
   * `comforge_verify` at exactly this commit.
   */
  expectedHead: string | null;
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
   * `task-timeout`: stop at the next checkpoint, as a cancellation does, and report `failed` with
   * that code; a call that finished meanwhile reports its result. The run ends, and frees its
   * slot, only when the call has: a command already running ends at its own configured timeout.
   * A second `task-timeout` stops the run at once.
   * `task-stopped` (shutdown): stops the run at once and reports `failed` with that code.
   */
  terminate(code: "task-timeout" | "task-stopped"): void;
}

/**
 * Runs task jobs. A worker applies the host's execution environment to the call: the reference
 * worker applies the CLI's defaults (runtime, state, host policy, credentials), so a host with
 * its own `HostServices.state`, `hostPolicy` or `credentials` supplies a worker that applies them
 * (the server refuses the reference worker there). A worker's result is the call's result
 * envelope, already redacted (as `registerComforgeTools` does), and its failure messages are
 * fixed text: over HTTP the server hides host paths in both, and adds nothing else.
 * `kind: "isolated"` is the host's own claim that calls run inside its isolation: the server
 * recognises the reference worker relabelled, not a host's wrapper around it.
 */
export interface TaskWorker {
  /** "local": runs the call in this process's environment, which a server over HTTP refuses. */
  readonly kind: "local" | "isolated";
  start(job: TaskJob, events: { started(head: string | null): void }): TaskRun;
}

/** The reference worker's `start`: recognised when the object carrying it is relabelled. */
const referenceStarts = new WeakSet<TaskWorker["start"]>();
/** Whether `worker` is local: labelled so, or the reference worker relabelled `isolated`. */
export function isLocalTaskWorker(worker: TaskWorker): boolean {
  return worker.kind !== "isolated" || referenceStarts.has(worker.start);
}

/**
 * The reference worker: the call on a Node worker thread, with the CLI's default runtime and the
 * configuration's own credential source, as the `comforge-mcp` executable runs it locally.
 */
export function createThreadTaskWorker(
  options: {
    /**
     * The environment of the thread and of the commands it runs; default this process's. The
     * CLI drops credential variables from validation and test commands either way.
     */
    env?: Record<string, string>;
  } = {},
): TaskWorker {
  const entry = new URL(
    import.meta.url.endsWith(".ts") ? "./taskWorker.ts" : "./taskWorker.js",
    import.meta.url,
  );
  const start: TaskWorker["start"] = (job, events) => {
    // The cancel flag is shared memory, not a message: the thread is often blocked running a
    // command, and the CLI reads the flag at its next checkpoint without the thread's event loop.
    const cancelFlag = new SharedArrayBuffer(4);
    const thread = new Worker(entry, {
      workerData: { job, cancelFlag, ...(options.env ? { env: options.env } : {}) },
      ...(options.env ? { env: options.env } : {}),
    });
    let settle: (o: TaskOutcome) => void = () => {};
    const done = new Promise<TaskOutcome>((resolve) => {
      settle = resolve;
    });
    let ended = false;
    let stopping: "task-timeout" | null = null;
    const failed = (code: "task-timeout" | "task-stopped"): TaskOutcome => ({
      kind: "failed",
      message:
        code === "task-timeout"
          ? "the task did not finish within its time limit"
          : "the server stopped the task",
      code,
    });
    const end = (o: TaskOutcome) => {
      if (ended) return;
      ended = true;
      settle(o);
      void thread.terminate();
    };
    const cancel = () => {
      Atomics.store(new Int32Array(cancelFlag), 0, 1);
      thread.postMessage({ type: "cancel" });
    };
    thread.on("message", (m: { type: string; head?: string | null; outcome?: TaskOutcome }) => {
      if (m.type === "started") events.started(m.head ?? null);
      else if (m.type === "outcome" && m.outcome)
        // Past its time limit, a call that finished is a result; one that stopped is the timeout.
        end(stopping && m.outcome.kind !== "result" ? failed(stopping) : m.outcome);
    });
    // A worker's own error text can name host paths: the task records a fixed message.
    thread.on("error", () =>
      end(
        stopping
          ? failed(stopping)
          : { kind: "failed", message: "the worker failed", code: "worker-failed" },
      ),
    );
    thread.on("exit", () =>
      end(
        stopping
          ? failed(stopping)
          : { kind: "failed", message: "the worker stopped", code: "worker-failed" },
      ),
    );
    return {
      done,
      cancel,
      terminate: (code) => {
        if (code === "task-stopped" || stopping)
          end(failed(code === "task-stopped" ? code : "task-timeout"));
        else {
          stopping = code;
          cancel();
        }
      },
    };
  };
  referenceStarts.add(start);
  return { kind: "local", start };
}

export interface TaskLimits {
  /** Tasks working at once in the store, all principals. */
  maxWorking: number;
  maxWorkingPerPrincipal: number;
  /** How long a finished task stays readable. */
  ttlMs: number;
  pollIntervalMs: number;
  /** A claim not renewed for this long is a lost worker (instances sharing a store keep their clocks within it). */
  leaseMs: number;
  /** Finished tasks kept in the store; past it, the oldest finished go before their lifetime ends. */
  maxStored: number;
  /** A task still working after this long is stopped at its next checkpoint and failed. */
  timeoutMs: number;
}

export const DEFAULT_TASK_LIMITS: TaskLimits = {
  maxWorking: 8,
  maxWorkingPerPrincipal: 2,
  ttlMs: 60 * 60_000,
  pollIntervalMs: 1_000,
  leaseMs: 30_000,
  timeoutMs: 30 * 60_000,
  maxStored: 256,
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
  runs: Map<string, { run: TaskRun; finished: Promise<void> }>;
  lastSweep: number;
}
const runners = new WeakMap<TaskHost, Runner>();
function runnerOf(host: TaskHost): Runner {
  let r = runners.get(host);
  if (!r) {
    r = {
      instance: `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`,
      runs: new Map(),
      lastSweep: 0,
    };
    runners.set(host, r);
  }
  return r;
}

/** The host's limits over the defaults; a value that cannot work is a construction error. */
export const limitsOf = (host: TaskHost): TaskLimits => {
  const l = { ...DEFAULT_TASK_LIMITS, ...host.limits };
  const whole = (v: number, min: number) => Number.isSafeInteger(v) && v >= min;
  if (!whole(l.maxWorking, 1) || !whole(l.maxWorkingPerPrincipal, 1) || !whole(l.maxStored, 1))
    throw new Error(
      "tasks: maxWorking, maxWorkingPerPrincipal and maxStored are integers of at least 1",
    );
  if (!whole(l.ttlMs, 1) || !whole(l.pollIntervalMs, 1) || !whole(l.timeoutMs, 1))
    throw new Error("tasks: ttlMs, pollIntervalMs and timeoutMs are positive integers");
  // The claim is renewed every leaseMs / 3 (at least every 50 ms): a lease shorter than three
  // renewals would lapse while its worker is healthy.
  if (!whole(l.leaseMs, 150)) throw new Error("tasks: leaseMs is an integer of at least 150");
  return l;
};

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
  /** The initiative checkout's head now, read with the host's own services; null if unreadable. */
  headOf?(binding: RepositoryBinding, initiative: string): Promise<string | null>;
  /** A stored result as this server presents results (over HTTP: host paths hidden). */
  present?(result: Record<string, unknown>, binding: RepositoryBinding): Record<string, unknown>;
  audit?(event: {
    tool: string;
    outcome: "ok" | "error" | "refused";
    code: string | null;
    repository: string;
    durationMs: number;
  }): void;
}

/** A refusal in the ordinary result envelope, for a task that cannot be created. */
const refusal = (code: string, message: string, detail: Record<string, unknown> = {}) => ({
  content: [
    { type: "text", text: JSON.stringify(fromRefusal(new ToolRefusal(code, message, 1, detail))) },
  ],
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
    data: { code: "worker-lost", retryable: false, hint: hintFor("worker-lost") },
  },
});

/** A store failure, without its text (it can name the store's path). */
const storeFailed = (error: unknown): never => {
  if (error instanceof ProtocolError) throw error;
  throw new ProtocolError(ProtocolErrorCode.InternalError, "the task store is unavailable");
};

/** The extension object for one server (one principal). */
export function tasksExtension(ctx: TaskContext): ServerExtension {
  const limits = limitsOf(ctx.host);
  const now = ctx.host.now ?? Date.now;
  const runner = runnerOf(ctx.host);
  const { store } = ctx.host;
  const expired = (r: TaskRecord) =>
    TERMINAL.has(r.status) && Date.parse(r.lastUpdatedAt) + r.ttlMs < now();
  const unclaimed = (r: TaskRecord) =>
    r.status === "working" && r.leaseUntil < now() && !runner.runs.has(r.taskId);

  /**
   * Bounded retention: finished tasks past their lifetime go, then the oldest finished beyond
   * `maxStored`; lost workers' tasks fail. Returns what remains, read once.
   */
  const sweep = async (): Promise<TaskRecord[]> => {
    runner.lastSweep = now();
    const at = new Date(now()).toISOString();
    const kept: TaskRecord[] = [];
    for (const r of await store.list())
      if (expired(r)) await store.delete(r.taskId);
      else if (unclaimed(r))
        kept.push(
          (await store.update(r.taskId, (x) => (x.status === "working" ? lost(x, at) : x))) ?? r,
        );
      else kept.push(r);
    const finished = kept
      .filter((r) => TERMINAL.has(r.status))
      .sort((a, b) => Date.parse(a.lastUpdatedAt) - Date.parse(b.lastUpdatedAt));
    const surplus = new Set(
      finished.slice(0, Math.max(0, finished.length - limits.maxStored)).map((r) => r.taskId),
    );
    for (const id of surplus) await store.delete(id);
    return kept.filter((r) => !surplus.has(r.taskId));
  };

  /** A task the principal may see: its own, unexpired, for a tool and repository it still holds. */
  const visible = async (taskId: string): Promise<{ r: TaskRecord; b: RepositoryBinding }> => {
    const r = typeof taskId === "string" ? await store.get(taskId) : null;
    const b = r ? ctx.binding(r.repository) : null;
    if (!r || !b || expired(r) || r.principal !== ctx.principal.id || !ctx.listed.includes(r.tool))
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "unknown task");
    // A claim nobody renewed is a lost worker: the task failed, and nothing is retried.
    if (unclaimed(r))
      return {
        r:
          (await store.update(r.taskId, (x) =>
            x.status === "working" ? lost(x, new Date(now()).toISOString()) : x,
          )) ?? r,
        b,
      };
    return { r, b };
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
          data: {
            code: outcome.code,
            retryable: false,
            ...(hintFor(outcome.code) ? { hint: hintFor(outcome.code) } : {}),
          },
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
    const initiative = String(input.initiative);
    // The head the task is bound to, read now, with the host's own services. Unknown: no join.
    const head = (await ctx.headOf?.(binding, initiative).catch(() => null)) ?? null;
    const inputDigest = createHash("sha256").update(canonical({ tool, input, head })).digest("hex");
    // One step under the store's lock: sweep, limit check, join and create, so concurrent
    // submissions (one client pipelining, or several instances on one store) cannot overrun a
    // limit or start the same call twice.
    const decided = await store.exclusive(async () => {
      const at = new Date(now()).toISOString();
      const working = (await sweep()).filter((r) => r.status === "working");
      // The same call at the same head, working for this principal, is that task: not a second run.
      const same = working.find(
        (r) =>
          head !== null &&
          r.principal === ctx.principal.id &&
          r.inputDigest === inputDigest &&
          !r.cancelRequested,
      );
      if (same) return { record: same, created: false as const };
      // One initiative, one task at a time: they share a checkout and its evidence. The caller's
      // own working task is named, so a client that lost its id can poll it.
      const busy = working.find((r) => r.repository === binding.id && r.initiative === initiative);
      if (busy)
        return {
          refused: refusal(
            "initiative-busy",
            "a task for this initiative is working; poll it, or call again when it has finished",
            busy.principal === ctx.principal.id ? { taskId: busy.taskId } : {},
          ),
        };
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
        initiative,
        inputDigest,
        head,
        attempt: 1,
        owner: runner.instance,
        leaseUntil: now() + limits.leaseMs,
        cancelRequested: false,
      };
      await store.create(record);
      return { record, created: true as const };
    });
    if ("refused" in decided && decided.refused)
      ctx.audit?.({
        tool,
        outcome: "refused",
        code: JSON.parse(decided.refused.content[0]?.text ?? "{}").code ?? null,
        repository: binding.id,
        durationMs: 0,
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
        expectedHead: head,
      },
      {
        started: (at) =>
          void store
            .update(record.taskId, (x) =>
              x.status === "working"
                ? {
                    ...x,
                    head: x.head ?? at,
                    statusMessage: "running",
                    lastUpdatedAt: new Date(now()).toISOString(),
                  }
                : x,
            )
            // The lease and the finish record the task; a lost note is not fatal.
            .catch(() => {}),
      },
    );
    // While it runs: renew the claim, pass on a cancellation requested through any instance, stop
    // a run whose task another instance gave up on, and stop it at the timeout.
    const heartbeat = setInterval(
      () => {
        void store
          .update(record.taskId, (x) =>
            x.status === "working" ? { ...x, leaseUntil: now() + limits.leaseMs } : x,
          )
          .then((x) => {
            if (x?.cancelRequested || (x && x.status !== "working")) run.cancel();
          })
          .catch(() => {});
      },
      Math.max(50, Math.min(limits.leaseMs / 3, 5_000)),
    );
    const timeout = setTimeout(() => {
      run.terminate("task-timeout");
      void store
        .update(record.taskId, (x) =>
          x.status === "working" ? { ...x, statusMessage: "stopping: past its time limit" } : x,
        )
        .catch(() => {});
      // A call that does not reach a checkpoint within another time limit is stopped at once.
      const hard = setTimeout(() => run.terminate("task-timeout"), limits.timeoutMs);
      hard.unref?.();
      void run.done.then(() => clearTimeout(hard));
    }, limits.timeoutMs);
    heartbeat.unref?.();
    timeout.unref?.();
    const finished = run.done
      .then(async (outcome) => {
        clearTimeout(timeout);
        try {
          await finish(record.taskId, outcome, started);
        } finally {
          // Removed only once the finish is stored: until then this instance still holds it.
          clearInterval(heartbeat);
          runner.runs.delete(record.taskId);
        }
      })
      // A finish that could not be stored leaves the task working until its lease lapses; it
      // then reads as worker-lost. Never an unhandled rejection in the server.
      .catch(() => {});
    runner.runs.set(record.taskId, { run, finished });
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
          try {
            if (now() - runner.lastSweep > 60_000) await store.exclusive(sweep);

            const { r, b } = await visible(params.taskId);
            // Over HTTP everything a worker wrote is presented as a synchronous result is.
            const shown = !ctx.present
              ? r
              : (ctx.present(r as unknown as Record<string, unknown>, b) as unknown as TaskRecord);
            return {
              ...wire(shown),
              ...(r.status === "working" ? { pollIntervalMs: limits.pollIntervalMs } : {}),
              resultType: "complete",
            } as never;
          } catch (error) {
            return storeFailed(error);
          }
        },
      );
      ext.setRequestHandler(
        "tasks/cancel",
        { params: z.object({ taskId: z.string() }).passthrough() },
        async (params) => {
          try {
            const { r } = await visible(params.taskId);
            if (r.status === "working") {
              await store.update(r.taskId, (x) =>
                x.status === "working"
                  ? { ...x, cancelRequested: true, statusMessage: "cancelling" }
                  : x,
              );
              runner.runs.get(r.taskId)?.run.cancel();
            }
            return { resultType: "complete" } as never;
          } catch (error) {
            return storeFailed(error);
          }
        },
      );
      ext.use("tools/call", async (request, requestCtx, next) => {
        const params =
          (request as { params?: { name?: unknown; arguments?: unknown } }).params ?? {};
        const envelope = requestCtx.mcpReq.envelope as Record<string, unknown> | undefined;
        const declared = envelope?.[CLIENT_CAPABILITIES] as
          | { extensions?: Record<string, unknown> }
          | undefined;
        const version = envelope?.[PROTOCOL_VERSION];
        const tool = params.name;
        const input = (params.arguments ?? {}) as Record<string, unknown>;
        if (
          typeof version !== "string" ||
          version < TASKS_PROTOCOL ||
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
        try {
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
        } catch (error) {
          return storeFailed(error);
        }
      });
    },
  };
}

/**
 * Stops every run this process holds for `host` (shutdown): their tasks become `failed` with
 * `task-stopped`. Resolves when those outcomes are stored.
 */
export async function stopTasks(host: TaskHost): Promise<void> {
  const runs = [...runnerOf(host).runs.values()];
  for (const { run } of runs) run.terminate("task-stopped");
  await Promise.all(runs.map((r) => r.finished));
}
