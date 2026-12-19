import { z } from "zod";
import { type LifecycleCloudEvent } from "./lifecycle.ts";
import { type JobState } from "./model.ts";
import type { DispatchEvent } from "./store.ts";
export declare const CLOUD_EVENTS_SPEC = "1.0";
/** The `data.schemaVersion` of every Comforge dispatch CloudEvent. */
export declare const EVENT_DATA_VERSION = 1;
/** The CloudEvents `type` of each journal event; a type is never renamed or reused. */
export declare const CLOUD_EVENT_TYPES: {
    readonly discovered: "io.comforge.dispatch.job.discovered.v1";
    readonly authorized: "io.comforge.dispatch.job.authorized.v1";
    readonly transition: "io.comforge.dispatch.job.transitioned.v1";
    readonly attempt: "io.comforge.dispatch.agent.attempt.v1";
    readonly note: "io.comforge.dispatch.job.noted.v1";
    readonly heartbeat: "io.comforge.dispatch.dispatcher.heartbeat.v1";
};
export type CloudEventType = (typeof CLOUD_EVENT_TYPES)[keyof typeof CLOUD_EVENT_TYPES];
export type Severity = "info" | "warning" | "error";
export interface DispatchCloudEvent {
    specversion: typeof CLOUD_EVENTS_SPEC;
    /** Stable and unique: the journal's `<jobId>:<sequence>`; a consumer deduplicates by it. */
    id: string;
    source: string;
    type: CloudEventType;
    subject: string;
    time: string;
    datacontenttype: "application/json";
    data: {
        schemaVersion: typeof EVENT_DATA_VERSION;
        /** GitHub's numeric repository id, as a string (CloudEvents consumers often lack 64-bit ints). */
        repositoryId: string;
        repository: string;
        jobId: string;
        ticket: string;
        kind: "initial" | "revision";
        sequence: number;
        severity: Severity;
        correlationId: string;
        from?: JobState;
        to?: JobState;
        reason?: string;
        attemptId?: string;
        head?: string;
        pullRequest?: number;
        durationMs?: number;
        /** Identifiers only, as in the journal: never output text, prompts or paths. */
        detail?: Record<string, string | number | boolean | null>;
    };
}
/** The CloudEvents form of one journal event. Pure: the same event always gives the same envelope. */
export declare function toCloudEvent(e: DispatchEvent): DispatchCloudEvent;
/**
 * Issue #181 (1): an event's detail as the published contract bounds it (identifier keys, at
 * most 32 fields, identifier strings of at most 200 characters, finite numbers, booleans, null).
 * A value outside it is left out and counted in `detailDropped`, so the event itself is always
 * one a receiver accepts: a launch is never lost because one of its details outgrew the bound.
 */
export declare function contractDetail(detail: Readonly<Record<string, unknown>>): Record<string, string | number | boolean | null> | undefined;
/** A dispatcher heartbeat: not a journal event; its id is unique per instant. */
export declare function heartbeatEvent(at: string, detail?: {
    cycle?: number;
}): DispatchCloudEvent;
/** The journal's total order (time, job, sequence): the key a cursor names. */
export declare const eventKey: (e: DispatchEvent) => string;
/**
 * How far behind its cursor a reader looks again. An event's time is set when its job is updated,
 * just before the write commits, so another job's later event can be visible first; and a clock
 * can step back. Re-reading this window, and skipping ids already handled, delivers such a late
 * event instead of passing over it.
 */
export declare const LOOKBACK_MS: number;
/** The key `LOOKBACK_MS` before a cursor's time: where a reader resumes. */
export declare function lookbackKey(cursor: string): string;
/**
 * Ids handled recently, with their time, kept for twice the lookback after the cursor's time:
 * what lets a reader re-read the window without repeating itself.
 */
export declare function pruneSeen(seen: Record<string, string>, cursor: string | null): Record<string, string>;
export interface EventFilter {
    /** `owner/name`, case-insensitive; empty or absent: every repository the dispatcher serves. */
    repositories?: readonly string[];
    /** CloudEvents types; absent: every type. */
    types?: readonly string[];
}
export declare function matches(e: DispatchEvent, filter: EventFilter): boolean;
/** Anything that pages the journal after a cursor: a dispatcher, or a client of its CLI. */
export interface EventSource {
    events(options: {
        since?: string;
        limit?: number;
    }): Promise<{
        events: DispatchEvent[];
        nextCursor: string | null;
        more: boolean;
    }>;
}
export interface SubscribeOptions {
    /** Start after this cursor; absent: from the oldest event still retained. */
    cursor?: string | null;
    filter?: EventFilter;
    /** Called after each event the handler finished, with the cursor to resume from. */
    checkpoint?: (cursor: string) => Promise<void> | void;
    signal?: AbortSignal;
    /** Between polls once caught up. Default 5 s. */
    pollMs?: number;
    /** Stop when caught up instead of polling. */
    once?: boolean;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}
/**
 * Calls `handler` once per event after the cursor, oldest first, and checkpoints only after the
 * handler returned. A handler that throws stops the subscription with the cursor still before that
 * event, so a restart delivers it again: at least once, never skipped.
 */
export declare function subscribe(source: EventSource, handler: (event: DispatchCloudEvent) => Promise<void> | void, options?: SubscribeOptions): Promise<{
    cursor: string | null;
    delivered: number;
}>;
export declare const WebhookTargetSchema: z.ZodObject<{
    id: z.ZodString;
    url: z.ZodString;
    secretEnv: z.ZodString;
    repositories: z.ZodArray<z.ZodString>;
    types: z.ZodOptional<z.ZodArray<z.ZodString>>;
    heartbeatSeconds: z.ZodOptional<z.ZodNumber>;
    lifecycle: z.ZodOptional<z.ZodBoolean>;
    lifecycleRefusals: z.ZodOptional<z.ZodBoolean>;
    interventionDetail: z.ZodOptional<z.ZodObject<{
        recipientKeyId: z.ZodString;
        recipientPublicKeyPem: z.ZodString;
        signingKeyFile: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type WebhookTarget = z.infer<typeof WebhookTargetSchema>;
/** Standard Webhooks signature: `v1,` + base64 HMAC-SHA256 of `id.timestamp.body`. */
/**
 * The signing key of a secret: a Standard Webhooks secret (`whsec_` + base64) is its decoded
 * bytes, so those libraries verify these deliveries; any other secret is its UTF-8 bytes.
 */
export declare function webhookKey(secret: string): Buffer;
/** The shortest signing key delivery accepts, in bytes. */
export declare const MIN_WEBHOOK_KEY_BYTES = 16;
/** Standard Webhooks signature: `v1,` + base64 HMAC-SHA256 of `id.timestamp.body`. */
export declare function signWebhook(secret: string, id: string, timestamp: number, body: string): string;
export type WebhookVerdict = {
    ok: true;
    id: string;
    timestamp: number;
} | {
    ok: false;
    reason: "missing-headers" | "stale" | "bad-signature";
};
/**
 * For a consumer: checks a delivery's signature over the exact raw body, in constant time, and
 * refuses a timestamp more than `toleranceSeconds` (default 300) from now. Deduplicate by the
 * returned id before acting, and answer 2xx only once the event is durably accepted.
 */
export declare function verifyWebhook(input: {
    body: string;
    headers: Record<string, string | undefined> | Headers;
    secret: string;
    nowMs?: number;
    toleranceSeconds?: number;
}): WebhookVerdict;
/** Where a target's delivery stands; kept in the dispatcher's state directory. */
export interface WebhookState {
    cursor: string | null;
    delivered: number;
    failures: number;
    nextAttemptAt: string | null;
    lastStatus: number | null;
    lastError: string | null;
    lastHeartbeatAt: string | null;
    /** Ids sent within the lookback window, with their time: never sent twice by re-reading. */
    seen: Record<string, string>;
    /** Events the target refused permanently (409, 410, 413, 422) and that were passed over. */
    rejected: number;
    lastRejected: {
        id: string;
        status: number;
        at: string;
    } | null;
    /**
     * 0.4.0 (issue #175 revision, R6), lifecycle streams only: facts older than this are not sent
     * (the oldest delivered id still kept when the bounded set was trimmed). Absent: the retention
     * alone is the floor.
     */
    floorAt?: string;
    /**
     * Revision 2 (R10), produced streams only: facts that appeared at or below the floor after an
     * earlier pass (late arrivals that are not sent), and when the last did. `belowFloor` is the
     * last full pass's count, the baseline; `rebaseline` after the floor rose.
     */
    gap?: {
        belowFloor: number;
        lateBelowFloor: number;
        lastAt: string | null;
        rebaseline?: boolean;
        /** The ids below the floor on the last full pass (bounded), and the scope they were read in. */
        ids?: string[];
        scope?: string;
    };
}
/** A produced outbound stream: lifecycle events, and other opt-in streams. */
export interface ProducedStream {
    /** The suffix of its delivery state (`<target>--<id>`); `lifecycle` for lifecycle events. */
    id: string;
    producer: CloudEventProducer<CloudEventLike>;
    keyOf(e: CloudEventLike): string;
    wants(target: WebhookTarget): boolean;
    retentionMs: number;
    maxSeen: number;
}
/** The fields a produced event shares with every CloudEvent this sender signs and sends. */
export interface CloudEventLike {
    id: string;
    time: string;
    type: string;
    data: unknown;
}
/** How many delivered lifecycle ids a target keeps; past it the oldest go and the floor rises. */
export declare const MAX_LIFECYCLE_SEEN = 20000;
export interface WebhookStateStore {
    read(id: string): WebhookState;
    write(id: string, state: WebhookState): void;
}
/**
 * Replaces `dir/name` atomically: a fresh temporary file (exclusive, never through a link), then a
 * rename. The directory is created private.
 */
export declare function writeAtomic(dir: string, name: string, text: string): void;
/** Flushes a directory's entries (a rename, a new file); a platform that refuses it is skipped. */
export declare function syncDirectory(dir: string): void;
/** One JSON file per target (mode 600), replaced atomically. */
export declare function fileWebhookState(directory: string): WebhookStateStore;
export interface DeliveryReport {
    target: string;
    delivered: number;
    skipped: number;
    /** Events the target refused permanently this pass; passed over, recorded in the state. */
    rejected: number;
    status: "ok" | "caught-up" | "failed" | "waiting" | "secret-missing" | "deferred" | "error";
    /** For `error`: the kind of failure (a name, never a message or a path). */
    error?: string;
    nextAttemptAt: string | null;
    lastStatus: number | null;
    heartbeat: boolean;
    /** Revision 2 (R10): late facts this pass found at or below a stream's floor (not sent). */
    gap?: number;
}
/** Bounded retry for a failing target: 30 s doubling, at most an hour. */
export declare const webhookBackoffMs: (failures: number) => number;
/**
 * One delivery pass over every target: events after each target's cursor, oldest first, in
 * scope. A target stops at its first failure and waits out its backoff; its cursor stays before
 * the event that failed, so the next pass (or a restarted dispatcher) sends it again.
 */
export declare function deliverWebhooks(input: {
    targets: readonly WebhookTarget[];
    source: EventSource;
    state: WebhookStateStore;
    env: Readonly<Record<string, string | undefined>>;
    fetch: typeof fetch;
    now: () => number;
    /** At most this many events per target per pass. Default 200. */
    maxPerPass?: number;
    /**
     * 0.4.0: the lifecycle's events, delivered to targets with `lifecycle: true` after the
     * journal's, from a cursor of their own (state id `<target>--lifecycle`).
     */
    lifecycle?: CloudEventProducer<LifecycleCloudEvent>;
    /** How long delivered lifecycle ids are remembered; an older fact is not sent again. Default 30 days. */
    lifecycleRetentionMs?: number;
    /** 0.4.0 revision (R6): the bound on delivered lifecycle ids per target (default 20,000). */
    lifecycleMaxSeen?: number;
    /** Revision 2: further produced streams (each opted into per target). */
    streams?: readonly ProducedStream[];
    timeoutMs?: number;
    /** A whole pass over every target stops after this long; the rest waits for the next. Default 30 s. */
    passMs?: number;
}): Promise<DeliveryReport[]>;
/**
 * Anything that produces Comforge CloudEvents for consumers: a page of envelopes after an opaque
 * cursor, oldest first, at least once (a consumer deduplicates by `id`). The dispatcher's journal
 * is the one producer today (`journalProducer`); a lifecycle, validation, security or artifact
 * producer would implement the same interface, with its own `io.comforge.<area>.*.v1` types.
 */
export interface CloudEventProducer<E extends {
    id: string;
    time: string;
} = DispatchCloudEvent> {
    /** The CloudEvents types this producer emits; a consumer may refuse any other. */
    readonly types: readonly string[];
    page(cursor: string | null, limit: number): Promise<{
        events: E[];
        nextCursor: string | null;
        more: boolean;
    }>;
}
/** The dispatcher's journal as a producer: its own cursor (`eventKey`), its CloudEvents form. */
export declare function journalProducer(source: EventSource): CloudEventProducer;
export type ParsedEvent = {
    kind: "job";
    event: DispatchCloudEvent;
} | {
    kind: "heartbeat";
    event: DispatchCloudEvent;
};
/**
 * A delivery body as the published contract allows it, or a refusal naming the first field
 * that is not. Pure: the same text always gives the same answer.
 */
export declare function parseDispatchEvent(text: string): {
    ok: true;
    value: ParsedEvent;
} | {
    ok: false;
    field: string;
};
