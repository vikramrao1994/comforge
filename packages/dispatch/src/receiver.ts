/**
 * The receiving end of dispatch webhooks, for a developer who wants to see their local
 * dispatcher from somewhere else (a remote MCP server, a dashboard) without exposing their
 * machine: the dispatcher sends signed events out; this receiver, run where the developer
 * chooses, verifies them and keeps a bounded store; readers query that store, scoped by
 * repository. Nothing here can reach the dispatcher, start a job or authorize anything.
 *
 * - Senders ("sources") are declared: each has its own signing secret (from an environment
 *   variable) and the repositories it may report. An event for any other repository is
 *   refused, so one tenant's dispatcher cannot write into another's view.
 * - Every delivery is verified (Standard Webhooks signature, timestamp tolerance), its
 *   `webhook-id` must be the event's id, and the event must match the published CloudEvents
 *   contract field by field: identifiers only, never free text. A repository's GitHub id and
 *   name are pinned on first sight; a later event naming the same repository with another id
 *   (or the reverse) is refused.
 * - Replays and the dispatcher's own at-least-once retries are answered 2xx without storing
 *   anything twice (deduplicated by id). A 2xx is sent only once the event is durably written.
 * - Retention is bounded per repository (count and age). A reader whose cursor fell behind
 *   what is retained is told so explicitly (`gap`), never silently given a partial history.
 * - One writer process per store directory (a lock file); any number of reader processes.
 */
import {
  closeSync,
  constants as fsConstants,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  CLOUD_EVENT_TYPES,
  CLOUD_EVENTS_SPEC,
  type DispatchCloudEvent,
  EVENT_DATA_VERSION,
  MIN_WEBHOOK_KEY_BYTES,
  verifyWebhook,
  webhookKey,
  writeAtomic,
} from "./events.ts";
import { JOB_STATES, type JobState } from "./model.ts";

export const RECEIVER_CONFIG_SCHEMA = "comforge-dispatch-receiver/v1";

// --- Configuration ------------------------------------------------------------------------------

const RepositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

export const ReceiverSourceSchema = z
  .object({
    /** A short name for this sender (one dispatcher, or one developer's machine). */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    /** The environment variable holding this sender's signing secret. */
    secretEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    /** `owner/name` of each repository this sender may report; at least one. */
    repositories: z.array(RepositoryName).min(1).max(64),
  })
  .strict();
export type ReceiverSource = z.infer<typeof ReceiverSourceSchema>;

export const ReceiverConfigSchema = z
  .object({
    schema: z.literal(RECEIVER_CONFIG_SCHEMA),
    sources: z.array(ReceiverSourceSchema).min(1).max(64),
    retention: z
      .object({
        /** Events kept per repository; the oldest go first. Default 5000. */
        maxEventsPerRepository: z.number().int().min(100).max(100_000).default(5000),
        /** Events older than this many days (by receipt) are dropped. Default 30. */
        maxAgeDays: z.number().int().min(1).max(365).default(30),
      })
      .strict()
      .default({ maxEventsPerRepository: 5000, maxAgeDays: 30 }),
    /** A sender silent (no event, no heartbeat) longer than this is stale. Default 900. */
    staleAfterSeconds: z.number().int().min(60).max(86_400).default(900),
    /** Accepted distance between a delivery's timestamp and now. Default 300. */
    toleranceSeconds: z.number().int().min(30).max(900).default(300),
  })
  .strict()
  .superRefine((c, ctx) => {
    const ids = new Set<string>();
    const envs = new Set<string>();
    for (const [i, s] of c.sources.entries()) {
      if (ids.has(s.id))
        ctx.addIssue({ code: "custom", path: ["sources", i, "id"], message: "duplicate id" });
      if (envs.has(s.secretEnv))
        ctx.addIssue({
          code: "custom",
          path: ["sources", i, "secretEnv"],
          message: "each source needs its own secret",
        });
      ids.add(s.id);
      envs.add(s.secretEnv);
    }
  });
export type ReceiverConfig = z.infer<typeof ReceiverConfigSchema>;

/** The largest delivery body accepted, in bytes. */
export const MAX_DELIVERY_BYTES = 16_384;

// --- The event contract, as a receiver checks it -----------------------------------------------

const JobId = z.string().regex(/^job-[0-9a-f]{32}$/);
const Iso = z.string().datetime({ offset: true });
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
    repository: RepositoryName,
    jobId: JobId,
    ticket: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
    kind: z.enum(["initial", "revision"]),
    sequence: z.number().int().min(1).max(1_000_000),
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

// --- The store ---------------------------------------------------------------------------------

/** One stored event: the receiver's own order (`seq`, per repository), when and from whom. */
export interface StoredEvent {
  seq: number;
  receivedAt: string;
  source: string;
  event: DispatchCloudEvent;
}

interface RepositoryEntry {
  name: string;
  /** The next `seq` to assign: never reused, even after retention dropped everything. */
  nextSeq: number;
}

interface StoreState {
  repositories: Record<string, RepositoryEntry>;
  heartbeats: Record<string, { at: string; receivedAt: string }>;
}

const StoreStateFile = z.object({
  repositories: z
    .record(
      z.string().regex(/^[1-9]\d{0,15}$/),
      z.object({ name: RepositoryName, nextSeq: z.number().int().min(1) }),
    )
    .default({}),
  heartbeats: z
    .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), z.object({ at: Iso, receivedAt: Iso }))
    .default({}),
});

const STATE_FILE = "state.json";
const LOCK_FILE = "writer.lock";
const fileOf = (dir: string, repositoryId: string) =>
  path.join(dir, "repositories", `${repositoryId}.jsonl`);

function readState(dir: string): StoreState {
  try {
    const r = StoreStateFile.safeParse(
      JSON.parse(readFileSync(path.join(dir, STATE_FILE), "utf8")),
    );
    if (r.success) return r.data;
  } catch {
    // absent or unreadable: empty
  }
  return { repositories: {}, heartbeats: {} };
}

/** A repository's stored events, oldest first; a torn last line (a write in progress) is skipped. */
function readLines(file: string): StoredEvent[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: StoredEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const v = JSON.parse(line) as StoredEvent;
      if (typeof v?.seq === "number" && v.event && typeof v.event.id === "string") out.push(v);
    } catch {
      // a partial line: the writer has not finished it
    }
  }
  return out;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
};

/** Takes the store's single-writer lock, or throws when a live process holds it. */
function lockWriter(dir: string): () => void {
  const file = path.join(dir, LOCK_FILE);
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(
        file,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
        0o600,
      );
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return () => {
        try {
          unlinkSync(file);
        } catch {
          // already gone
        }
      };
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
      let holder = Number.NaN;
      try {
        holder = Number(readFileSync(file, "utf8"));
      } catch {
        // unreadable: treat as held
      }
      if (Number.isInteger(holder) && holder > 0 && !alive(holder)) {
        unlinkSync(file);
        continue;
      }
      throw new Error(`the store ${dir} has a writer already (process ${holder})`);
    }
  }
  throw new Error(`could not lock the store ${dir}`);
}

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
 * to disk before `append` returns; ids already stored (within retention) are not stored again.
 */
export function openEventStore(directory: string, retention: RetentionPolicy): EventStoreWriter {
  mkdirSync(path.join(directory, "repositories"), { recursive: true, mode: 0o700 });
  const unlock = lockWriter(directory);
  const state = readState(directory);
  const ids = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const id of Object.keys(state.repositories)) {
    const lines = readLines(fileOf(directory, id));
    ids.set(id, new Set(lines.map((l) => l.event.id)));
    counts.set(id, lines.length);
    const last = lines.at(-1);
    const entry = state.repositories[id] as RepositoryEntry;
    if (last && last.seq >= entry.nextSeq) entry.nextSeq = last.seq + 1;
  }
  const saveState = () => writeAtomic(directory, STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);

  const trim = (id: string, nowMs: number) => {
    const file = fileOf(directory, id);
    const cutoff = nowMs - retention.maxAgeDays * 86_400_000;
    const lines = readLines(file);
    const kept = lines
      .filter((l) => Date.parse(l.receivedAt) >= cutoff)
      .slice(-retention.maxEventsPerRepository);
    writeAtomic(
      path.dirname(file),
      path.basename(file),
      kept.map((l) => `${JSON.stringify(l)}\n`).join(""),
    );
    ids.set(id, new Set(kept.map((l) => l.event.id)));
    counts.set(id, kept.length);
    saveState();
  };

  return {
    append(source, event, receivedAt) {
      const id = event.data.repositoryId;
      const name = event.data.repository;
      const byName = Object.entries(state.repositories).find(
        ([, r]) => r.name.toLowerCase() === name.toLowerCase(),
      );
      const entry = state.repositories[id];
      if (
        (entry && entry.name.toLowerCase() !== name.toLowerCase()) ||
        (byName && byName[0] !== id)
      )
        return { outcome: "identity-mismatch" };
      if (!entry) {
        state.repositories[id] = { name, nextSeq: 1 };
        ids.set(id, new Set());
        counts.set(id, 0);
        saveState();
      }
      const seen = ids.get(id) as Set<string>;
      if (seen.has(event.id)) return { outcome: "duplicate" };
      const repo = state.repositories[id] as RepositoryEntry;
      const seq = repo.nextSeq++;
      const line = `${JSON.stringify({ seq, receivedAt, source, event } satisfies StoredEvent)}\n`;
      const fd = openSync(
        fileOf(directory, id),
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | fsConstants.O_NOFOLLOW,
        0o600,
      );
      try {
        writeSync(fd, line);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      seen.add(event.id);
      const count = (counts.get(id) ?? 0) + 1;
      counts.set(id, count);
      // Trim in batches (a tenth over the bound), so a busy repository is not rewritten per event.
      if (count > retention.maxEventsPerRepository * 1.1) trim(id, Date.parse(receivedAt));
      return { outcome: "stored", seq };
    },
    heartbeat(source, at, receivedAt) {
      const prev = state.heartbeats[source];
      if (prev && prev.at >= at) return;
      state.heartbeats[source] = { at, receivedAt };
      saveState();
    },
    close() {
      unlock();
    },
  };
}

// --- The receiver -------------------------------------------------------------------------------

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
  stats(): ReceiverStats;
  close(): void;
}

/**
 * A webhook receiver over a store. `env` supplies each source's secret; a source whose secret
 * is missing or shorter than 16 bytes accepts nothing.
 */
export function createDispatchReceiver(input: {
  config: ReceiverConfig;
  store: EventStoreWriter;
  env: Readonly<Record<string, string | undefined>>;
  now?: () => number;
}): DispatchReceiver {
  const config = ReceiverConfigSchema.parse(input.config);
  const now = input.now ?? (() => Date.now());
  const stats: ReceiverStats = {
    requests: 0,
    stored: 0,
    duplicates: 0,
    heartbeats: 0,
    rejected: {},
  };
  const sources = config.sources
    .map((s) => ({ ...s, secret: input.env[s.secretEnv] ?? "" }))
    .filter((s) => s.secret && webhookKey(s.secret).length >= MIN_WEBHOOK_KEY_BYTES);
  const refuse = (status: number, reason: string) => {
    stats.rejected[reason] = (stats.rejected[reason] ?? 0) + 1;
    return new Response(JSON.stringify({ error: reason }), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  const ok = (body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  return {
    async handle(request) {
      stats.requests++;
      try {
        if (request.method !== "POST") return refuse(405, "method");
        const declared = Number(request.headers.get("content-length") ?? "0");
        if (declared > MAX_DELIVERY_BYTES) return refuse(413, "too-large");
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength > MAX_DELIVERY_BYTES) return refuse(413, "too-large");
        const body = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        // The sender is whichever declared source's secret verifies the signature.
        let sender: (typeof sources)[number] | null = null;
        let stale = false;
        for (const s of sources) {
          const v = verifyWebhook({
            body,
            headers: request.headers,
            secret: s.secret,
            nowMs: now(),
            toleranceSeconds: config.toleranceSeconds,
          });
          if (v.ok) {
            sender = s;
            break;
          }
          if (v.reason === "stale") stale = true;
          if (v.reason === "missing-headers") return refuse(400, "missing-headers");
        }
        if (!sender) return refuse(401, stale ? "stale" : "bad-signature");
        const parsed = parseDispatchEvent(body);
        if (!parsed.ok) return refuse(422, `invalid:${parsed.field}`);
        const event = parsed.value.event;
        if (request.headers.get("webhook-id") !== event.id) return refuse(422, "id-mismatch");
        const receivedAt = new Date(now()).toISOString();
        if (parsed.value.kind === "heartbeat") {
          input.store.heartbeat(sender.id, event.time, receivedAt);
          stats.heartbeats++;
          return ok({ accepted: "heartbeat" });
        }
        const repo = event.data.repository.toLowerCase();
        if (!sender.repositories.some((r) => r.toLowerCase() === repo))
          return refuse(403, "out-of-scope");
        const r = input.store.append(sender.id, event, receivedAt);
        if (r.outcome === "identity-mismatch") return refuse(409, "identity-mismatch");
        // Delivery counts as a sign of life too.
        input.store.heartbeat(sender.id, receivedAt, receivedAt);
        if (r.outcome === "duplicate") {
          stats.duplicates++;
          return ok({ accepted: "duplicate" });
        }
        stats.stored++;
        return ok({ accepted: "stored", seq: r.seq });
      } catch (e) {
        return refuse(500, e instanceof Error ? `internal:${e.name}` : "internal");
      }
    },
    stats: () => ({ ...stats, rejected: { ...stats.rejected } }),
    close: () => input.store.close(),
  };
}

/**
 * The receiver as a `node:http` request listener. The body is read up to the bound, then
 * handed over as a web `Request`; nothing else of the incoming request is trusted.
 */
export function nodeListener(receiver: DispatchReceiver) {
  return (
    req: {
      method?: string;
      headers: Record<string, string | string[] | undefined>;
      on(event: string, fn: (chunk?: unknown) => void): void;
      destroy(): void;
    },
    res: {
      writeHead(status: number, headers: Record<string, string>): void;
      end(body: string): void;
    },
  ) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (response: Response) =>
      response.text().then((text) => {
        res.writeHead(response.status, { "content-type": "application/json" });
        res.end(text);
      });
    req.on("data", (chunk) => {
      if (done) return;
      const b = chunk as Buffer;
      size += b.length;
      if (size > MAX_DELIVERY_BYTES) {
        done = true;
        void finish(new Response('{"error":"too-large"}', { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(b);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(" ") : v);
      void receiver
        .handle(
          new Request("http://receiver.invalid/", {
            method: req.method ?? "POST",
            headers,
            ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}),
          }),
        )
        .then(finish);
    });
  };
}

// --- Readers ------------------------------------------------------------------------------------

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
  attempts: number;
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
}

export interface FeedStatus {
  repository: string;
  repositoryId: string | null;
  events: { retained: number; oldestSeq: number | null; newestSeq: number | null };
  lastEventReceivedAt: string | null;
  /** The freshest sign of life (event or heartbeat) from a source allowed this repository. */
  heartbeat: {
    at: string | null;
    ageSeconds: number | null;
    staleAfterSeconds: number;
    state: "fresh" | "stale" | "never";
  };
  jobs: { total: number; byState: Record<string, number> };
}

export interface EventsPage {
  events: { seq: number; receivedAt: string; event: DispatchCloudEvent }[];
  /** Pass back as `after` for the next page; null when nothing was retained yet. */
  nextCursor: number | null;
  more: boolean;
  /**
   * Set when events after `after` were dropped by retention before this read: everything from
   * `from` to `to` (receiver seqs) is gone. The page starts after the gap.
   */
  gap: { from: number; to: number } | null;
}

/** Read-only access to one repository's view: what an MCP server or a dashboard is given. */
export interface RepositoryFeed {
  status(): FeedStatus;
  jobs(options?: { state?: JobState; offset?: number; limit?: number }): {
    jobs: JobSummary[];
    total: number;
    nextOffset: number | null;
  };
  job(
    jobId: string,
    options?: { limit?: number },
  ): {
    job: JobSummary;
    events: EventsPage["events"];
  } | null;
  events(options?: { after?: number; limit?: number; types?: readonly string[] }): EventsPage;
  /** Changes whenever the repository's stored events or the sender's heartbeat change. */
  version(): string;
}

export interface StoreReader {
  /** The feed of `owner/name`, or null when nothing was ever received for it. */
  feed(repository: string): RepositoryFeed | null;
}

function summarize(events: readonly StoredEvent[]): Map<string, JobSummary> {
  // Arrival order is not journal order (at-least-once, lookback): each job folds by sequence.
  const byJob = new Map<string, DispatchCloudEvent[]>();
  for (const { event } of events) {
    const list = byJob.get(event.data.jobId) ?? [];
    list.push(event);
    byJob.set(event.data.jobId, list);
  }
  const jobs = new Map<string, JobSummary>();
  for (const [jobId, list] of byJob) {
    list.sort((a, b) => a.data.sequence - b.data.sequence);
    const first = list[0] as DispatchCloudEvent;
    const j: JobSummary = {
      jobId,
      ticket: first.data.ticket,
      kind: first.data.kind,
      state: null,
      reason: null,
      severity: "info",
      head: null,
      pullRequest: null,
      attempts: 0,
      verification: null,
      published: false,
      ci: null,
      sequence: 0,
      updatedAt: first.time,
      partial: first.data.sequence > 1,
    };
    for (const e of list) {
      const d = e.data;
      j.sequence = d.sequence;
      j.updatedAt = e.time;
      if (e.type === CLOUD_EVENT_TYPES.attempt) j.attempts++;
      if (d.head) j.head = d.head;
      if (d.pullRequest !== undefined) j.pullRequest = d.pullRequest;
      if (d.reason === "ci-passing") j.ci = "passing";
      if (d.reason === "ci-failing") j.ci = "failing";
      if (!d.to) continue;
      j.state = d.to;
      j.reason = d.reason ?? null;
      j.severity = d.severity;
      if (d.from === "verifying")
        j.verification = d.to === "blocked" || d.to === "failed" ? "failed" : "passed";
      if (d.to === "completed" && d.pullRequest !== undefined && !d.reason) j.published = true;
    }
    jobs.set(jobId, j);
  }
  return jobs;
}

/**
 * Opens a store directory for reading. Files are re-read only when they changed; a reader never
 * writes, so it runs beside the receiver in any process with read access.
 */
export function openStoreReader(
  directory: string,
  options: {
    sources: readonly ReceiverSource[];
    staleAfterSeconds: number;
    now?: () => number;
  },
): StoreReader {
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, { key: string; lines: StoredEvent[] }>();
  const stamp = (file: string): string => {
    try {
      const s = statSync(file);
      return `${s.size}:${s.mtimeMs}:${s.ino}`;
    } catch {
      return "none";
    }
  };
  const linesOf = (id: string): StoredEvent[] => {
    const file = fileOf(directory, id);
    const key = stamp(file);
    const held = cache.get(id);
    if (held && held.key === key) return held.lines;
    const lines = readLines(file);
    cache.set(id, { key, lines });
    return lines;
  };

  return {
    feed(repository) {
      const state = readState(directory);
      const want = repository.toLowerCase();
      const found = Object.entries(state.repositories).find(
        ([, r]) => r.name.toLowerCase() === want,
      );
      if (!found) return null;
      const [repositoryId, entry] = found;
      const allowedSources = options.sources
        .filter((s) => s.repositories.some((r) => r.toLowerCase() === want))
        .map((s) => s.id);
      const lines = () => linesOf(repositoryId);

      const status = (): FeedStatus => {
        const all = lines();
        const beats = readState(directory).heartbeats;
        let last: string | null = null;
        for (const id of allowedSources) {
          const b = beats[id];
          if (b && (!last || b.receivedAt > last)) last = b.receivedAt;
        }
        const age = last ? Math.max(0, Math.round((now() - Date.parse(last)) / 1000)) : null;
        const jobs = summarize(all);
        const byState: Record<string, number> = {};
        for (const j of jobs.values()) {
          const k = j.state ?? "unknown";
          byState[k] = (byState[k] ?? 0) + 1;
        }
        return {
          repository: entry.name,
          repositoryId,
          events: {
            retained: all.length,
            oldestSeq: all[0]?.seq ?? null,
            newestSeq: all.at(-1)?.seq ?? null,
          },
          lastEventReceivedAt: all.at(-1)?.receivedAt ?? null,
          heartbeat: {
            at: last,
            ageSeconds: age,
            staleAfterSeconds: options.staleAfterSeconds,
            state: age === null ? "never" : age > options.staleAfterSeconds ? "stale" : "fresh",
          },
          jobs: { total: jobs.size, byState },
        };
      };

      return {
        status,
        jobs(o = {}) {
          const limit = Math.min(Math.max(o.limit ?? 20, 1), 100);
          const offset = Math.max(o.offset ?? 0, 0);
          const all = [...summarize(lines()).values()]
            .filter((j) => !o.state || j.state === o.state)
            .sort((a, b) =>
              a.updatedAt === b.updatedAt
                ? a.jobId < b.jobId
                  ? -1
                  : 1
                : a.updatedAt < b.updatedAt
                  ? 1
                  : -1,
            );
          const page = all.slice(offset, offset + limit);
          return {
            jobs: page,
            total: all.length,
            nextOffset: offset + limit < all.length ? offset + limit : null,
          };
        },
        job(jobId, o = {}) {
          const all = lines().filter((l) => l.event.data.jobId === jobId);
          const summary = summarize(all).get(jobId);
          if (!summary) return null;
          const limit = Math.min(Math.max(o.limit ?? 50, 1), 100);
          return {
            job: summary,
            events: all.slice(-limit).map(({ seq, receivedAt, event }) => ({
              seq,
              receivedAt,
              event,
            })),
          };
        },
        events(o = {}) {
          const all = lines();
          const limit = Math.min(Math.max(o.limit ?? 50, 1), 200);
          const after = Math.max(o.after ?? 0, 0);
          const oldest = all[0]?.seq ?? null;
          const gap =
            o.after !== undefined && oldest !== null && oldest > after + 1
              ? { from: after + 1, to: oldest - 1 }
              : // Everything after the cursor was dropped and nothing newer kept.
                o.after !== undefined && oldest === null && entry.nextSeq - 1 > after
                ? { from: after + 1, to: entry.nextSeq - 1 }
                : null;
          const types = o.types?.length ? new Set(o.types) : null;
          const out: EventsPage["events"] = [];
          let cursor: number | null = after > 0 ? after : null;
          let more = false;
          for (const l of all) {
            if (l.seq <= after) continue;
            if (out.length >= limit) {
              more = true;
              break;
            }
            cursor = l.seq;
            if (types && !types.has(l.event.type)) continue;
            out.push({ seq: l.seq, receivedAt: l.receivedAt, event: l.event });
          }
          return { events: out, nextCursor: cursor, more, gap };
        },
        version() {
          const beats = readState(directory).heartbeats;
          const latest = allowedSources
            .map((id) => beats[id]?.receivedAt ?? "")
            .sort()
            .at(-1);
          return `${stamp(fileOf(directory, repositoryId))}|${latest ?? ""}`;
        },
      };
    },
  };
}

/** Reads a receiver configuration file: the JSON, checked, with defaults filled. */
export function readReceiverConfig(file: string): ReceiverConfig {
  return ReceiverConfigSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
