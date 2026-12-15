import { type ServerExtension } from "@modelcontextprotocol/server";
import { type Principal, type ToolName } from "./contracts.ts";
import type { RepositoryBinding } from "./host.ts";
export declare const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export declare const TASK_RECORD_SCHEMA = "comforge-mcp-task/v1";
/** The calls that may run as a task: a long validation or a test run, nothing that writes to GitHub. */
export declare function taskEligible(tool: string, input: Record<string, unknown>): boolean;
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
    error?: {
        code: number;
        message: string;
        data?: Record<string, unknown>;
    };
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
/**
 * A store in one directory: a JSON file per task, written to a temporary file, flushed, renamed
 * into place, and changed under a per-task lock. Several processes, on one host or on several
 * sharing the directory, may use it at once.
 */
export declare function createFileTaskStore(directory: string): TaskStore;
/** A store in memory, for one process (tests, a single-instance host without restarts). */
export declare function createMemoryTaskStore(): TaskStore;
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
export type TaskOutcome = {
    kind: "result";
    result: Record<string, unknown>;
} | {
    kind: "cancelled";
} | {
    kind: "failed";
    message: string;
    code: string;
};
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
    start(job: TaskJob, events: {
        started(head: string | null): void;
    }): TaskRun;
}
/** Whether `worker` is local: labelled so, or the reference worker relabelled `isolated`. */
export declare function isLocalTaskWorker(worker: TaskWorker): boolean;
/**
 * The reference worker: the call on a Node worker thread, with the CLI's default runtime and the
 * configuration's own credential source, as the `comforge-mcp` executable runs it locally.
 */
export declare function createThreadTaskWorker(options?: {
    /**
     * The environment of the thread and of the commands it runs; default this process's. The
     * CLI drops credential variables from validation and test commands either way.
     */
    env?: Record<string, string>;
}): TaskWorker;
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
export declare const DEFAULT_TASK_LIMITS: TaskLimits;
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
    charge(charge: TaskCharge): {
        ok: true;
    } | {
        ok: false;
        message: string;
    } | Promise<{
        ok: true;
    } | {
        ok: false;
        message: string;
    }>;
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
/** A host's descriptor map, checked once: a closed allowlist of host tools. */
export declare function checkTaskTools(tools: Readonly<Record<string, TaskToolDescriptor>> | undefined): ReadonlyMap<string, TaskToolDescriptor>;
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
type TaskEngine = HostTaskStore & {
    worker?: TaskWorker;
};
/** The host's limits over the defaults; a value that cannot work is a construction error. */
export declare const limitsOf: (host: TaskEngine) => TaskLimits;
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
/** The extension object for one server (one principal). */
export declare function tasksExtension(ctx: TaskContext): ServerExtension;
/**
 * Stops every run this process holds for `host` (shutdown): their tasks become `failed` with
 * `task-stopped`. Resolves when those outcomes are stored.
 */
export declare function stopTasks(host: TaskHost | HostTaskStore): Promise<void>;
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
export declare function hostTasksExtension(options: HostTasksOptions): ServerExtension;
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
export declare function reconcileHostTaskCharges(options: {
    tasks: HostTaskStore;
    refund(charge: RecordedCharge): void | Promise<void>;
    limit?: number;
}): Promise<{
    refunded: number;
    failed: number;
}>;
export {};
