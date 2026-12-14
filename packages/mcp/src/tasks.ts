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
 * Host tools (0.17.0, `taskTools`): a host may offer its own, already registered tools as tasks
 * through a closed allowlist of `TaskToolDescriptor`s. The same store, admission, limits, lease,
 * retention, cancellation and lost-worker rules apply; the host's descriptor supplies the input
 * check, the revision the task is bound to, the authorization re-run at claim and at every read and
 * cancel, an optional quota charge made inside the admission step, and the handler. The package
 * stores no host tool input: only its digest, the revision and an optional bounded reference the
 * host owns. A host task runs in this process, under the host's handler; nothing here widens what
 * the package's own tools may execute.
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
  /** The repository binding's id; "" for a host tool's task. */
  repository: string;
  /** `comforge_verify`, `comforge_tdd`, or (with `kind: "host"`) a host tool's name. */
  tool: string;
  /** 0.17.0: "host" for a host tool's task; absent for the package's own tools (and every 0.16.0 record). */
  kind?: "host";
  /** 0.17.0, host tasks only: what binds the task, never its input. */
  hostTask?: {
    /** The revision read at submission, read again at claim. */
    revision: string;
    /** The host's own opaque, bounded reference to its payload, or null. */
    reference: string | null;
    /** A call that may start a costful outside effect: a lost worker is `outcome-unknown`. */
    costful: boolean;
    /** Whether the handler was started (claim passed). */
    started: boolean;
    /**
     * The task has ended but its handler has not: it ignored its abort signal. While its owner's
     * claim is renewed, the task keeps its slot (a costful call may still be under way) and is
     * not removed by retention.
     */
    uncontained?: boolean;
    /** The host's quota charged this task (`charge` returned ok). */
    charged?: boolean;
    /** That charge was given back (`refund` returned). */
    refunded?: boolean;
  };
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
   * 0.17.0, host tasks: settles when the work itself has ended, which may be after `done` (a
   * handler that ignored its abort signal). Absent: the work ends with `done`.
   */
  readonly contained?: Promise<void>;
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

/** 0.17.0: what a host tool's task handler receives. */
export interface HostTaskJob {
  taskId: string;
  tool: string;
  /** The input as `parse` returned it: held in memory for the run, never stored. */
  input: Record<string, unknown>;
  principal: Principal;
  /** The revision the task is bound to, equal at submission and at claim. */
  revision: string;
  /** The host's own reference from `reference`, or null. */
  reference: string | null;
}

/** 0.17.0: a tool call's ordinary result, as the host's synchronous handler returns it. */
export interface HostTaskResult {
  content: Record<string, unknown>[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** 0.17.0: one quota charge: who, which tool, which input. */
export interface TaskCharge {
  principal: Principal;
  tool: string;
  /** The task's input digest: identical inputs at one revision share it. */
  inputDigest: string;
  taskId: string;
}

/**
 * 0.17.0: the host's quota, shared with its synchronous path. `charge` runs inside the store's
 * admission step, once per created task (a join is the same task and is not charged again); a
 * refusal creates nothing. It holds every admission while it runs, so it must answer promptly
 * (well under the store's 30-second lock bound). A `charge` that throws is a refusal, and is not
 * refunded: a host whose charge can fail after counting undoes it itself. `refund` runs for a
 * task whose handler never started in this process: refused or cancelled at claim, or not
 * created. A task lost with its process before its handler started is not refunded (nothing is
 * left to do it). The host's own counter must be atomic for its synchronous and task paths
 * together: this package serializes only its own admissions.
 */
export interface TaskQuota {
  charge(
    charge: TaskCharge,
  ):
    | { ok: true }
    | { ok: false; message: string }
    | Promise<{ ok: true } | { ok: false; message: string }>;
  refund?(charge: TaskCharge): void | Promise<void>;
}

/**
 * 0.17.0: a host tool offered as a task. The tool must already be registered on the server, by the
 * host, under the same name; a name in the package's own `comforge_` namespace is refused. Only a
 * 2026-07-28 call whose client declared the Tasks extension becomes a task; every other call is
 * the host's ordinary synchronous call.
 */
export interface TaskToolDescriptor {
  /**
   * The tool's input check: the canonical validated input, or null when it is not valid (the call
   * then goes to the synchronous handler, which refuses it as it always does).
   */
  parse(input: unknown): Record<string, unknown> | null;
  /** Host context folded into the input digest besides the input (e.g. the evidence it reads). */
  binding?(input: Record<string, unknown>, principal: Principal): string | Promise<string>;
  /**
   * What the task is bound to (a record version, an evidence digest), at most 512 characters. Read
   * at submission and again at claim: a revision that moved fails the task `revision-moved`
   * before the handler runs. A joining call must be at the same revision.
   */
  revision(input: Record<string, unknown>, principal: Principal): string | Promise<string>;
  /**
   * Whether the principal may use this tool now. Run at submission, at claim, and at every
   * `tasks/get` and `tasks/cancel`: once it returns false the task is unknown to that principal.
   * It cannot stop a handler that already started.
   */
  authorize(principal: Principal): boolean | Promise<boolean>;
  /** The host's own opaque, bounded (≤ 512 characters) reference to its payload; stored, never read. */
  reference?(input: Record<string, unknown>, principal: Principal): string | Promise<string>;
  quota?: TaskQuota;
  /**
   * The handler may start a costful outside effect (a paid provider call). A task whose worker is
   * lost after its handler started then fails `outcome-unknown` instead of `worker-lost`. Neither
   * is ever run again: a retry is the caller's new task.
   */
  costful?: boolean;
  /**
   * The work: the tool's ordinary result. `signal` aborts on cancel, timeout or shutdown; honour
   * it cooperatively. A result returned after an abort still wins.
   */
  run(job: HostTaskJob, signal: AbortSignal): Promise<HostTaskResult>;
}

const HOST_TEXT_MAX = 512;
/** The largest host result a task keeps, in JSON characters: a stored result is read back whole. */
const HOST_RESULT_MAX_CHARS = 1_000_000;
/** The package's own tools' namespace: never a host task. */
const NATIVE_PREFIX = "comforge_";

/** A host's descriptor map, checked once: a closed allowlist of host tools. */
export function checkTaskTools(
  tools: Readonly<Record<string, TaskToolDescriptor>> | undefined,
): ReadonlyMap<string, TaskToolDescriptor> {
  const out = new Map<string, TaskToolDescriptor>();
  if (tools === undefined) return out;
  if (!tools || typeof tools !== "object" || Array.isArray(tools))
    throw new Error("taskTools must be an object of TaskToolDescriptor by tool name");
  for (const [name, d] of Object.entries(tools)) {
    if (name.toLowerCase().startsWith(NATIVE_PREFIX))
      throw new Error(`taskTools: ${name} is in the package's own namespace`);
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name))
      throw new Error(`taskTools: ${JSON.stringify(name)} is not a tool name`);
    for (const f of ["parse", "revision", "authorize", "run"] as const)
      if (typeof d?.[f] !== "function")
        throw new Error(`taskTools.${name}.${f} must be a function`);
    if (d.quota !== undefined && typeof d.quota?.charge !== "function")
      throw new Error(`taskTools.${name}.quota.charge must be a function`);
    out.set(name, d);
  }
  return out;
}

/**
 * 0.17.0: where host tool tasks are kept, for a host that offers only its own tools as tasks
 * (`hostTasksExtension`). Like `TaskHost`, without a worker: the host's handlers run the work.
 * Pass the same object for every request: it holds this process's runs (`stopTasks`).
 */
export interface HostTaskStore {
  store: TaskStore;
  limits?: Partial<TaskLimits>;
  now?: () => number;
}

/** What the extension runs on: a TaskHost, or a HostTaskStore (no worker: host tools only). */
type TaskEngine = HostTaskStore & { worker?: TaskWorker };

/** Runs that are in flight in this process, per host (a host outlives per-request servers). */
interface Runner {
  instance: string;
  runs: Map<string, { run: TaskRun; finished: Promise<void> }>;
  lastSweep: number;
}
const runners = new WeakMap<TaskEngine, Runner>();
function runnerOf(host: TaskEngine): Runner {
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
export const limitsOf = (host: TaskEngine): TaskLimits => {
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
  host: TaskEngine;
  principal: Principal;
  /** The package's own tools this server lists for the principal (offered as tasks only with a worker). */
  listed: readonly ToolName[];
  /** 0.17.0: host tools offered as tasks (`checkTaskTools`). */
  hostTools?: ReadonlyMap<string, TaskToolDescriptor>;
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

/**
 * A lost worker's task: failed, never run again. A costful host task whose handler had started may
 * have had its effect: `outcome-unknown`, not `worker-lost`.
 */
const lost = (x: TaskRecord, at: string): TaskRecord => {
  const unknown = x.kind === "host" && x.hostTask?.costful === true && x.hostTask.started;
  const code = unknown ? "outcome-unknown" : "worker-lost";
  return {
    ...x,
    status: "failed",
    lastUpdatedAt: at,
    statusMessage: unknown
      ? "the worker stopped after the call started; whether it took effect is unknown"
      : "the worker stopped before the task finished",
    error: {
      code: -32603,
      message: unknown
        ? "the worker stopped after the call started; whether it took effect is unknown, and nothing was retried"
        : "the worker stopped before the task finished; nothing was retried",
      data: { code, retryable: false, hint: hintFor(code) },
    },
  };
};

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
   * Whether a task holds a slot: working, or ended with a handler still running whose owner
   * renews its claim (a lapsed claim means that process, and its handler, are gone).
   */
  const occupying = (r: TaskRecord) =>
    r.status === "working" || (r.hostTask?.uncontained === true && r.leaseUntil >= now());

  /**
   * Bounded retention: finished tasks past their lifetime go, then the oldest finished beyond
   * `maxStored`; lost workers' tasks fail. Returns what remains, read once.
   */
  const sweep = async (): Promise<TaskRecord[]> => {
    runner.lastSweep = now();
    const at = new Date(now()).toISOString();
    const kept: TaskRecord[] = [];
    for (const r of await store.list())
      if (expired(r) && !occupying(r)) await store.delete(r.taskId);
      else if (unclaimed(r))
        kept.push(
          (await store.update(r.taskId, (x) => (x.status === "working" ? lost(x, at) : x))) ?? r,
        );
      else kept.push(r);
    const finished = kept
      .filter((r) => TERMINAL.has(r.status) && !occupying(r))
      .sort((a, b) => Date.parse(a.lastUpdatedAt) - Date.parse(b.lastUpdatedAt));
    const surplus = new Set(
      finished.slice(0, Math.max(0, finished.length - limits.maxStored)).map((r) => r.taskId),
    );
    for (const id of surplus) await store.delete(id);
    return kept.filter((r) => !surplus.has(r.taskId));
  };

  const hostTools = ctx.hostTools ?? new Map<string, TaskToolDescriptor>();
  /** Whether the host still authorizes the principal for its tool; a throwing hook is a no. */
  const authorized = async (d: TaskToolDescriptor) => {
    try {
      return (await d.authorize(ctx.principal)) === true;
    } catch {
      return false;
    }
  };

  /**
   * A task the principal may see: its own, unexpired, for a tool and repository it still holds
   * (a host tool: one the host still offers and still authorizes the principal for).
   */
  const visible = async (
    taskId: string,
  ): Promise<{ r: TaskRecord; b: RepositoryBinding | null }> => {
    const r = typeof taskId === "string" ? await store.get(taskId) : null;
    const unknown = () => new ProtocolError(ProtocolErrorCode.InvalidParams, "unknown task");
    if (!r || expired(r) || r.principal !== ctx.principal.id) throw unknown();
    let b: RepositoryBinding | null = null;
    if (r.kind === "host") {
      const d = hostTools.get(r.tool);
      if (!d || !(await authorized(d))) throw unknown();
    } else {
      b = ctx.binding(r.repository);
      if (!b || !ctx.host.worker || !ctx.listed.includes(r.tool as ToolName)) throw unknown();
    }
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

  /**
   * While a run works: renew the claim, pass on a cancellation requested through any instance, stop
   * a run whose task another instance gave up on, stop it at the timeout, and store its outcome.
   */
  const track = (record: TaskRecord, run: TaskRun, started: number) => {
    const heartbeat = setInterval(
      () => {
        void store
          .update(record.taskId, (x) =>
            x.status === "working" || x.hostTask?.uncontained
              ? { ...x, leaseUntil: now() + limits.leaseMs }
              : x,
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
    let contained = run.contained === undefined;
    void run.contained?.then(() => {
      contained = true;
    });
    const release = () => {
      clearInterval(heartbeat);
      runner.runs.delete(record.taskId);
    };
    // Settles when the outcome is stored (what shutdown waits for); a handler still running then
    // is followed apart from it, so shutdown never waits on work it cannot stop.
    const finished = run.done
      .then(async (outcome) => {
        clearTimeout(timeout);
        try {
          await finish(record.taskId, outcome, started);
        } catch {
          release();
          return;
        }
        if (contained || !run.contained) return release();
        // The task ended, its handler has not: it keeps its slot, under a renewed claim, until
        // the handler does. Its late result or error is not kept.
        await store
          .update(record.taskId, (x) =>
            x.hostTask ? { ...x, hostTask: { ...x.hostTask, uncontained: true } } : x,
          )
          .catch(() => {});
        void run.contained
          .then(() =>
            store.update(record.taskId, (x) =>
              x.hostTask?.uncontained
                ? {
                    ...x,
                    hostTask: { ...x.hostTask, uncontained: false },
                    statusMessage: `${x.statusMessage ?? ""}; the handler ended later, and what it returned was not kept`,
                  }
                : x,
            ),
          )
          .catch(() => {})
          .finally(release);
      })
      // A finish that could not be stored leaves the task working until its lease lapses; it
      // then reads as worker-lost. Never an unhandled rejection in the server.
      .catch(() => {});
    runner.runs.set(record.taskId, { run, finished });
  };

  const submit = async (
    tool: "comforge_verify" | "comforge_tdd",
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
      const kept = await sweep();
      const working = kept.filter((r) => r.status === "working");
      const occupied = kept.filter(occupying);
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
        occupied.length >= limits.maxWorking ||
        occupied.filter((r) => r.principal === ctx.principal.id).length >=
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
    const run = (ctx.host.worker as TaskWorker).start(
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
    track(record, run, started);
    return decided;
  };

  /** A host tool's refusal of a task, as a result envelope; audited. */
  const hostRefusal = (
    tool: string,
    code: string,
    message: string,
    detail: Record<string, unknown> = {},
  ) => {
    ctx.audit?.({ tool, outcome: "refused", code, repository: "", durationMs: 0 });
    return { refused: refusal(code, message, detail) };
  };
  /** The host's refund: best effort, whether it throws, rejects or hangs on nothing. */
  const refundOf = async (d: TaskToolDescriptor, charge: TaskCharge) => {
    if (!d.quota?.refund) return;
    try {
      await d.quota.refund(charge);
    } catch {
      // Left `charged`, not `refunded`: reconcileHostTaskCharges offers it again.
      return;
    }
    await store
      .update(charge.taskId, (x) =>
        x.hostTask ? { ...x, hostTask: { ...x.hostTask, refunded: true } } : x,
      )
      .catch(() => {});
  };
  const bounded = (v: unknown, what: string): string => {
    if (typeof v !== "string" || v.length > HOST_TEXT_MAX)
      throw new Error(`${what} must be a string of at most ${HOST_TEXT_MAX} characters`);
    return v;
  };

  /**
   * A host tool's task: admitted, charged and created in one exclusive step, then claimed (the
   * authorization and revision read again) and run in this process under the host's handler.
   */
  const submitHost = async (
    tool: string,
    d: TaskToolDescriptor,
    input: Record<string, unknown>,
  ) => {
    if (!(await authorized(d)))
      return hostRefusal(tool, "task-unauthorized", `${tool} is not permitted for this principal`);
    const principal = ctx.principal;
    let binding: string;
    let revision: string;
    let reference: string | null;
    try {
      binding = d.binding ? bounded(await d.binding(input, principal), "binding") : "";
      revision = bounded(await d.revision(input, principal), "revision");
      reference = d.reference ? bounded(await d.reference(input, principal), "reference") : null;
    } catch {
      // The host's hooks failed or returned more than the bound: nothing was created or charged.
      return hostRefusal(tool, "task-failed", "the host could not bind the task");
    }
    const inputDigest = createHash("sha256")
      .update(canonical({ kind: "host", tool, input, binding, revision }))
      .digest("hex");
    const decided = await store.exclusive(async () => {
      const at = new Date(now()).toISOString();
      const kept = await sweep();
      const working = kept.filter((r) => r.status === "working");
      const occupied = kept.filter(occupying);
      // Only the identical call (principal, tool, input, binding, revision) joins: same task.
      const same = working.find(
        (r) =>
          r.kind === "host" &&
          r.tool === tool &&
          r.principal === principal.id &&
          r.inputDigest === inputDigest &&
          !r.cancelRequested,
      );
      if (same) return { record: same, created: false as const };
      if (
        occupied.length >= limits.maxWorking ||
        occupied.filter((r) => r.principal === principal.id).length >= limits.maxWorkingPerPrincipal
      )
        return hostRefusal(
          tool,
          "task-limit",
          "too many tasks are working; poll or cancel one, or call without a task",
        );
      const taskId = `task_${randomBytes(16).toString("hex")}`;
      if (d.quota) {
        let decision: { ok: true } | { ok: false; message: string };
        try {
          decision = await d.quota.charge({ principal, tool, inputDigest, taskId });
        } catch {
          decision = { ok: false, message: "the quota could not be checked" };
        }
        if (decision?.ok !== true)
          return hostRefusal(
            tool,
            "quota-exceeded",
            String((decision as { message?: unknown })?.message ?? "quota exceeded").slice(0, 200),
          );
      }
      const record: TaskRecord = {
        schema: TASK_RECORD_SCHEMA,
        taskId,
        status: "working",
        statusMessage: "queued",
        createdAt: at,
        lastUpdatedAt: at,
        ttlMs: limits.ttlMs,
        principal: principal.id,
        repository: "",
        tool,
        kind: "host",
        hostTask: {
          revision,
          reference,
          costful: d.costful === true,
          started: false,
          ...(d.quota ? { charged: true } : {}),
        },
        action: null,
        initiative: "",
        inputDigest,
        head: null,
        attempt: 1,
        owner: runner.instance,
        leaseUntil: now() + limits.leaseMs,
        cancelRequested: false,
      };
      try {
        await store.create(record);
      } catch (error) {
        await refundOf(d, { principal, tool, inputDigest, taskId });
        throw error;
      }
      return { record, created: true as const };
    });
    if (!("record" in decided) || !decided.created) return decided;
    const record = decided.record;
    const charge = { principal, tool, inputDigest, taskId: record.taskId };
    const started = now();
    const controller = new AbortController();
    let stopping: "task-timeout" | "task-stopped" | null = null;
    let settle: (o: TaskOutcome) => void = () => {};
    const done = new Promise<TaskOutcome>((resolve) => {
      settle = resolve;
    });
    let ended = false;
    const end = (o: TaskOutcome) => {
      if (ended) return;
      ended = true;
      settle(o);
    };
    const failure = (code: string, message: string): TaskOutcome => ({
      kind: "failed",
      code,
      message,
    });
    const stopped = (code: "task-timeout" | "task-stopped") =>
      failure(
        code,
        code === "task-timeout"
          ? "the task did not finish within its time limit"
          : "the server stopped the task",
      );
    /** Whether the handler was started and has not settled: work this process cannot stop. */
    let handling = false;
    let release: () => void = () => {};
    const contained = new Promise<void>((resolve) => {
      release = resolve;
    });
    /**
     * The outcome when the task is given up while its handler still runs: a costful call may
     * still take effect, so `outcome-unknown`; otherwise the stop's own code. Never a forced
     * stop: in-process JavaScript cannot be terminated, only asked to stop.
     */
    const givenUp = (code: "task-timeout" | "task-stopped"): TaskOutcome =>
      handling && d.costful === true
        ? failure(
            "outcome-unknown",
            "the handler did not stop when asked; whether its call took effect is unknown",
          )
        : stopped(code);
    const run: TaskRun = {
      done,
      contained,
      cancel: () => controller.abort(new Error("cancelled")),
      terminate: (code) => {
        if (code === "task-stopped" || stopping) {
          stopping = code === "task-stopped" ? code : "task-timeout";
          controller.abort(new Error(stopping));
          end(givenUp(stopping));
        } else {
          stopping = code;
          controller.abort(new Error(code));
        }
      },
    };
    // The claim: authorization and revision read again; nothing runs if either changed.
    void (async () => {
      // Nothing ran: the charge is given back, and the task ends with `outcome`.
      const refuse = async (outcome: TaskOutcome) => {
        await refundOf(d, charge);
        end(outcome);
      };
      try {
        if (!(await authorized(d)))
          return await refuse(
            failure("task-unauthorized", "the principal is no longer permitted to run this tool"),
          );
        let now_: string;
        try {
          now_ = bounded(await d.revision(input, principal), "revision");
        } catch {
          return await refuse(
            failure("revision-moved", "the revision could not be read again, so nothing ran"),
          );
        }
        if (now_ !== revision)
          return await refuse(
            failure(
              "revision-moved",
              "the revision moved after the task was submitted, so nothing ran",
            ),
          );
        if (controller.signal.aborted)
          return await refuse(stopping ? stopped(stopping) : { kind: "cancelled" });
        const marked = await store
          .update(record.taskId, (x) =>
            // Started only if nobody cancelled it: a cancelled task never ran.
            x.status === "working" && x.hostTask && !x.cancelRequested
              ? {
                  ...x,
                  hostTask: { ...x.hostTask, started: true },
                  statusMessage: "running",
                  lastUpdatedAt: new Date(now()).toISOString(),
                }
              : x,
          )
          .catch(() => null);
        if (!marked || marked.status !== "working" || !marked.hostTask?.started)
          return await refuse({ kind: "cancelled" });
      } catch {
        return await refuse(failure("task-failed", "the task could not be claimed"));
      }
      let result: HostTaskResult;
      handling = true;
      try {
        result = await d.run(
          { taskId: record.taskId, tool, input, principal, revision, reference },
          controller.signal,
        );
      } catch {
        // The handler's error text is the host's and may carry anything: a fixed message.
        return end(
          stopping
            ? stopped(stopping)
            : controller.signal.aborted
              ? { kind: "cancelled" }
              : failure("task-failed", "the tool's handler failed"),
        );
      }
      // A finished result wins over a cancellation or a timeout.
      if (!result || typeof result !== "object" || !Array.isArray(result.content))
        return end(failure("task-failed", "the tool's handler returned no result"));
      // Stored and served as one result: within the bound of any tool result.
      let size = Number.POSITIVE_INFINITY;
      try {
        size = JSON.stringify(result).length;
      } catch {}
      if (size > HOST_RESULT_MAX_CHARS)
        return end(failure("task-failed", "the tool's result is larger than a task may keep"));
      end({ kind: "result", result: result as unknown as Record<string, unknown> });
    })()
      .catch(() => end(failure("task-failed", "the task could not be run")))
      .finally(() => {
        handling = false;
        release();
      });
    track(record, run, started);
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
            const shown =
              !ctx.present || !b
                ? r
                : (ctx.present(
                    r as unknown as Record<string, unknown>,
                    b,
                  ) as unknown as TaskRecord);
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
          typeof tool !== "string"
        )
          return next(request, requestCtx);
        const hostTool = hostTools.get(tool);
        if (hostTool) {
          // Only a tool the host registered on this server; anything else is the ordinary call.
          if (ext.mcp.toolInputSchemaJson(tool) === undefined) return next(request, requestCtx);
          let valid: Record<string, unknown> | null = null;
          try {
            valid = hostTool.parse(input);
          } catch {}
          if (!valid || typeof valid !== "object") return next(request, requestCtx);
          try {
            const submitted = await submitHost(tool, hostTool, valid);
            if ("refused" in submitted) return submitted.refused as never;
            return {
              resultType: "task",
              ...wire(submitted.record),
              pollIntervalMs: limits.pollIntervalMs,
            } as never;
          } catch (error) {
            return storeFailed(error);
          }
        }
        if (
          !ctx.host.worker ||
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
            tool as "comforge_verify" | "comforge_tdd",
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
export async function stopTasks(host: TaskHost | HostTaskStore): Promise<void> {
  const runs = [...runnerOf(host).runs.values()];
  for (const { run } of runs) run.terminate("task-stopped");
  await Promise.all(runs.map((r) => r.finished));
}

/** 0.17.0: what `hostTasksExtension` needs. */
export interface HostTasksOptions {
  /** The long-lived store and limits: the same object for every request. */
  tasks: HostTaskStore;
  /** The principal this server (one request's) serves. */
  principal: Principal;
  /** The closed allowlist: host tools, already registered on the server, offered as tasks. */
  tools: Readonly<Record<string, TaskToolDescriptor>>;
  audit?: TaskContext["audit"];
}

/**
 * 0.17.0: the Tasks extension for a host's own server offering only its own tools as tasks, for a
 * host composing with `registerComforgeTools`:
 *
 *   new McpServer(info, { extensions: [hostTasksExtension({ tasks, principal, tools })] })
 *
 * then `registerTool` each of `tools` as usual. A server built by `createComforgeMcpServer` takes
 * `taskTools` instead (one Tasks extension per server).
 */
export function hostTasksExtension(options: HostTasksOptions): ServerExtension {
  if (!options?.tasks?.store) throw new Error("hostTasksExtension needs tasks: { store }");
  const hostTools = checkTaskTools(options.tools);
  if (hostTools.size === 0) throw new Error("hostTasksExtension needs at least one tool");
  return tasksExtension({
    host: options.tasks,
    principal: options.principal,
    listed: [],
    hostTools,
    binding: () => null,
    ...(options.audit ? { audit: options.audit } : {}),
  });
}

/** 0.17.0: a charge that reconciliation offers back, as the store recorded it. */
export interface RecordedCharge {
  taskId: string;
  /** The principal's id (the store keeps no other part of a principal). */
  principal: string;
  tool: string;
  inputDigest: string;
}

/**
 * 0.17.0: gives back host-quota charges for tasks whose handler never started: ended (refused or
 * cancelled at claim, or lost before its claim, `worker-lost`) and charged, but not refunded,
 * for example because the process stopped, or `refund` failed, at the wrong moment. A task whose
 * handler started is never offered: its call may have taken effect. Each task is offered until
 * `refund` returns, then marked; `refund` must be idempotent by `taskId`, because a process may
 * stop between the host's refund and the mark. At most `limit` tasks per call (default 100).
 *
 * Not covered, and the host's to reconcile from its own records: a charge whose task was never
 * created (the store failed after `charge`; its refund was attempted at once), and a `charge`
 * that threw after counting. No charge is ever made twice for one task: a join is not charged.
 */
export async function reconcileHostTaskCharges(options: {
  tasks: HostTaskStore;
  refund(charge: RecordedCharge): void | Promise<void>;
  limit?: number;
}): Promise<{ refunded: number; failed: number }> {
  const { store } = options.tasks;
  const limit = options.limit ?? 100;
  let refunded = 0;
  let failed = 0;
  const candidates = (await store.list()).filter(
    (r) =>
      r.kind === "host" &&
      r.status !== "working" &&
      r.hostTask?.charged === true &&
      r.hostTask.refunded !== true &&
      r.hostTask.started === false,
  );
  for (const r of candidates.slice(0, limit)) {
    try {
      await options.refund({
        taskId: r.taskId,
        principal: r.principal,
        tool: r.tool,
        inputDigest: r.inputDigest,
      });
    } catch {
      failed++;
      continue;
    }
    await store.update(r.taskId, (x) =>
      x.hostTask ? { ...x, hostTask: { ...x.hostTask, refunded: true } } : x,
    );
    refunded++;
  }
  return { refunded, failed };
}
