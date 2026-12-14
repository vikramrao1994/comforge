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
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync, } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { ProtocolError, ProtocolErrorCode, } from "@modelcontextprotocol/server";
import { z } from "zod";
import { INPUTS } from "./contracts.js";
import { fromRefusal, hintFor, ToolRefusal } from "./results.js";
export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const TASK_RECORD_SCHEMA = "comforge-mcp-task/v1";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
/** The first protocol revision with the Tasks extension. */
const TASKS_PROTOCOL = "2026-07-28";
/** The calls that may run as a task: a long validation or a test run, nothing that writes to GitHub. */
export function taskEligible(tool, input) {
    if (tool === "comforge_verify")
        return true;
    return tool === "comforge_tdd" && (input.action === "red" || input.action === "green");
}
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const STATUSES = new Set(["working", ...TERMINAL]);
/** The only transitions: working to any terminal state. A terminal task never changes. */
function transitionAllowed(from, to) {
    return from === to || (from === "working" && TERMINAL.has(to));
}
const TASK_ID = /^task_[0-9a-f]{32}$/;
/** A lock older than this whose holder cannot be checked is a crashed writer's. */
const LOCK_STALE_MS = 30_000;
/** How long a writer waits for a lock: longer than a stale lock lives. */
const LOCK_WAIT_MS = 45_000;
/** Whether a process on this host is alive (a permission error means it is, owned by another user). */
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
/**
 * A store in one directory: a JSON file per task, written to a temporary file, flushed, renamed
 * into place, and changed under a per-task lock. Several processes, on one host or on several
 * sharing the directory, may use it at once.
 */
export function createFileTaskStore(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // Records are trusted as written: a directory another user can write to could hold forged ones.
    const own = lstatSync(directory);
    if (!own.isDirectory() ||
        (typeof process.getuid === "function" && own.uid !== process.getuid()) ||
        (process.platform !== "win32" && (own.mode & 0o077) !== 0))
        throw new Error("the task store must be a directory owned by this user and closed to others (mode 700)");
    const file = (id) => {
        if (!TASK_ID.test(id))
            throw new Error("not a task id");
        return path.join(directory, `${id}.json`);
    };
    const syncDirectory = () => {
        try {
            const d = openSync(directory, "r");
            try {
                fsyncSync(d);
            }
            finally {
                closeSync(d);
            }
        }
        catch { }
    };
    /** `created`: also flush the directory, so a new record's name survives a crash. */
    const write = (r, created = false) => {
        const target = file(r.taskId);
        const temporary = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
        const fd = openSync(temporary, "w", 0o600);
        try {
            writeSync(fd, `${JSON.stringify(r)}\n`);
            fsyncSync(fd);
        }
        finally {
            closeSync(fd);
        }
        renameSync(temporary, target);
        if (created)
            syncDirectory();
    };
    /** A record, or null: missing, unreadable, or not a task record of this schema. */
    const read = (id) => {
        try {
            const r = JSON.parse(readFileSync(file(id), "utf8"));
            return r?.schema === TASK_RECORD_SCHEMA &&
                r.taskId === id &&
                STATUSES.has(r.status) &&
                typeof r.principal === "string"
                ? r
                : null;
        }
        catch {
            return null;
        }
    };
    // Locks are directories (mkdir is atomic: whoever creates one owns it) holding an `owner` file:
    // a token only the holder knows, its pid and host. A lock is stale when its holder is a dead
    // process on this host, or when it is older than LOCK_STALE_MS and its holder cannot be checked.
    // Breaking a stale lock happens under a second lock (`.break`), and only if the lock still has
    // the owner that was judged stale: a waiter that judged an old lock stale never removes the new
    // one another waiter has taken since.
    const owner = (lock) => {
        try {
            return readFileSync(path.join(lock, "owner"), "utf8");
        }
        catch {
            return null;
        }
    };
    const age = (p) => {
        try {
            return Date.now() - statSync(p).mtimeMs;
        }
        catch {
            return 0;
        }
    };
    const stale = (lock, seen) => {
        if (seen !== null)
            try {
                const o = JSON.parse(seen);
                if (o.host === hostname() && typeof o.pid === "number")
                    return o.pid !== process.pid && !alive(o.pid);
            }
            catch { }
        return age(lock) > LOCK_STALE_MS;
    };
    const breakIfStill = (lock, seen) => {
        const breaker = `${lock}.break`;
        try {
            mkdirSync(breaker);
        }
        catch {
            // A breaker left by a crash in the few lines below; anything younger is in use.
            if (age(breaker) > LOCK_STALE_MS)
                rmSync(breaker, { recursive: true, force: true });
            return;
        }
        try {
            if (owner(lock) === seen && stale(lock, seen))
                rmSync(lock, { recursive: true, force: true });
        }
        finally {
            rmSync(breaker, { recursive: true, force: true });
        }
    };
    const acquire = async (lock, what) => {
        const token = randomBytes(8).toString("hex");
        const mine = JSON.stringify({ token, pid: process.pid, host: hostname() });
        const deadline = Date.now() + LOCK_WAIT_MS;
        for (;;) {
            try {
                mkdirSync(lock);
                writeFileSync(path.join(lock, "owner"), mine);
                return mine;
            }
            catch (error) {
                if (error.code !== "EEXIST")
                    throw error;
            }
            const seen = owner(lock);
            if (stale(lock, seen))
                breakIfStill(lock, seen);
            if (Date.now() > deadline)
                throw new Error(`${what} is locked`);
            await new Promise((r) => setTimeout(r, 5));
        }
    };
    const release = (lock, mine) => {
        if (owner(lock) === mine)
            rmSync(lock, { recursive: true, force: true });
    };
    const withLock = async (id, work) => {
        const lock = `${file(id)}.lock`;
        const mine = await acquire(lock, `task ${id}`);
        try {
            return work();
        }
        finally {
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
            }
            finally {
                release(lock, mine);
            }
        },
        async create(r) {
            await withLock(r.taskId, () => {
                if (read(r.taskId))
                    throw new Error(`task ${r.taskId} exists`);
                write(r, true);
            });
        },
        async get(id) {
            return TASK_ID.test(id) ? read(id) : null;
        },
        async update(id, change) {
            if (!TASK_ID.test(id))
                return null;
            return withLock(id, () => {
                const current = read(id);
                if (!current)
                    return null;
                const next = change(current);
                if (next === current)
                    return current;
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
                .filter((r) => r !== null);
        },
        async delete(id) {
            if (TASK_ID.test(id))
                await withLock(id, () => rmSync(file(id), { force: true }));
        },
    };
}
/** A store in memory, for one process (tests, a single-instance host without restarts). */
export function createMemoryTaskStore() {
    const tasks = new Map();
    const copy = (r) => structuredClone(r);
    let queue = Promise.resolve();
    return {
        exclusive(work) {
            const run = queue.then(work, work);
            queue = run.catch(() => { });
            return run;
        },
        async create(r) {
            if (tasks.has(r.taskId))
                throw new Error(`task ${r.taskId} exists`);
            tasks.set(r.taskId, copy(r));
        },
        async get(id) {
            const r = tasks.get(id);
            return r ? copy(r) : null;
        },
        async update(id, change) {
            const current = tasks.get(id);
            if (!current)
                return null;
            const given = copy(current);
            const next = change(given);
            if (next === given)
                return given;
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
/** The reference worker's `start`: recognised when the object carrying it is relabelled. */
const referenceStarts = new WeakSet();
/** Whether `worker` is local: labelled so, or the reference worker relabelled `isolated`. */
export function isLocalTaskWorker(worker) {
    return worker.kind !== "isolated" || referenceStarts.has(worker.start);
}
/**
 * The reference worker: the call on a Node worker thread, with the CLI's default runtime and the
 * configuration's own credential source, as the `comforge-mcp` executable runs it locally.
 */
export function createThreadTaskWorker(options = {}) {
    const entry = new URL(import.meta.url.endsWith(".ts") ? "./taskWorker.ts" : "./taskWorker.js", import.meta.url);
    const start = (job, events) => {
        // The cancel flag is shared memory, not a message: the thread is often blocked running a
        // command, and the CLI reads the flag at its next checkpoint without the thread's event loop.
        const cancelFlag = new SharedArrayBuffer(4);
        const thread = new Worker(entry, {
            workerData: { job, cancelFlag, ...(options.env ? { env: options.env } : {}) },
            ...(options.env ? { env: options.env } : {}),
        });
        let settle = () => { };
        const done = new Promise((resolve) => {
            settle = resolve;
        });
        let ended = false;
        let stopping = null;
        const failed = (code) => ({
            kind: "failed",
            message: code === "task-timeout"
                ? "the task did not finish within its time limit"
                : "the server stopped the task",
            code,
        });
        const end = (o) => {
            if (ended)
                return;
            ended = true;
            settle(o);
            void thread.terminate();
        };
        const cancel = () => {
            Atomics.store(new Int32Array(cancelFlag), 0, 1);
            thread.postMessage({ type: "cancel" });
        };
        thread.on("message", (m) => {
            if (m.type === "started")
                events.started(m.head ?? null);
            else if (m.type === "outcome" && m.outcome)
                // Past its time limit, a call that finished is a result; one that stopped is the timeout.
                end(stopping && m.outcome.kind !== "result" ? failed(stopping) : m.outcome);
        });
        // A worker's own error text can name host paths: the task records a fixed message.
        thread.on("error", () => end(stopping
            ? failed(stopping)
            : { kind: "failed", message: "the worker failed", code: "worker-failed" }));
        thread.on("exit", () => end(stopping
            ? failed(stopping)
            : { kind: "failed", message: "the worker stopped", code: "worker-failed" }));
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
export const DEFAULT_TASK_LIMITS = {
    maxWorking: 8,
    maxWorkingPerPrincipal: 2,
    ttlMs: 60 * 60_000,
    pollIntervalMs: 1_000,
    leaseMs: 30_000,
    timeoutMs: 30 * 60_000,
    maxStored: 256,
};
const runners = new WeakMap();
function runnerOf(host) {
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
export const limitsOf = (host) => {
    const l = { ...DEFAULT_TASK_LIMITS, ...host.limits };
    const whole = (v, min) => Number.isSafeInteger(v) && v >= min;
    if (!whole(l.maxWorking, 1) || !whole(l.maxWorkingPerPrincipal, 1) || !whole(l.maxStored, 1))
        throw new Error("tasks: maxWorking, maxWorkingPerPrincipal and maxStored are integers of at least 1");
    if (!whole(l.ttlMs, 1) || !whole(l.pollIntervalMs, 1) || !whole(l.timeoutMs, 1))
        throw new Error("tasks: ttlMs, pollIntervalMs and timeoutMs are positive integers");
    // The claim is renewed every leaseMs / 3 (at least every 50 ms): a lease shorter than three
    // renewals would lapse while its worker is healthy.
    if (!whole(l.leaseMs, 150))
        throw new Error("tasks: leaseMs is an integer of at least 150");
    return l;
};
/** Wire form of a stored task (the ext-tasks v2 detailed task). */
function wire(r) {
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
const canonical = (v) => Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
        ? `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
            .join(",")}}`
        : JSON.stringify(v);
/** A refusal in the ordinary result envelope, for a task that cannot be created. */
const refusal = (code, message, detail = {}) => ({
    content: [
        { type: "text", text: JSON.stringify(fromRefusal(new ToolRefusal(code, message, 1, detail))) },
    ],
    isError: true,
});
/** A lost worker's task: failed, never run again. */
const lost = (x, at) => ({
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
const storeFailed = (error) => {
    if (error instanceof ProtocolError)
        throw error;
    throw new ProtocolError(ProtocolErrorCode.InternalError, "the task store is unavailable");
};
/** The extension object for one server (one principal). */
export function tasksExtension(ctx) {
    const limits = limitsOf(ctx.host);
    const now = ctx.host.now ?? Date.now;
    const runner = runnerOf(ctx.host);
    const { store } = ctx.host;
    const expired = (r) => TERMINAL.has(r.status) && Date.parse(r.lastUpdatedAt) + r.ttlMs < now();
    const unclaimed = (r) => r.status === "working" && r.leaseUntil < now() && !runner.runs.has(r.taskId);
    /**
     * Bounded retention: finished tasks past their lifetime go, then the oldest finished beyond
     * `maxStored`; lost workers' tasks fail. Returns what remains, read once.
     */
    const sweep = async () => {
        runner.lastSweep = now();
        const at = new Date(now()).toISOString();
        const kept = [];
        for (const r of await store.list())
            if (expired(r))
                await store.delete(r.taskId);
            else if (unclaimed(r))
                kept.push((await store.update(r.taskId, (x) => (x.status === "working" ? lost(x, at) : x))) ?? r);
            else
                kept.push(r);
        const finished = kept
            .filter((r) => TERMINAL.has(r.status))
            .sort((a, b) => Date.parse(a.lastUpdatedAt) - Date.parse(b.lastUpdatedAt));
        const surplus = new Set(finished.slice(0, Math.max(0, finished.length - limits.maxStored)).map((r) => r.taskId));
        for (const id of surplus)
            await store.delete(id);
        return kept.filter((r) => !surplus.has(r.taskId));
    };
    /** A task the principal may see: its own, unexpired, for a tool and repository it still holds. */
    const visible = async (taskId) => {
        const r = typeof taskId === "string" ? await store.get(taskId) : null;
        const b = r ? ctx.binding(r.repository) : null;
        if (!r || !b || expired(r) || r.principal !== ctx.principal.id || !ctx.listed.includes(r.tool))
            throw new ProtocolError(ProtocolErrorCode.InvalidParams, "unknown task");
        // A claim nobody renewed is a lost worker: the task failed, and nothing is retried.
        if (unclaimed(r))
            return {
                r: (await store.update(r.taskId, (x) => x.status === "working" ? lost(x, new Date(now()).toISOString()) : x)) ?? r,
                b,
            };
        return { r, b };
    };
    const finish = async (taskId, outcome, started) => {
        const at = new Date(now()).toISOString();
        const r = await store.update(taskId, (x) => {
            if (x.status !== "working")
                return x;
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
                outcome: r.status === "completed"
                    ? r.result?.isError
                        ? "refused"
                        : "ok"
                    : r.status === "cancelled"
                        ? "refused"
                        : "error",
                code: r.status === "completed"
                    ? null
                    : r.status === "cancelled"
                        ? "cancelled"
                        : (r.error?.data?.code ?? "task-failed"),
                repository: r.repository,
                durationMs: now() - started,
            });
    };
    const submit = async (tool, input, binding) => {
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
            const same = working.find((r) => head !== null &&
                r.principal === ctx.principal.id &&
                r.inputDigest === inputDigest &&
                !r.cancelRequested);
            if (same)
                return { record: same, created: false };
            // One initiative, one task at a time: they share a checkout and its evidence. The caller's
            // own working task is named, so a client that lost its id can poll it.
            const busy = working.find((r) => r.repository === binding.id && r.initiative === initiative);
            if (busy)
                return {
                    refused: refusal("initiative-busy", "a task for this initiative is working; poll it, or call again when it has finished", busy.principal === ctx.principal.id ? { taskId: busy.taskId } : {}),
                };
            if (working.length >= limits.maxWorking ||
                working.filter((r) => r.principal === ctx.principal.id).length >=
                    limits.maxWorkingPerPrincipal)
                return {
                    refused: refusal("task-limit", "too many tasks are working; poll or cancel one, or call without a task"),
                };
            const record = {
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
            return { record, created: true };
        });
        if ("refused" in decided && decided.refused)
            ctx.audit?.({
                tool,
                outcome: "refused",
                code: JSON.parse(decided.refused.content[0]?.text ?? "{}").code ?? null,
                repository: binding.id,
                durationMs: 0,
            });
        if (!("record" in decided) || !decided.created)
            return decided;
        const record = decided.record;
        const started = now();
        const run = ctx.host.worker.start({
            taskId: record.taskId,
            tool,
            arguments: input,
            repository: binding,
            principal: ctx.principal,
            expectedHead: head,
        }, {
            started: (at) => void store
                .update(record.taskId, (x) => x.status === "working"
                ? {
                    ...x,
                    head: x.head ?? at,
                    statusMessage: "running",
                    lastUpdatedAt: new Date(now()).toISOString(),
                }
                : x)
                // The lease and the finish record the task; a lost note is not fatal.
                .catch(() => { }),
        });
        // While it runs: renew the claim, pass on a cancellation requested through any instance, stop
        // a run whose task another instance gave up on, and stop it at the timeout.
        const heartbeat = setInterval(() => {
            void store
                .update(record.taskId, (x) => x.status === "working" ? { ...x, leaseUntil: now() + limits.leaseMs } : x)
                .then((x) => {
                if (x?.cancelRequested || (x && x.status !== "working"))
                    run.cancel();
            })
                .catch(() => { });
        }, Math.max(50, Math.min(limits.leaseMs / 3, 5_000)));
        const timeout = setTimeout(() => {
            run.terminate("task-timeout");
            void store
                .update(record.taskId, (x) => x.status === "working" ? { ...x, statusMessage: "stopping: past its time limit" } : x)
                .catch(() => { });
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
            }
            finally {
                // Removed only once the finish is stored: until then this instance still holds it.
                clearInterval(heartbeat);
                runner.runs.delete(record.taskId);
            }
        })
            // A finish that could not be stored leaves the task working until its lease lapses; it
            // then reads as worker-lost. Never an unhandled rejection in the server.
            .catch(() => { });
        runner.runs.set(record.taskId, { run, finished });
        return decided;
    };
    return {
        id: TASKS_EXTENSION,
        setup(ext) {
            ext.capability({});
            ext.setRequestHandler("tasks/get", { params: z.object({ taskId: z.string() }).passthrough() }, async (params) => {
                try {
                    if (now() - runner.lastSweep > 60_000)
                        await store.exclusive(sweep);
                    const { r, b } = await visible(params.taskId);
                    // Over HTTP everything a worker wrote is presented as a synchronous result is.
                    const shown = !ctx.present
                        ? r
                        : ctx.present(r, b);
                    return {
                        ...wire(shown),
                        ...(r.status === "working" ? { pollIntervalMs: limits.pollIntervalMs } : {}),
                        resultType: "complete",
                    };
                }
                catch (error) {
                    return storeFailed(error);
                }
            });
            ext.setRequestHandler("tasks/cancel", { params: z.object({ taskId: z.string() }).passthrough() }, async (params) => {
                try {
                    const { r } = await visible(params.taskId);
                    if (r.status === "working") {
                        await store.update(r.taskId, (x) => x.status === "working"
                            ? { ...x, cancelRequested: true, statusMessage: "cancelling" }
                            : x);
                        runner.runs.get(r.taskId)?.run.cancel();
                    }
                    return { resultType: "complete" };
                }
                catch (error) {
                    return storeFailed(error);
                }
            });
            ext.use("tools/call", async (request, requestCtx, next) => {
                const params = request.params ?? {};
                const envelope = requestCtx.mcpReq.envelope;
                const declared = envelope?.[CLIENT_CAPABILITIES];
                const version = envelope?.[PROTOCOL_VERSION];
                const tool = params.name;
                const input = (params.arguments ?? {});
                if (typeof version !== "string" ||
                    version < TASKS_PROTOCOL ||
                    !declared?.extensions ||
                    !Object.hasOwn(declared.extensions, TASKS_EXTENSION) ||
                    typeof tool !== "string" ||
                    !ctx.listed.includes(tool) ||
                    !taskEligible(tool, input))
                    return next(request, requestCtx);
                // The input is checked exactly as the call would check it; a refusal of any kind is the
                // synchronous call's, which refuses before anything runs.
                const parsed = INPUTS[tool].safeParse(input);
                const binding = parsed.success ? ctx.binding(input.repository) : null;
                if (!parsed.success || !binding)
                    return next(request, requestCtx);
                try {
                    const submitted = await submit(tool, parsed.data, binding);
                    if ("refused" in submitted)
                        return submitted.refused;
                    const r = submitted.record;
                    return {
                        resultType: "task",
                        ...wire(r),
                        pollIntervalMs: limits.pollIntervalMs,
                    };
                }
                catch (error) {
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
export async function stopTasks(host) {
    const runs = [...runnerOf(host).runs.values()];
    for (const { run } of runs)
        run.terminate("task-stopped");
    await Promise.all(runs.map((r) => r.finished));
}
