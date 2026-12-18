/**
 * Events out of the dispatcher, for consumers the owner chooses: a versioned CloudEvents 1.0
 * envelope over the job journal, cursor-based subscription, and signed webhook delivery.
 *
 * - The journal is the jobs' own events, already durable in the ledger. Nothing here writes a
 *   job: a consumer reads committed facts only, and nothing it sends back can authorize or start
 *   anything.
 * - A cursor names the last event a consumer finished. Delivery is at least once: a consumer
 *   deduplicates by the event `id`, which is stable (`<jobId>:<sequence>`).
 * - Webhooks: an HTTPS POST of one CloudEvent, signed in the Standard Webhooks form
 *   (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256>` over
 *   `id.timestamp.body`). The secret comes from an environment variable the operator names; a
 *   target's cursor advances only on a 2xx answer, and a failing target backs off, bounded.
 * - Scope: a target receives only the repositories it lists (by `owner/name`), never another's.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type LifecycleCloudEvent, lifecycleEventKey } from "./lifecycle.ts";
import { JOB_ID, JOB_STATES, type JobState, TicketId } from "./model.ts";
import { sealKeyId } from "./seal.ts";
import type { DispatchEvent } from "./store.ts";

export const CLOUD_EVENTS_SPEC = "1.0";
/** The `data.schemaVersion` of every Comforge dispatch CloudEvent. */
export const EVENT_DATA_VERSION = 1;

/** The CloudEvents `type` of each journal event; a type is never renamed or reused. */
export const CLOUD_EVENT_TYPES = {
  discovered: "io.comforge.dispatch.job.discovered.v1",
  authorized: "io.comforge.dispatch.job.authorized.v1",
  transition: "io.comforge.dispatch.job.transitioned.v1",
  attempt: "io.comforge.dispatch.agent.attempt.v1",
  note: "io.comforge.dispatch.job.noted.v1",
  heartbeat: "io.comforge.dispatch.dispatcher.heartbeat.v1",
} as const;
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

const ATTENTION: readonly JobState[] = ["blocked", "uncertain"];

function severityOf(e: DispatchEvent): Severity {
  if (e.type === "transition" && e.to === "failed") return "error";
  if (e.type === "transition" && e.to && ATTENTION.includes(e.to)) return "warning";
  return "info";
}

/** The CloudEvents form of one journal event. Pure: the same event always gives the same envelope. */
export function toCloudEvent(e: DispatchEvent): DispatchCloudEvent {
  const data: DispatchCloudEvent["data"] = {
    schemaVersion: EVENT_DATA_VERSION,
    repositoryId: String(e.repositoryId),
    repository: e.repository,
    jobId: e.jobId,
    ticket: e.ticket,
    kind: e.kind,
    sequence: e.sequence,
    severity: severityOf(e),
    correlationId: e.jobId,
  };
  if (e.from) data.from = e.from;
  if (e.to) data.to = e.to;
  if (e.reasonCode) data.reason = e.reasonCode;
  if (e.attemptId) data.attemptId = e.attemptId;
  if (e.head) data.head = e.head;
  if (e.pullRequest !== undefined) data.pullRequest = e.pullRequest;
  if (e.durationMs !== undefined) data.durationMs = e.durationMs;
  if (e.detail) {
    const detail = contractDetail(e.detail);
    if (detail) data.detail = detail;
  }
  return {
    specversion: CLOUD_EVENTS_SPEC,
    id: e.eventId,
    source: `urn:comforge:repository:${e.repositoryId}:dispatcher`,
    type: CLOUD_EVENT_TYPES[e.type],
    subject: `jobs/${e.jobId}`,
    time: e.at,
    datacontenttype: "application/json",
    data,
  };
}

const DETAIL_KEY = /^[A-Za-z][\w.-]{0,63}$/;
const DETAIL_STRING = /^[\w.:/@#+=,-]*$/;
const MAX_DETAIL_FIELDS = 32;

/**
 * Issue #181 (1): an event's detail as the published contract bounds it (identifier keys, at
 * most 32 fields, identifier strings of at most 200 characters, finite numbers, booleans, null).
 * A value outside it is left out and counted in `detailDropped`, so the event itself is always
 * one a receiver accepts: a launch is never lost because one of its details outgrew the bound.
 */
export function contractDetail(
  detail: Readonly<Record<string, unknown>>,
): Record<string, string | number | boolean | null> | undefined {
  const out: Record<string, string | number | boolean | null> = {};
  let dropped = 0;
  for (const [k, v] of Object.entries(detail)) {
    const ok =
      DETAIL_KEY.test(k) &&
      k !== "detailDropped" &&
      (v === null ||
        typeof v === "boolean" ||
        (typeof v === "number" && Number.isFinite(v)) ||
        (typeof v === "string" && v.length <= 200 && DETAIL_STRING.test(v)));
    if (!ok || Object.keys(out).length >= MAX_DETAIL_FIELDS - 1) {
      dropped++;
      continue;
    }
    out[k] = v as string | number | boolean | null;
  }
  if (dropped > 0) out.detailDropped = dropped;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A dispatcher heartbeat: not a journal event; its id is unique per instant. */
export function heartbeatEvent(at: string, detail: { cycle?: number } = {}): DispatchCloudEvent {
  return {
    specversion: CLOUD_EVENTS_SPEC,
    id: `heartbeat:${at}`,
    source: "urn:comforge:dispatcher",
    type: CLOUD_EVENT_TYPES.heartbeat,
    subject: "dispatcher",
    time: at,
    datacontenttype: "application/json",
    data: {
      schemaVersion: EVENT_DATA_VERSION,
      repositoryId: "",
      repository: "",
      jobId: "",
      ticket: "",
      kind: "initial",
      sequence: 0,
      severity: "info",
      correlationId: "dispatcher",
      ...(detail.cycle !== undefined ? { detail: { cycle: detail.cycle } } : {}),
    },
  };
}

/** The journal's total order (time, job, sequence): the key a cursor names. */
export const eventKey = (e: DispatchEvent): string =>
  `${e.at}|${e.jobId}|${String(e.sequence).padStart(10, "0")}`;

/**
 * How far behind its cursor a reader looks again. An event's time is set when its job is updated,
 * just before the write commits, so another job's later event can be visible first; and a clock
 * can step back. Re-reading this window, and skipping ids already handled, delivers such a late
 * event instead of passing over it.
 */
export const LOOKBACK_MS = 15 * 60_000;

/** The key `LOOKBACK_MS` before a cursor's time: where a reader resumes. */
export function lookbackKey(cursor: string): string {
  const at = Date.parse(cursor.split("|")[0] ?? "");
  return Number.isNaN(at) ? cursor : new Date(at - LOOKBACK_MS).toISOString();
}

/**
 * Ids handled recently, with their time, kept for twice the lookback after the cursor's time:
 * what lets a reader re-read the window without repeating itself.
 */
export function pruneSeen(
  seen: Record<string, string>,
  cursor: string | null,
): Record<string, string> {
  if (!cursor) return seen;
  const at = Date.parse(cursor.split("|")[0] ?? "");
  if (Number.isNaN(at)) return seen;
  const keep: Record<string, string> = {};
  for (const [id, t] of Object.entries(seen))
    if (Date.parse(t) >= at - 2 * LOOKBACK_MS) keep[id] = t;
  return keep;
}

/**
 * The journal after a cursor, oldest first, with the lookback: calls `visit` for each event not
 * in `seen`, page by page, until `visit` returns false or the journal is exhausted.
 */
async function scan(
  source: EventSource,
  cursor: string | null,
  seen: Readonly<Record<string, string>>,
  visit: (e: DispatchEvent) => Promise<boolean>,
): Promise<void> {
  let since: string | null = cursor ? lookbackKey(cursor) : null;
  for (;;) {
    const page = await source.events(since ? { since, limit: 100 } : { limit: 100 });
    for (const e of page.events) {
      if (seen[e.eventId]) continue;
      if (!(await visit(e))) return;
    }
    const last = page.events.at(-1);
    if (!page.more || !last) return;
    since = eventKey(last);
  }
}

// --- Filters ------------------------------------------------------------------------------------

export interface EventFilter {
  /** `owner/name`, case-insensitive; empty or absent: every repository the dispatcher serves. */
  repositories?: readonly string[];
  /** CloudEvents types; absent: every type. */
  types?: readonly string[];
}

export function matches(e: DispatchEvent, filter: EventFilter): boolean {
  if (filter.repositories?.length) {
    const name = e.repository.toLowerCase();
    if (!filter.repositories.some((r) => r.toLowerCase() === name)) return false;
  }
  if (filter.types?.length && !filter.types.includes(CLOUD_EVENT_TYPES[e.type])) return false;
  return true;
}

// --- Subscription (SDK) -------------------------------------------------------------------------

/** Anything that pages the journal after a cursor: a dispatcher, or a client of its CLI. */
export interface EventSource {
  events(options: { since?: string; limit?: number }): Promise<{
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

const abortableSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

/**
 * Calls `handler` once per event after the cursor, oldest first, and checkpoints only after the
 * handler returned. A handler that throws stops the subscription with the cursor still before that
 * event, so a restart delivers it again: at least once, never skipped.
 */
export async function subscribe(
  source: EventSource,
  handler: (event: DispatchCloudEvent) => Promise<void> | void,
  options: SubscribeOptions = {},
): Promise<{ cursor: string | null; delivered: number }> {
  let cursor = options.cursor ?? null;
  let delivered = 0;
  // Within one subscription nothing repeats; after a restart from a checkpoint, events in the
  // lookback window may arrive again (at least once: deduplicate by id).
  let seen: Record<string, string> = {};
  const sleep = options.sleep ?? abortableSleep;
  for (;;) {
    if (options.signal?.aborted) break;
    await scan(source, cursor, seen, async (e) => {
      if (options.signal?.aborted) return false;
      if (matches(e, options.filter ?? {})) {
        await handler(toCloudEvent(e));
        delivered++;
      }
      seen[e.eventId] = e.at;
      const key = eventKey(e);
      if (!cursor || key > cursor) cursor = key;
      await options.checkpoint?.(cursor);
      return true;
    });
    seen = pruneSeen(seen, cursor);
    if (options.signal?.aborted || options.once) break;
    await sleep(options.pollMs ?? 5000, options.signal);
  }
  return { cursor, delivered };
}

// --- Webhooks -----------------------------------------------------------------------------------

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export const WebhookTargetSchema = z
  .object({
    /** A short name: the delivery state's file name. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    /** HTTPS; plain HTTP only to this machine (a local relay or a test receiver). */
    url: z
      .string()
      .url()
      .refine((u) => {
        const parsed = new URL(u);
        if (parsed.username || parsed.password) return false;
        return (
          parsed.protocol === "https:" ||
          (parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname))
        );
      }, "an https URL without credentials (http only to localhost)"),
    /** The environment variable holding the signing secret; the secret is never in the file. */
    secretEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    /** `owner/name` of each repository this target may receive; at least one. */
    repositories: z
      .array(z.string().regex(/^[\w.-]+\/[\w.-]+$/))
      .min(1)
      .max(64),
    types: z
      .array(z.string().regex(/^io\.comforge\.dispatch\.[a-z.]+\.v\d+$/))
      .max(16)
      .optional(),
    /** Seconds; also send a heartbeat event at most this often. Absent: no heartbeats. */
    heartbeatSeconds: z.number().int().min(60).max(86_400).optional(),
    /**
     * 0.4.0 (issue #175): also deliver lifecycle events (`io.comforge.lifecycle.recorded.v1`) of
     * this target's repositories, from their own cursor. Off by default: a receiver that does
     * not know the type is never sent it.
     */
    lifecycle: z.boolean().optional(),
    /**
     * Revision 2 (R9): also send refused lifecycle actions (`io.comforge.lifecycle.refused.v1`)
     * of these repositories. Off unless set.
     */
    lifecycleRefusals: z.boolean().optional(),
    /**
     * Revision 2 (R7): this target is a host that answers agents' requests. Each pending
     * request's detail (its text, options and capability) is sealed to this pinned X25519 key and
     * sent to it alone; nothing else ever carries that text. Absent: ids and states only.
     */
    interventionDetail: z
      .object({
        recipientKeyId: z.string().regex(/^[0-9a-f]{16}$/),
        recipientPublicKeyPem: z.string().min(40).max(1024),
        /**
         * Issue #181 (9): the dispatcher's Ed25519 private key (PEM), an absolute path outside
         * every checkout, readable by its user only. Each detail is then signed, and a host that
         * pins the matching public key refuses any detail it did not sign. Absent: unsigned (a
         * host before 0.6.0 refuses the signature field, so upgrade the host first).
         */
        signingKeyFile: z
          .string()
          .min(1)
          .max(4096)
          .refine((p) => path.isAbsolute(p) && !p.includes("\0"), "an absolute path")
          .optional(),
      })
      .strict()
      .superRefine((r, ctx) => {
        let id: string | null = null;
        try {
          id = sealKeyId(r.recipientPublicKeyPem);
        } catch {
          id = null;
        }
        if (id !== r.recipientKeyId)
          ctx.addIssue({
            code: "custom",
            message: "recipientKeyId is not the id of an X25519 recipientPublicKeyPem",
          });
      })
      .optional(),
  })
  .strict();
export type WebhookTarget = z.infer<typeof WebhookTargetSchema>;

/** Standard Webhooks signature: `v1,` + base64 HMAC-SHA256 of `id.timestamp.body`. */
/**
 * The signing key of a secret: a Standard Webhooks secret (`whsec_` + base64) is its decoded
 * bytes, so those libraries verify these deliveries; any other secret is its UTF-8 bytes.
 */
export function webhookKey(secret: string): Buffer {
  return secret.startsWith("whsec_")
    ? Buffer.from(secret.slice("whsec_".length), "base64")
    : Buffer.from(secret, "utf8");
}

/** The shortest signing key delivery accepts, in bytes. */
export const MIN_WEBHOOK_KEY_BYTES = 16;

/** Standard Webhooks signature: `v1,` + base64 HMAC-SHA256 of `id.timestamp.body`. */
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const mac = createHmac("sha256", webhookKey(secret))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return `v1,${mac}`;
}

export type WebhookVerdict =
  | { ok: true; id: string; timestamp: number }
  | { ok: false; reason: "missing-headers" | "stale" | "bad-signature" };

/**
 * For a consumer: checks a delivery's signature over the exact raw body, in constant time, and
 * refuses a timestamp more than `toleranceSeconds` (default 300) from now. Deduplicate by the
 * returned id before acting, and answer 2xx only once the event is durably accepted.
 */
export function verifyWebhook(input: {
  body: string;
  headers: Record<string, string | undefined> | Headers;
  secret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}): WebhookVerdict {
  const get = (name: string): string | undefined => {
    if (input.headers instanceof Headers) return input.headers.get(name) ?? undefined;
    const v: unknown = input.headers[name] ?? input.headers[name.toLowerCase()];
    // A header repeated (Node gives an array): its values, as one space-separated list.
    return Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : undefined;
  };
  const id = get("webhook-id");
  const ts = get("webhook-timestamp");
  const sig = get("webhook-signature");
  if (!id || !ts || !sig || !/^\d{1,12}$/.test(ts)) return { ok: false, reason: "missing-headers" };
  const timestamp = Number(ts);
  const now = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(now - timestamp) > (input.toleranceSeconds ?? 300))
    return { ok: false, reason: "stale" };
  const expected = Buffer.from(signWebhook(input.secret, id, timestamp, input.body));
  // The header may carry several space-separated signatures (secret rotation).
  for (const candidate of sig.split(" ")) {
    const given = Buffer.from(candidate);
    if (given.length === expected.length && timingSafeEqual(given, expected))
      return { ok: true, id, timestamp };
  }
  return { ok: false, reason: "bad-signature" };
}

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
  lastRejected: { id: string; status: number; at: string } | null;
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

/** Ids below a stream's floor remembered for gap accounting; past it a pass only rebaselines. */
const MAX_GAP_IDS = 5_000;

/** How many delivered lifecycle ids a target keeps; past it the oldest go and the floor rises. */
export const MAX_LIFECYCLE_SEEN = 20_000;

const EMPTY: WebhookState = {
  cursor: null,
  delivered: 0,
  failures: 0,
  nextAttemptAt: null,
  lastStatus: null,
  lastError: null,
  lastHeartbeatAt: null,
  seen: {},
  rejected: 0,
  lastRejected: null,
};

export interface WebhookStateStore {
  read(id: string): WebhookState;
  write(id: string, state: WebhookState): void;
}

const Iso = z.string().datetime({ offset: true });
// The journal's key (time|job|sequence), or a lifecycle producer's (time|step|lifecycle-<hex>).
const CursorKey = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z\|(?:[a-z0-9-]{1,80}\|\d{10}|\d{2}\|lifecycle-[0-9a-f]{40})$/);
const WebhookStateFile = z.object({
  cursor: CursorKey.nullable().default(null),
  delivered: z.number().int().min(0).default(0),
  failures: z.number().int().min(0).max(1000).default(0),
  nextAttemptAt: Iso.nullable().default(null),
  lastStatus: z.number().int().nullable().default(null),
  lastError: z.string().max(80).nullable().default(null),
  lastHeartbeatAt: Iso.nullable().default(null),
  seen: z.record(z.string().max(120), Iso).default({}),
  rejected: z.number().int().min(0).default(0),
  lastRejected: z
    .object({ id: z.string().max(120), status: z.number().int(), at: Iso })
    .nullable()
    .default(null),
  // 0.4.0 revision (R6): kept across restarts, or capped-out ids would be sent again.
  floorAt: Iso.optional(),
  gap: z
    .object({
      belowFloor: z.number().int().min(0),
      lateBelowFloor: z.number().int().min(0),
      lastAt: Iso.nullable(),
      rebaseline: z.boolean().optional(),
      ids: z.array(z.string().max(120)).max(5_001).optional(),
      scope: z.string().max(4_000).optional(),
    })
    .optional(),
});

/**
 * Replaces `dir/name` atomically: a fresh temporary file (exclusive, never through a link), then a
 * rename. The directory is created private.
 */
export function writeAtomic(dir: string, name: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${name}.${randomBytes(8).toString("hex")}.tmp`);
  const fd = openSync(
    tmp,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
    0o600,
  );
  try {
    writeFileSync(fd, text);
    // Durable before it replaces anything: the file, then the directory entry.
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path.join(dir, name));
  syncDirectory(dir);
}

/** Flushes a directory's entries (a rename, a new file); a platform that refuses it is skipped. */
export function syncDirectory(dir: string): void {
  let fd: number | null = null;
  try {
    fd = openSync(dir, fsConstants.O_RDONLY);
    fsyncSync(fd);
  } catch {
    // not supported here (some filesystems refuse fsync on a directory)
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** One JSON file per target (mode 600), replaced atomically. */
export function fileWebhookState(directory: string): WebhookStateStore {
  const dir = path.join(directory, "webhooks");
  return {
    read(id) {
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8"));
      } catch {
        return { ...EMPTY, seen: {} };
      }
      // Only well-formed values are taken: a damaged or planted file cannot skip or suspend.
      const r = WebhookStateFile.safeParse(raw);
      return r.success ? { ...EMPTY, ...r.data, seen: { ...r.data.seen } } : { ...EMPTY, seen: {} };
    },
    write(id, state) {
      writeAtomic(dir, `${id}.json`, `${JSON.stringify(state, null, 2)}\n`);
    },
  };
}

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
export const webhookBackoffMs = (failures: number): number =>
  Math.min(3_600_000, 30_000 * 2 ** Math.max(0, Math.min(failures - 1, 20)));

/**
 * One delivery pass over every target: events after each target's cursor, oldest first, in
 * scope. A target stops at its first failure and waits out its backoff; its cursor stays before
 * the event that failed, so the next pass (or a restarted dispatcher) sends it again.
 */
export async function deliverWebhooks(input: {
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
}): Promise<DeliveryReport[]> {
  const reports: DeliveryReport[] = [];
  const started = input.now();
  // Lifecycle events are the first produced stream, for targets with `lifecycle: true`.
  const streams: ProducedStream[] = [
    ...(input.lifecycle
      ? [
          {
            id: "lifecycle",
            producer: input.lifecycle as unknown as CloudEventProducer<CloudEventLike>,
            keyOf: (e: CloudEventLike) => lifecycleEventKey(e as unknown as LifecycleCloudEvent),
            wants: (t: WebhookTarget) => t.lifecycle === true,
            retentionMs: input.lifecycleRetentionMs ?? 30 * 86_400_000,
            maxSeen: input.lifecycleMaxSeen ?? MAX_LIFECYCLE_SEEN,
          },
        ]
      : []),
    ...(input.streams ?? []),
  ];
  const overTime = () => input.now() - started >= (input.passMs ?? 30_000);
  for (const target of input.targets) {
    try {
      await deliverOne(target);
    } catch (e) {
      // One target's own failure (its state file, the journal read) never starves the others.
      const r = reports.find((x) => x.target === target.id);
      if (r) {
        r.status = "error";
        r.error = e instanceof Error ? e.name : "error";
      }
    }
  }
  return reports;

  async function deliverOne(target: WebhookTarget): Promise<void> {
    const state = input.state.read(target.id);
    const report: DeliveryReport = {
      target: target.id,
      delivered: 0,
      skipped: 0,
      rejected: 0,
      status: "caught-up",
      nextAttemptAt: state.nextAttemptAt,
      lastStatus: state.lastStatus,
      heartbeat: false,
    };
    reports.push(report);
    const secret = input.env[target.secretEnv];
    if (!secret || webhookKey(secret).length < MIN_WEBHOOK_KEY_BYTES) {
      report.status = "secret-missing";
      return;
    }
    if (state.nextAttemptAt && Date.parse(state.nextAttemptAt) > input.now()) {
      report.status = "waiting";
      return;
    }
    if (overTime()) {
      report.status = "deferred";
      return;
    }
    // An answer that says this event will never be accepted (a contract or identity refusal):
    // retrying it would block every later event behind it, so it is recorded and passed over.
    // 401 and 403 are not here: they say the configuration is wrong, and that is retried.
    const PERMANENT = new Set([409, 410, 413, 422]);
    const send = async (
      event: { id: string },
      st: WebhookState = state,
      permanent: "pass-over" | "hold" = "pass-over",
    ): Promise<boolean | "rejected"> => {
      const body = JSON.stringify(event);
      const timestamp = Math.floor(input.now() / 1000);
      let status: number | null = null;
      let error: string | null = null;
      try {
        const res = await input.fetch(target.url, {
          method: "POST",
          redirect: "manual",
          headers: {
            "content-type": "application/cloudevents+json",
            "webhook-id": event.id,
            "webhook-timestamp": String(timestamp),
            "webhook-signature": signWebhook(secret, event.id, timestamp, body),
            "user-agent": "comforge-dispatch",
          },
          body,
          signal: AbortSignal.timeout(input.timeoutMs ?? 10_000),
        });
        status = res.status;
        await res.body?.cancel().catch(() => undefined);
      } catch (e) {
        error = e instanceof Error ? e.name : "error";
      }
      st.lastStatus = status;
      if (status !== null && PERMANENT.has(status) && permanent === "pass-over") {
        st.rejected++;
        st.lastRejected = { id: event.id, status, at: new Date(input.now()).toISOString() };
        report.rejected++;
        return "rejected";
      }
      if (status !== null && status >= 200 && status < 300) {
        st.failures = 0;
        st.nextAttemptAt = null;
        st.lastError = null;
        return true;
      }
      st.failures++;
      st.lastError = error ?? `http-${status}`;
      st.nextAttemptAt = new Date(input.now() + webhookBackoffMs(st.failures)).toISOString();
      report.status = "failed";
      report.nextAttemptAt = st.nextAttemptAt;
      report.lastStatus = status;
      return false;
    };
    const filter: EventFilter = {
      repositories: target.repositories,
      ...(target.types ? { types: target.types } : {}),
    };
    let budget = input.maxPerPass ?? 200;
    let failed = false;
    await scan(input.source, state.cursor, state.seen, async (e) => {
      if (budget-- <= 0 || overTime()) return false;
      if (matches(e, filter)) {
        const sent = await send(toCloudEvent(e));
        if (sent === false) {
          failed = true;
          return false;
        }
        if (sent === true) {
          state.delivered++;
          report.delivered++;
        }
      } else report.skipped++;
      state.seen[e.eventId] = e.at;
      const key = eventKey(e);
      if (!state.cursor || key > state.cursor) state.cursor = key;
      input.state.write(target.id, state);
      return true;
    });
    state.seen = pruneSeen(state.seen, state.cursor);
    /**
     * One produced stream to this target. No time cursor: facts can appear late, so each pass
     * reads them all and sends every in-scope id not yet delivered, oldest first. Delivered ids
     * are kept for the retention and bounded; past the bound the floor rises (issue #175
     * revision, R6). A fact at or below the floor is not sent: one that appears there after an
     * earlier pass is a late arrival, counted as a gap (revision 2, R10), never silently lost.
     * A refusal holds the stream (with its own backoff) instead of passing over.
     */
    async function deliverStream(stream: ProducedStream, share: number): Promise<boolean> {
      const lid = `${target.id}--${stream.id}`;
      // This stream's own share of the pass: one backlog never starves the others.
      let left = share;
      const ls = input.state.read(lid);
      if (ls.nextAttemptAt && Date.parse(ls.nextAttemptAt) > input.now()) return false;
      const names = new Set(target.repositories.map((r) => r.toLowerCase()));
      const keepAfter = input.now() - stream.retentionMs;
      const floorAt = ls.floorAt ? Date.parse(ls.floorAt) : Number.NEGATIVE_INFINITY;
      // Ids below the floor this pass: a late arrival is one that was not below it last time.
      const belowIds: string[] = [];
      let stop = false;
      let cursor: string | null = null;
      outer: for (;;) {
        const page = await stream.producer.page(cursor, 200);
        for (const e of page.events) {
          if (ls.seen[e.id]) continue;
          const mine = names.has(
            String((e.data as { repository?: unknown }).repository).toLowerCase(),
          );
          if (!mine) continue;
          const t = Date.parse(e.time);
          if (!(t >= keepAfter)) continue;
          if (t <= floorAt) {
            if (belowIds.length <= MAX_GAP_IDS) belowIds.push(e.id);
            continue;
          }
          if (left-- <= 0 || budget-- <= 0 || overTime()) {
            stop = true;
            break outer;
          }
          const sent = await send(e, ls, "hold");
          if (sent !== true) {
            input.state.write(lid, ls);
            stop = true;
            break outer;
          }
          state.delivered++;
          report.delivered++;
          ls.seen[e.id] = e.time;
          input.state.write(lid, ls);
        }
        const last = page.events.at(-1);
        if (!page.more || !last) break;
        cursor = stream.keyOf(last);
      }
      // Late arrivals below the floor, by identity: ids below it now that were not below it on the
      // last full pass. A raised floor, a changed scope or an overflowing set only sets a new
      // baseline (review of revision 2), so none of them is reported as a gap.
      if (!stop) {
        const scope = [...names].sort().join(",");
        const gap = ls.gap ?? { belowFloor: 0, lateBelowFloor: 0, lastAt: null, rebaseline: true };
        const before = new Set(gap.ids ?? []);
        const fresh =
          gap.rebaseline || gap.scope !== scope || belowIds.length > MAX_GAP_IDS || !gap.ids
            ? 0
            : belowIds.filter((id) => !before.has(id)).length;
        if (fresh > 0) {
          gap.lateBelowFloor += fresh;
          gap.lastAt = new Date(input.now()).toISOString();
          report.gap = (report.gap ?? 0) + fresh;
        }
        ls.gap = {
          ...gap,
          belowFloor: belowIds.length,
          ids: belowIds.slice(0, MAX_GAP_IDS),
          scope,
          rebaseline: false,
        };
      }
      for (const [id, t] of Object.entries(ls.seen))
        if (Date.parse(t) < keepAfter) delete ls.seen[id];
      const cap = stream.maxSeen;
      const kept = Object.entries(ls.seen);
      if (kept.length > cap) {
        // By time value, not string order. Every id at or before the newest dropped time goes
        // with it, so the floor never splits facts of one instant.
        kept.sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]));
        const cut = Date.parse(kept[kept.length - cap - 1]?.[1] ?? "");
        for (const [id, at] of kept) if (Date.parse(at) <= cut) delete ls.seen[id];
        if (Number.isFinite(cut) && (!ls.floorAt || cut > Date.parse(ls.floorAt))) {
          ls.floorAt = new Date(cut).toISOString();
          // The ids just trimmed now sit below the floor: the next pass counts them as baseline.
          ls.gap = {
            ...(ls.gap ?? { belowFloor: 0, lateBelowFloor: 0, lastAt: null }),
            rebaseline: true,
          };
        }
      }
      input.state.write(lid, ls);
      return stop;
    }
    // Produced streams (lifecycle events, and other opt-in outbound streams): the same send,
    // signing and backoff, each with its own delivered ids, floor and gap accounting.
    const wanted = streams.filter((x) => x.wants(target));
    for (const [i, stream] of wanted.entries()) {
      if (failed || overTime()) break;
      // An even share of what is left, so a later stream is never starved by an earlier one.
      await deliverStream(stream, Math.max(1, Math.ceil(budget / (wanted.length - i))));
    }
    if (!failed && report.delivered > 0) report.status = "ok";
    const hb = target.heartbeatSeconds;
    if (
      !failed &&
      hb !== undefined &&
      (!state.lastHeartbeatAt || input.now() - Date.parse(state.lastHeartbeatAt) >= hb * 1000)
    ) {
      const at = new Date(input.now()).toISOString();
      if ((await send(heartbeatEvent(at))) === true) {
        state.lastHeartbeatAt = at;
        report.heartbeat = true;
      }
    }
    report.lastStatus = state.lastStatus;
    input.state.write(target.id, state);
  }
}

// --- Producers ----------------------------------------------------------------------------------

/**
 * Anything that produces Comforge CloudEvents for consumers: a page of envelopes after an opaque
 * cursor, oldest first, at least once (a consumer deduplicates by `id`). The dispatcher's journal
 * is the one producer today (`journalProducer`); a lifecycle, validation, security or artifact
 * producer would implement the same interface, with its own `io.comforge.<area>.*.v1` types.
 */
export interface CloudEventProducer<E extends { id: string; time: string } = DispatchCloudEvent> {
  /** The CloudEvents types this producer emits; a consumer may refuse any other. */
  readonly types: readonly string[];
  page(
    cursor: string | null,
    limit: number,
  ): Promise<{ events: E[]; nextCursor: string | null; more: boolean }>;
}

/** The dispatcher's journal as a producer: its own cursor (`eventKey`), its CloudEvents form. */
export function journalProducer(source: EventSource): CloudEventProducer {
  return {
    types: Object.values(CLOUD_EVENT_TYPES).filter((t) => t !== CLOUD_EVENT_TYPES.heartbeat),
    async page(cursor, limit) {
      const p = await source.events(cursor ? { since: cursor, limit } : { limit });
      return { events: p.events.map(toCloudEvent), nextCursor: p.nextCursor, more: p.more };
    },
  };
}

// --- The contract, as a consumer checks it -----------------------------------------------

// The producer's own definitions, so the two cannot drift: job ids, tickets, states, reasons.
const JobId = z.string().regex(JOB_ID);
const ContractRepositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/);
const Ident = z.string().max(200);
const DetailValue = z.union([
  z
    .string()
    .max(200)
    .regex(/^[\w.:/@#+=,-]*$/, "an identifier"),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const JobData = z
  .object({
    schemaVersion: z.literal(EVENT_DATA_VERSION),
    repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
    repository: ContractRepositoryName,
    jobId: JobId,
    ticket: TicketId,
    kind: z.enum(["initial", "revision"]),
    sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    severity: z.enum(["info", "warning", "error"]),
    correlationId: JobId,
    from: z.enum(JOB_STATES).optional(),
    to: z.enum(JOB_STATES).optional(),
    reason: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .optional(),
    attemptId: Ident.regex(/^[\w.:-]+$/).optional(),
    head: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .optional(),
    pullRequest: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    durationMs: z.number().int().min(0).max(1e12).optional(),
    detail: z
      .record(z.string().regex(/^[A-Za-z][\w.-]{0,63}$/), DetailValue)
      .refine((d) => Object.keys(d).length <= 32, "at most 32 detail fields")
      .optional(),
  })
  .strict();

const HeartbeatData = z
  .object({
    schemaVersion: z.literal(EVENT_DATA_VERSION),
    repositoryId: z.literal(""),
    repository: z.literal(""),
    jobId: z.literal(""),
    ticket: z.literal(""),
    kind: z.literal("initial"),
    sequence: z.literal(0),
    severity: z.literal("info"),
    correlationId: z.literal("dispatcher"),
    detail: z
      .object({ cycle: z.number().int().min(0) })
      .strict()
      .optional(),
  })
  .strict();

const JOB_TYPES = Object.entries(CLOUD_EVENT_TYPES)
  .filter(([k]) => k !== "heartbeat")
  .map(([, v]) => v) as [string, ...string[]];

const Envelope = z
  .object({
    specversion: z.literal(CLOUD_EVENTS_SPEC),
    id: z.string().max(120),
    source: z.string().max(120),
    type: z.string().max(80),
    subject: z.string().max(80),
    time: Iso,
    datacontenttype: z.literal("application/json"),
    data: z.unknown(),
  })
  .strict();

export type ParsedEvent =
  | { kind: "job"; event: DispatchCloudEvent }
  | { kind: "heartbeat"; event: DispatchCloudEvent };

/**
 * A delivery body as the published contract allows it, or a refusal naming the first field
 * that is not. Pure: the same text always gives the same answer.
 */
export function parseDispatchEvent(
  text: string,
): { ok: true; value: ParsedEvent } | { ok: false; field: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, field: "body" };
  }
  const env = Envelope.safeParse(raw);
  if (!env.success) return { ok: false, field: String(env.error.issues[0]?.path[0] ?? "envelope") };
  const e = env.data;
  if (e.type === CLOUD_EVENT_TYPES.heartbeat) {
    const d = HeartbeatData.safeParse(e.data);
    if (
      !d.success ||
      e.source !== "urn:comforge:dispatcher" ||
      e.subject !== "dispatcher" ||
      e.id !== `heartbeat:${e.time}`
    )
      return {
        ok: false,
        field: d.success ? "heartbeat" : `data.${String(d.error.issues[0]?.path[0] ?? "")}`,
      };
    return { ok: true, value: { kind: "heartbeat", event: e as DispatchCloudEvent } };
  }
  if (!JOB_TYPES.includes(e.type)) return { ok: false, field: "type" };
  const d = JobData.safeParse(e.data);
  if (!d.success) return { ok: false, field: `data.${String(d.error.issues[0]?.path[0] ?? "")}` };
  const data = d.data;
  if (e.id !== `${data.jobId}:${data.sequence}`) return { ok: false, field: "id" };
  if (data.correlationId !== data.jobId) return { ok: false, field: "data.correlationId" };
  if (e.source !== `urn:comforge:repository:${data.repositoryId}:dispatcher`)
    return { ok: false, field: "source" };
  if (e.subject !== `jobs/${data.jobId}`) return { ok: false, field: "subject" };
  const transition = e.type === CLOUD_EVENT_TYPES.transition;
  if (transition !== (data.to !== undefined)) return { ok: false, field: "data.to" };
  return { ok: true, value: { kind: "job", event: e as DispatchCloudEvent } };
}
