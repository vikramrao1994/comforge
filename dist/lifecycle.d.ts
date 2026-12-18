import { z } from "zod";
/**
 * Lifecycle events (issue #175, H): the governed lifecycle's own durable record (start,
 * verification, delivery, recovery, merge and cleanup), projected as CloudEvents through the
 * same producer, webhook and receiver contracts as the dispatcher's journal, and kept apart from
 * it: a dispatcher job is not an initiative, and neither stream is folded into the other.
 *
 * A projection, never a second record. Each event is derived from an entry the lifecycle already
 * committed (an append-only list entry, or a field set once), so an event is never announced
 * before its effect was recorded, nothing is lost while no transport is configured or a receiver
 * is offline (the record is still there to project), and an event's identity is stable: the
 * same entry always gives the same id, whatever is read alongside it.
 *
 * Completeness, stated rather than implied: an action taken outside the lifecycle (a merge on
 * GitHub, a branch someone deleted) appears only once the lifecycle recorded what it observed,
 * so `origin` says which events are the lifecycle's own actions and which are external facts it
 * observed. There is no global total order across producers and no exactly-once effect: order
 * within one initiative is by time and then by its stable key, and a consumer deduplicates by id.
 *
 * No secret, prompt, model text, log, host path or signing material is representable: the data
 * holds identifiers, closed codes and bounded identifier-like detail only.
 */
export declare const LIFECYCLE_EVENT_TYPE = "io.comforge.lifecycle.recorded.v1";
export declare const LIFECYCLE_DATA_VERSION = 1;
/** What happened, from a closed set. A step is never renamed or reused for another meaning. */
export declare const LIFECYCLE_STEPS: readonly ["started", "adopted", "revision-started", "verified", "delivery-started", "delivery-finished", "pull-request-published", "completion-recorded", "write-recorded", "merge-observed", "cleanup-step", "cleaned"];
export type LifecycleStep = (typeof LIFECYCLE_STEPS)[number];
export declare const LIFECYCLE_OUTCOMES: readonly ["succeeded", "failed", "unavailable", "incomplete", "uncertain", "running", "observed"];
export type LifecycleOutcome = (typeof LIFECYCLE_OUTCOMES)[number];
/**
 * One committed fact of an initiative, as the embedder that owns the lifecycle's record reads it.
 * `key` is stable for the entry it comes from (`validations/3`, `cleanup/remove-checkout`).
 */
export interface LifecycleFact {
    step: LifecycleStep;
    key: string;
    /** When the lifecycle recorded it (its own clock); a fact without a recorded time is not emitted. */
    at: string;
    outcome: LifecycleOutcome;
    /** `local-action`: the lifecycle did it; `observed-external`: it recorded what it saw elsewhere. */
    origin: "local-action" | "observed-external";
    issue?: number;
    pullRequest?: number;
    head?: string;
    reason?: string;
    detail?: Record<string, string | number | boolean | null>;
}
export interface LifecycleCloudEvent {
    specversion: "1.0";
    id: string;
    source: string;
    type: typeof LIFECYCLE_EVENT_TYPE;
    subject: string;
    time: string;
    datacontenttype: "application/json";
    data: {
        schemaVersion: typeof LIFECYCLE_DATA_VERSION;
        repositoryId: string;
        repository: string;
        initiative: string;
        /** The attempt of the initiative (a reopened initiative is attempt 2, ...). */
        attempt: number;
        step: LifecycleStep;
        key: string;
        outcome: LifecycleOutcome;
        origin: LifecycleFact["origin"];
        severity: "info" | "warning" | "error";
        /** The initiative: what a consumer groups by (a dispatcher's job id is not known here). */
        correlationId: string;
        issue?: number;
        pullRequest?: number;
        head?: string;
        reason?: string;
        detail?: Record<string, string | number | boolean | null>;
    };
}
/** The stable id: the same repository, initiative, attempt and key always give the same id. */
export declare function lifecycleEventId(repositoryId: number, initiative: string, attempt: number, key: string): string;
export declare function lifecycleCloudEvent(fact: LifecycleFact, context: {
    repositoryId: number;
    repository: string;
    initiative: string;
    attempt?: number;
}): LifecycleCloudEvent;
/**
 * The order of the lifecycle's events, and its cursor: time, then the step's place in the
 * lifecycle (so facts recorded in the same instant keep their order: verified before published,
 * the last cleanup step before cleaned), then the stable id. Depends on the event alone, so it
 * never changes when another event is added. Not a total order across producers.
 */
export declare const lifecycleEventKey: (e: Pick<LifecycleCloudEvent, "time" | "id"> & {
    data: Pick<LifecycleCloudEvent["data"], "step">;
}) => string;
export declare const LifecycleDataSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    repositoryId: z.ZodString;
    repository: z.ZodString;
    initiative: z.ZodString;
    attempt: z.ZodNumber;
    step: z.ZodEnum<{
        adopted: "adopted";
        cleaned: "cleaned";
        "cleanup-step": "cleanup-step";
        "completion-recorded": "completion-recorded";
        "delivery-finished": "delivery-finished";
        "delivery-started": "delivery-started";
        "merge-observed": "merge-observed";
        "pull-request-published": "pull-request-published";
        "revision-started": "revision-started";
        started: "started";
        verified: "verified";
        "write-recorded": "write-recorded";
    }>;
    key: z.ZodString;
    outcome: z.ZodEnum<{
        failed: "failed";
        incomplete: "incomplete";
        observed: "observed";
        running: "running";
        succeeded: "succeeded";
        unavailable: "unavailable";
        uncertain: "uncertain";
    }>;
    origin: z.ZodEnum<{
        "local-action": "local-action";
        "observed-external": "observed-external";
    }>;
    severity: z.ZodEnum<{
        error: "error";
        info: "info";
        warning: "warning";
    }>;
    correlationId: z.ZodString;
    issue: z.ZodOptional<z.ZodNumber>;
    pullRequest: z.ZodOptional<z.ZodNumber>;
    head: z.ZodOptional<z.ZodString>;
    reason: z.ZodOptional<z.ZodString>;
    detail: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<readonly [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodNull]>>>;
}, z.core.$strict>;
/**
 * A lifecycle event as the published contract allows it, or the first field that is not. Pure.
 * The id is recomputed from the data, so a sender cannot reuse one event's id for another.
 */
export declare function parseLifecycleEvent(raw: unknown): {
    ok: true;
    event: LifecycleCloudEvent;
} | {
    ok: false;
    field: string;
};
/**
 * A lifecycle action that was refused or failed, from the lifecycle's own refusal audit (kept
 * apart from the initiative's record, which a refusal never changes). Transport audit, not state:
 * it says that an action was attempted and turned down, never that anything happened. Closed
 * codes only. Its own type, sent only to targets and accepted only from sources that opt in
 * (`lifecycleRefusals: true`), so a receiver that knows only recorded facts never sees it.
 */
export declare const LIFECYCLE_REFUSAL_EVENT_TYPE = "io.comforge.lifecycle.refused.v1";
export interface LifecycleRefusal {
    command: string;
    code: string;
    outcome: "refused" | "failed" | "incomplete";
    at: string;
    lastAt: string;
    count: number;
}
export interface LifecycleRefusalCloudEvent {
    specversion: "1.0";
    id: string;
    source: string;
    type: typeof LIFECYCLE_REFUSAL_EVENT_TYPE;
    subject: string;
    time: string;
    datacontenttype: "application/json";
    data: {
        schemaVersion: 1;
        repositoryId: string;
        repository: string;
        initiative: string;
        correlationId: string;
        command: string;
        code: string;
        outcome: LifecycleRefusal["outcome"];
        severity: "warning" | "error";
        count: number;
        lastAt: string;
    };
}
/** Stable per kind and first time: a repeat counted later keeps the id (sent once). */
export declare function lifecycleRefusalId(repositoryId: number, initiative: string, r: Pick<LifecycleRefusal, "command" | "code" | "at">): string;
export declare function lifecycleRefusalEvent(r: LifecycleRefusal, context: {
    repositoryId: number;
    repository: string;
    initiative: string;
}): LifecycleRefusalCloudEvent;
export declare const refusalEventKey: (e: Pick<LifecycleRefusalCloudEvent, "time" | "id">) => string;
/** A refusal event as the contract allows it; the id is recomputed from the data. */
export declare function parseLifecycleRefusalEvent(raw: unknown): {
    ok: true;
    event: LifecycleRefusalCloudEvent;
} | {
    ok: false;
    field: string;
};
