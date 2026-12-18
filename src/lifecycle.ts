import { createHash } from "node:crypto";
import { z } from "zod";
import { TicketId } from "./model.ts";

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

export const LIFECYCLE_EVENT_TYPE = "io.comforge.lifecycle.recorded.v1";
export const LIFECYCLE_DATA_VERSION = 1;

/** What happened, from a closed set. A step is never renamed or reused for another meaning. */
export const LIFECYCLE_STEPS = [
  "started",
  "adopted",
  "revision-started",
  "verified",
  "delivery-started",
  "delivery-finished",
  "pull-request-published",
  "completion-recorded",
  "write-recorded",
  "merge-observed",
  "cleanup-step",
  "cleaned",
] as const;
export type LifecycleStep = (typeof LIFECYCLE_STEPS)[number];

export const LIFECYCLE_OUTCOMES = [
  "succeeded",
  "failed",
  "unavailable",
  "incomplete",
  "uncertain",
  "running",
  "observed",
] as const;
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

const SEVERITY: Readonly<Record<LifecycleOutcome, "info" | "warning" | "error">> = {
  succeeded: "info",
  observed: "info",
  running: "info",
  incomplete: "warning",
  uncertain: "warning",
  unavailable: "warning",
  failed: "error",
};

/** The stable id: the same repository, initiative, attempt and key always give the same id. */
export function lifecycleEventId(
  repositoryId: number,
  initiative: string,
  attempt: number,
  key: string,
): string {
  const h = createHash("sha256")
    .update(`comforge-lifecycle-event/v1\n${repositoryId}\n${initiative}\n${attempt}\n${key}`)
    .digest("hex");
  return `lifecycle-${h.slice(0, 40)}`;
}

export function lifecycleCloudEvent(
  fact: LifecycleFact,
  context: { repositoryId: number; repository: string; initiative: string; attempt?: number },
): LifecycleCloudEvent {
  const attempt = context.attempt ?? 1;
  const data: LifecycleCloudEvent["data"] = {
    schemaVersion: LIFECYCLE_DATA_VERSION,
    repositoryId: String(context.repositoryId),
    repository: context.repository,
    initiative: context.initiative,
    attempt,
    step: fact.step,
    key: fact.key,
    outcome: fact.outcome,
    origin: fact.origin,
    severity: SEVERITY[fact.outcome],
    correlationId: context.initiative,
  };
  if (fact.issue !== undefined) data.issue = fact.issue;
  if (fact.pullRequest !== undefined) data.pullRequest = fact.pullRequest;
  if (fact.head !== undefined) data.head = fact.head;
  if (fact.reason !== undefined) data.reason = fact.reason;
  if (fact.detail !== undefined) data.detail = fact.detail;
  return {
    specversion: "1.0",
    id: lifecycleEventId(context.repositoryId, context.initiative, attempt, fact.key),
    source: `urn:comforge:repository:${context.repositoryId}:lifecycle`,
    type: LIFECYCLE_EVENT_TYPE,
    subject: `initiatives/${context.initiative}`,
    time: fact.at,
    datacontenttype: "application/json",
    data,
  };
}

/**
 * The order of the lifecycle's events, and its cursor: time, then the step's place in the
 * lifecycle (so facts recorded in the same instant keep their order: verified before published,
 * the last cleanup step before cleaned), then the stable id. Depends on the event alone, so it
 * never changes when another event is added. Not a total order across producers.
 */
export const lifecycleEventKey = (
  e: Pick<LifecycleCloudEvent, "time" | "id"> & { data: Pick<LifecycleCloudEvent["data"], "step"> },
): string => `${e.time}|${String(LIFECYCLE_STEPS.indexOf(e.data.step)).padStart(2, "0")}|${e.id}`;

// --- The contract, as a consumer checks it ------------------------------------------------------

const Identifier = z
  .string()
  .max(200)
  .regex(/^[\w.:/@#+=,-]*$/, "an identifier")
  .refine((v) => !/^(?:\/|[A-Za-z]:)/.test(v) && !v.includes(".."), "not a path");

export const LifecycleDataSchema = z
  .object({
    schemaVersion: z.literal(LIFECYCLE_DATA_VERSION),
    repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
    repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    initiative: TicketId,
    attempt: z.number().int().min(1).max(1000),
    step: z.enum(LIFECYCLE_STEPS),
    key: z
      .string()
      .max(120)
      .regex(/^[\w.:/@-]+$/),
    outcome: z.enum(LIFECYCLE_OUTCOMES),
    origin: z.enum(["local-action", "observed-external"]),
    severity: z.enum(["info", "warning", "error"]),
    correlationId: TicketId,
    issue: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    pullRequest: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    head: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .optional(),
    reason: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .optional(),
    detail: z
      .record(
        z.string().regex(/^[A-Za-z][\w.-]{0,63}$/),
        z.union([Identifier, z.number().finite(), z.boolean(), z.null()]),
      )
      .refine((d) => Object.keys(d).length <= 32, "at most 32 detail fields")
      .optional(),
  })
  .strict();

const LifecycleEnvelope = z
  .object({
    specversion: z.literal("1.0"),
    id: z.string().regex(/^lifecycle-[0-9a-f]{40}$/),
    source: z.string().max(120),
    type: z.literal(LIFECYCLE_EVENT_TYPE),
    subject: z.string().max(100),
    time: z.string().datetime({ offset: true }),
    datacontenttype: z.literal("application/json"),
    data: LifecycleDataSchema,
  })
  .strict();

/**
 * A lifecycle event as the published contract allows it, or the first field that is not. Pure.
 * The id is recomputed from the data, so a sender cannot reuse one event's id for another.
 */
export function parseLifecycleEvent(
  raw: unknown,
): { ok: true; event: LifecycleCloudEvent } | { ok: false; field: string } {
  const r = LifecycleEnvelope.safeParse(raw);
  if (!r.success) {
    const p = r.error.issues[0]?.path ?? [];
    return {
      ok: false,
      field: p[0] === "data" ? `data.${String(p[1] ?? "")}` : String(p[0] ?? "envelope"),
    };
  }
  const e = r.data;
  const d = e.data;
  if (e.source !== `urn:comforge:repository:${d.repositoryId}:lifecycle`)
    return { ok: false, field: "source" };
  if (e.subject !== `initiatives/${d.initiative}`) return { ok: false, field: "subject" };
  if (d.correlationId !== d.initiative) return { ok: false, field: "data.correlationId" };
  if (d.severity !== SEVERITY[d.outcome]) return { ok: false, field: "data.severity" };
  if (e.id !== lifecycleEventId(Number(d.repositoryId), d.initiative, d.attempt, d.key))
    return { ok: false, field: "id" };
  return { ok: true, event: e as LifecycleCloudEvent };
}

// --- Refused lifecycle actions (issue #175, owner revision 2, R9) ------------------------------

/**
 * A lifecycle action that was refused or failed, from the lifecycle's own refusal audit (kept
 * apart from the initiative's record, which a refusal never changes). Transport audit, not state:
 * it says that an action was attempted and turned down, never that anything happened. Closed
 * codes only. Its own type, sent only to targets and accepted only from sources that opt in
 * (`lifecycleRefusals: true`), so a receiver that knows only recorded facts never sees it.
 */
export const LIFECYCLE_REFUSAL_EVENT_TYPE = "io.comforge.lifecycle.refused.v1";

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
export function lifecycleRefusalId(
  repositoryId: number,
  initiative: string,
  r: Pick<LifecycleRefusal, "command" | "code" | "at">,
): string {
  return `refusal-${createHash("sha256")
    .update(`${repositoryId}\n${initiative}\n${r.command}\n${r.code}\n${r.at}`)
    .digest("hex")
    .slice(0, 40)}`;
}

export function lifecycleRefusalEvent(
  r: LifecycleRefusal,
  context: { repositoryId: number; repository: string; initiative: string },
): LifecycleRefusalCloudEvent {
  return {
    specversion: "1.0",
    id: lifecycleRefusalId(context.repositoryId, context.initiative, r),
    source: `urn:comforge:repository:${context.repositoryId}:lifecycle`,
    type: LIFECYCLE_REFUSAL_EVENT_TYPE,
    subject: `initiatives/${context.initiative}`,
    time: r.at,
    datacontenttype: "application/json",
    data: {
      schemaVersion: 1,
      repositoryId: String(context.repositoryId),
      repository: context.repository,
      initiative: context.initiative,
      correlationId: context.initiative,
      command: r.command,
      code: r.code,
      outcome: r.outcome,
      severity: r.outcome === "refused" ? "warning" : "error",
      count: r.count,
      lastAt: r.lastAt,
    },
  };
}

export const refusalEventKey = (e: Pick<LifecycleRefusalCloudEvent, "time" | "id">): string =>
  `${e.time}|00|${e.id}`;

const RefusalEnvelope = z
  .object({
    specversion: z.literal("1.0"),
    id: z.string().regex(/^refusal-[0-9a-f]{40}$/),
    source: z.string().max(120),
    type: z.literal(LIFECYCLE_REFUSAL_EVENT_TYPE),
    subject: z.string().max(100),
    time: z.string().datetime({ offset: true }),
    datacontenttype: z.literal("application/json"),
    data: z
      .object({
        schemaVersion: z.literal(1),
        repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
        repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
        initiative: TicketId,
        correlationId: TicketId,
        command: z.string().regex(/^[a-z][a-z-]{0,31}$/),
        code: z.string().regex(/^[a-z][a-z-]{0,39}$/),
        outcome: z.enum(["refused", "failed", "incomplete"]),
        severity: z.enum(["warning", "error"]),
        count: z.number().int().min(1).max(1_000_000),
        lastAt: z.string().datetime({ offset: true }),
      })
      .strict(),
  })
  .strict();

/** A refusal event as the contract allows it; the id is recomputed from the data. */
export function parseLifecycleRefusalEvent(
  raw: unknown,
): { ok: true; event: LifecycleRefusalCloudEvent } | { ok: false; field: string } {
  const r = RefusalEnvelope.safeParse(raw);
  if (!r.success) {
    const p = r.error.issues[0]?.path ?? [];
    return {
      ok: false,
      field: p[0] === "data" ? `data.${String(p[1] ?? "")}` : String(p[0] ?? "envelope"),
    };
  }
  const e = r.data;
  const d = e.data;
  if (e.source !== `urn:comforge:repository:${d.repositoryId}:lifecycle`)
    return { ok: false, field: "source" };
  if (e.subject !== `initiatives/${d.initiative}` || d.correlationId !== d.initiative)
    return { ok: false, field: "subject" };
  if (d.severity !== (d.outcome === "refused" ? "warning" : "error"))
    return { ok: false, field: "data.severity" };
  if (e.id !== lifecycleRefusalId(Number(d.repositoryId), d.initiative, { ...d, at: e.time }))
    return { ok: false, field: "id" };
  return { ok: true, event: e as LifecycleRefusalCloudEvent };
}
