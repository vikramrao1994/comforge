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
/** The host's limits over the defaults; a value that cannot work is a construction error. */
export declare const limitsOf: (host: TaskHost) => TaskLimits;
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
/** The extension object for one server (one principal). */
export declare function tasksExtension(ctx: TaskContext): ServerExtension;
/**
 * Stops every run this process holds for `host` (shutdown): their tasks become `failed` with
 * `task-stopped`. Resolves when those outcomes are stored.
 */
export declare function stopTasks(host: TaskHost): Promise<void>;
