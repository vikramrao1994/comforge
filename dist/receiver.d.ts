import { z } from "zod";
import { type DispatchCloudEvent } from "./events.ts";
import type { JobState } from "./model.ts";
export declare const RECEIVER_CONFIG_SCHEMA = "comforge-dispatch-receiver/v1";
export declare const ReceiverSourceSchema: z.ZodObject<{
    id: z.ZodString;
    secretEnv: z.ZodString;
    repositories: z.ZodArray<z.ZodString>;
    lifecycle: z.ZodOptional<z.ZodBoolean>;
    lifecycleRefusals: z.ZodOptional<z.ZodBoolean>;
    interventionDetail: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type ReceiverSource = z.infer<typeof ReceiverSourceSchema>;
export declare const ReceiverConfigSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-receiver/v1">;
    sources: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        secretEnv: z.ZodString;
        repositories: z.ZodArray<z.ZodString>;
        lifecycle: z.ZodOptional<z.ZodBoolean>;
        lifecycleRefusals: z.ZodOptional<z.ZodBoolean>;
        interventionDetail: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    retention: z.ZodDefault<z.ZodObject<{
        maxEventsPerRepository: z.ZodDefault<z.ZodNumber>;
        maxAgeDays: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    staleAfterSeconds: z.ZodDefault<z.ZodNumber>;
    toleranceSeconds: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type ReceiverConfig = z.infer<typeof ReceiverConfigSchema>;
/** The largest delivery body accepted, in bytes. */
export declare const MAX_DELIVERY_BYTES = 16384;
export { type ParsedEvent, parseDispatchEvent } from "./events.ts";
export declare const STORE_SCHEMA = "comforge-dispatch-store/v1";
/** One stored event: the receiver's own order (`seq`, per repository), when and from whom. */
export interface StoredEvent {
    seq: number;
    receivedAt: string;
    source: string;
    event: DispatchCloudEvent;
}
/** A repository's file: keyed by its name, so no sender can claim another tenant's file by id. */
export declare const repositoryKey: (name: string) => string;
export interface AppendResult {
    outcome: "stored" | "duplicate" | "identity-mismatch";
    seq?: number;
}
/** The writer's side of a store: one per directory, in one process. */
export interface EventStoreWriter {
    append(source: string, event: DispatchCloudEvent, receivedAt: string): AppendResult;
    heartbeat(source: string, at: string, receivedAt: string): void;
    close(): void;
}
export interface RetentionPolicy {
    maxEventsPerRepository: number;
    maxAgeDays: number;
}
/**
 * Opens a store directory for writing (mode 700, files 600). Each event is appended and synced
 * to disk before `append` returns; a failed write is cut back out. Ids are deduplicated within
 * retention, and for `replayWindowMs` (default 20 minutes, longer than a delivery's timestamp
 * tolerance) after retention dropped them, so a captured delivery cannot be stored twice.
 * Retention is applied when the store opens, when an event or heartbeat arrives, and in
 * batches: a repository holds at most a tenth more than `maxEventsPerRepository` between trims.
 */
export declare function openEventStore(directory: string, retention: RetentionPolicy, options?: {
    replayWindowMs?: number;
    now?: () => number;
}): EventStoreWriter;
export interface ReceiverStats {
    requests: number;
    stored: number;
    duplicates: number;
    heartbeats: number;
    /** Refusals by reason: never the body, a header value or a secret. */
    rejected: Record<string, number>;
}
export interface DispatchReceiver {
    /** Answers one delivery. Never throws: an internal failure is a 500, so the sender retries. */
    handle(request: Request): Promise<Response>;
    /** Declared senders that can verify nothing: their secret is missing or under 16 bytes. */
    readonly unusableSources: readonly string[];
    stats(): ReceiverStats;
    close(): void;
}
/**
 * A webhook receiver over a store. `env` supplies each source's secret; a source whose secret
 * is missing or shorter than 16 bytes accepts nothing.
 */
export declare function createDispatchReceiver(input: {
    config: ReceiverConfig;
    store: EventStoreWriter;
    env: Readonly<Record<string, string | undefined>>;
    now?: () => number;
}): DispatchReceiver;
/**
 * The receiver as a `node:http` request listener. The body is read up to the bound, then
 * handed over as a web `Request`; nothing else of the incoming request is trusted.
 */
export declare function nodeListener(receiver: DispatchReceiver): (req: {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    on(event: string, fn: (chunk?: unknown) => void): void;
    destroy(): void;
}, res: {
    writeHead(status: number, headers: Record<string, string>): void;
    end(body: string): void;
}) => void;
export interface JobSummary {
    jobId: string;
    ticket: string;
    kind: "initial" | "revision";
    /** The latest state a transition reported; null when only non-transition events are retained. */
    state: JobState | null;
    reason: string | null;
    severity: "info" | "warning" | "error";
    head: string | null;
    pullRequest: number | null;
    /**
     * `agent.attempt` events received: a launch writes one when it is recorded and one when its
     * process exits, so this is not a launch count (kept for compatibility). Read `launches`.
     */
    attempts: number;
    /**
     * 0.4.0 (issue #175): distinct agent launches, counted by attempt id, so duplicates, a lost exit
     * event and retention never inflate or double it. A lower bound when `partial`.
     */
    launches: number;
    /**
     * Three separate facts, never one: the lifecycle's verification of the agent's head; the
     * pull request published at the verified head; the CI the dispatcher last read on it. A
     * published pull request says nothing about CI, and null means not reported.
     */
    verification: "passed" | "failed" | null;
    published: boolean;
    ci: "passing" | "failing" | null;
    /** The newest journal sequence received, and the dispatcher's time of it. */
    sequence: number;
    updatedAt: string;
    /** Events for this job before the oldest retained one were dropped by retention. */
    partial: boolean;
    /**
     * 0.4.0 (issue #175 revision, R5): what each grant the dispatcher read did, newest last (at
     * most 10): `applied` from its `authorized` event, `refused` or `deferred` from its receipt
     * note. A grant a host published that is in none of these has not been observed (yet).
     */
    grants: {
        authorizationId: string;
        outcome: "applied" | "refused" | "deferred";
        reason: string | null;
    }[];
    /**
     * 0.4.0 (issue #175 revision, R3): the agent's latest request, by id and state only (its text
     * stays with the dispatcher: events carry no free text). Null when none was reported.
     */
    intervention: {
        requestId: string;
        kind: string | null;
        state: string;
        /**
         * Issue #181 (8): the checkout's head when the agent made the request, which the sealed
         * detail binds: pass it to `openInterventionDetail` as `expect.head` (not `head` above,
         * which moves only when the job is verified). Null from a dispatcher before it reported it.
         */
        head: string | null;
    } | null;
}
export declare const FEED_SCHEMA = "comforge-dispatch-feed/v1";
export interface FeedStatus {
    schema: typeof FEED_SCHEMA;
    repository: string;
    /** Null until the first event for it arrived (a declared repository with only heartbeats). */
    repositoryId: string | null;
    events: {
        retained: number;
        oldestSeq: number | null;
        newestSeq: number | null;
    };
    lastEventReceivedAt: string | null;
    /** The freshest sign of life (event or heartbeat) from a source allowed this repository. */
    heartbeat: {
        at: string | null;
        ageSeconds: number | null;
        staleAfterSeconds: number;
        state: "fresh" | "stale" | "never";
    };
    jobs: {
        total: number;
        byState: Record<string, number>;
    };
}
export interface EventsPage {
    events: {
        seq: number;
        receivedAt: string;
        event: DispatchCloudEvent;
    }[];
    /** Pass back as `after` for the next page; null when nothing was retained yet. */
    nextCursor: number | null;
    more: boolean;
    /**
     * Set when events after `after` were dropped by retention before this read: everything from
     * `from` to `to` (receiver seqs) is gone. The page starts after the gap.
     */
    gap: {
        from: number;
        to: number;
    } | null;
    /**
     * Set when `after` is past every sequence this store assigned (the store was replaced): start
     * again without a cursor, or from `newestSeq`.
     */
    ahead: {
        newestSeq: number;
    } | null;
}
/** Read-only access to one repository's view: what an MCP server or a dashboard is given. */
export interface RepositoryFeed {
    status(): FeedStatus;
    /** `state` is a job state; any other value matches nothing (it is the MCP tool's input). */
    jobs(options?: {
        state?: string;
        offset?: number;
        limit?: number;
    }): {
        jobs: JobSummary[];
        total: number;
        nextOffset: number | null;
    };
    job(jobId: string, options?: {
        limit?: number;
    }): {
        job: JobSummary;
        events: EventsPage["events"];
    } | null;
    events(options?: {
        after?: number;
        limit?: number;
        types?: readonly string[];
    }): EventsPage;
    /**
     * 0.4.0 (issue #175): the newest events first, for a person reading what just happened. It
     * never changes `events`' oldest-first cursor: `resumeAfter` is the `after` a replay continues
     * from (the newest sequence retained), null when nothing was retained.
     */
    tail?(options?: {
        limit?: number;
        types?: readonly string[];
    }): {
        events: EventsPage["events"];
        resumeAfter: number | null;
    };
    /**
     * Revision 2 (R7): the newest sealed detail of a job's request, as received (never opened: the
     * host opens it with its own key, `openInterventionDetail`). `missing` when none arrived,
     * `expired` once its request expired. The caller authorizes its principal for this repository
     * and job first; the feed itself is already scoped to one repository.
     */
    interventionDetail?(jobId: string): {
        state: "available" | "expired" | "answered" | "missing";
        requestId: string | null;
        event: unknown | null;
    };
    /** Changes whenever the repository's stored events or the sender's heartbeat change. */
    version(): string;
}
export interface StoreReader {
    /** The feed of `owner/name`, or null when nothing was ever received for it. */
    feed(repository: string): RepositoryFeed | null;
}
/**
 * The read side of an event store, for any storage: what a feed reads. The file store's reader
 * (`openStoreReader`) is one; a consumer that keeps the receiver's events elsewhere (a database it
 * already operates, behind its own `EventStoreWriter`) implements this and passes it to
 * `createFeedReader`, so the projection, paging, gap and freshness rules stay this package's.
 * Every name is a lower-case `owner/name`. Implementations only read.
 */
export interface FeedStorePort {
    /** The repository's pinned identity and next receiver sequence; null when nothing was stored. */
    repository(name: string): {
        name: string;
        repositoryId: string | null;
        nextSeq: number;
    } | null;
    /** The repository's retained events, in receiver sequence order (oldest first). */
    events(name: string): readonly StoredEvent[];
    /** The newest receipt time (ISO 8601) of any of these sources' heartbeats; null when none. */
    lastHeartbeat(sources: readonly string[]): string | null;
    /** A value that changes whenever the repository's retained events change. */
    stamp(name: string): string;
}
/**
 * Opens a store directory for reading. Files are re-read only when they changed; a reader never
 * writes, so it runs beside the receiver in any process with read access.
 */
export declare function openStoreReader(directory: string, options: {
    sources: readonly ReceiverSource[];
    staleAfterSeconds: number;
    now?: () => number;
}): StoreReader;
/**
 * A reader over any store's read side: each repository's status, job summaries, one job and its
 * events, and its event pages with retention gaps and replaced-store cursors. The same answers
 * `openStoreReader` gives over the file store, for the same events.
 */
export declare function createFeedReader(port: FeedStorePort, options: {
    sources: readonly ReceiverSource[];
    staleAfterSeconds: number;
    now?: () => number;
}): StoreReader;
/** Reads a receiver configuration file: the JSON, checked, with defaults filled. */
export declare function readReceiverConfig(file: string): ReceiverConfig;
