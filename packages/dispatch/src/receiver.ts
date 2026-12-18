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
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  CLOUD_EVENT_TYPES,
  type DispatchCloudEvent,
  MIN_WEBHOOK_KEY_BYTES,
  parseDispatchEvent,
  syncDirectory,
  verifyWebhook,
  webhookKey,
  writeAtomic,
} from "./events.ts";
import { INTERVENTION_DETAIL_EVENT_TYPE, parseInterventionDetailEvent } from "./intervention.ts";
import {
  LIFECYCLE_EVENT_TYPE,
  LIFECYCLE_REFUSAL_EVENT_TYPE,
  parseLifecycleEvent,
  parseLifecycleRefusalEvent,
} from "./lifecycle.ts";
import type { JobState } from "./model.ts";

export const RECEIVER_CONFIG_SCHEMA = "comforge-dispatch-receiver/v1";

// --- Configuration ------------------------------------------------------------------------------

const Iso = z.string().datetime({ offset: true });
const RepositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

export const ReceiverSourceSchema = z
  .object({
    /** A short name for this sender (one dispatcher, or one developer's machine). */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    /** The environment variable holding this sender's signing secret. */
    secretEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    /** `owner/name` of each repository this sender may report; at least one. */
    repositories: z.array(RepositoryName).min(1).max(64),
    /**
     * 0.4.0 (issue #175): also accept this sender's lifecycle events
     * (`io.comforge.lifecycle.recorded.v1`), under the same repository scope and identity pins.
     */
    lifecycle: z.boolean().optional(),
    /** Revision 2 (R9): also accept this sender's refused lifecycle actions. */
    lifecycleRefusals: z.boolean().optional(),
    /** Revision 2 (R7): also keep this sender's sealed request details (never opened here). */
    interventionDetail: z.boolean().optional(),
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

export { type ParsedEvent, parseDispatchEvent } from "./events.ts";

// --- The store ---------------------------------------------------------------------------------

export const STORE_SCHEMA = "comforge-dispatch-store/v1";

/** One stored event: the receiver's own order (`seq`, per repository), when and from whom. */
export interface StoredEvent {
  seq: number;
  receivedAt: string;
  source: string;
  event: DispatchCloudEvent;
}

interface RepositoryEntry {
  name: string;
  /** Pinned on first sight: a later event naming this repository with another id is refused. */
  repositoryId: string;
  /** The next `seq` to assign: never reused, even after retention dropped everything. */
  nextSeq: number;
}

interface StoreState {
  schema: typeof STORE_SCHEMA;
  /** By repository key (a digest of the lowercased `owner/name`): never by GitHub id. */
  repositories: Record<string, RepositoryEntry>;
  /** Per sender: the dispatcher's time of its last sign of life, and when it arrived here. */
  heartbeats: Record<string, { at: string; receivedAt: string }>;
}

const Key = z.string().regex(/^[0-9a-f]{32}$/);
const StoreStateFile = z
  .object({
    schema: z.literal(STORE_SCHEMA),
    repositories: z.record(
      Key,
      z.object({
        name: RepositoryName,
        repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
        nextSeq: z.number().int().min(1),
      }),
    ),
    heartbeats: z.record(
      z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
      z.object({ at: Iso, receivedAt: Iso }),
    ),
  })
  .strict();

const STATE_FILE = "state.json";
const LOCK_FILE = "writer.lock";
/** A repository's file: keyed by its name, so no sender can claim another tenant's file by id. */
export const repositoryKey = (name: string) =>
  createHash("sha256").update(name.toLowerCase()).digest("hex").slice(0, 32);
const fileOf = (dir: string, key: string) => path.join(dir, "repositories", `${key}.jsonl`);
const empty = (): StoreState => ({ schema: STORE_SCHEMA, repositories: {}, heartbeats: {} });

/**
 * The store's state. Absent: empty. Present but unreadable: the writer refuses to start (it would
 * reuse sequence numbers and forget identities); a reader treats it as empty.
 */
function readState(dir: string, strict: boolean): StoreState {
  let text: string;
  try {
    text = readFileSync(path.join(dir, STATE_FILE), "utf8");
  } catch {
    return empty();
  }
  try {
    const r = StoreStateFile.safeParse(JSON.parse(text));
    if (r.success) return r.data as StoreState;
  } catch {
    // not JSON
  }
  if (strict)
    throw new Error(
      `the store's ${STATE_FILE} in ${dir} is damaged; restore it from a backup or move the store aside`,
    );
  return empty();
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

/** Cuts a file back to its last complete line: what a crash mid-append leaves is removed. */
function repairTail(file: string): void {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return;
  }
  if (size === 0) return;
  const text = readFileSync(file);
  const end = text.lastIndexOf(0x0a) + 1;
  if (end === size) return;
  truncateSync(file, end);
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
};

/**
 * Takes the store's single-writer lock, or throws when a live process holds it. A stale lock
 * (its process is gone, or it is empty and older than 30 s) is moved aside under a unique name
 * and checked again there, so two starters cannot both take it over.
 */
function lockWriter(dir: string): () => void {
  const file = path.join(dir, LOCK_FILE);
  const holderOf = (f: string): number => {
    try {
      return Number(readFileSync(f, "utf8"));
    } catch {
      return Number.NaN;
    }
  };
  const stale = (f: string): boolean => {
    const holder = holderOf(f);
    if (Number.isInteger(holder) && holder > 0) return !alive(holder);
    try {
      return Date.now() - statSync(f).mtimeMs > 30_000;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 3; i++) {
    try {
      const fd = openSync(
        file,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
        0o600,
      );
      writeSync(fd, String(process.pid));
      fsyncSync(fd);
      closeSync(fd);
      return () => {
        try {
          if (holderOf(file) === process.pid) unlinkSync(file);
        } catch {
          // already gone
        }
      };
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
      if (!stale(file))
        throw new Error(`the store ${dir} has a writer already (process ${holderOf(file)})`);
      const aside = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
      try {
        renameSync(file, aside);
      } catch {
        continue; // someone else moved it first
      }
      // What was moved may be a lock another starter took meanwhile: then it is theirs.
      if (!stale(aside)) {
        try {
          linkSync(aside, file);
        } catch {
          // a third lock exists now; ours is lost either way
        }
        unlinkSync(aside);
        throw new Error(`the store ${dir} has a writer already (process ${holderOf(file)})`);
      }
      unlinkSync(aside);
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
 * to disk before `append` returns; a failed write is cut back out. Ids are deduplicated within
 * retention, and for `replayWindowMs` (default 20 minutes, longer than a delivery's timestamp
 * tolerance) after retention dropped them, so a captured delivery cannot be stored twice.
 * Retention is applied when the store opens, when an event or heartbeat arrives, and in
 * batches: a repository holds at most a tenth more than `maxEventsPerRepository` between trims.
 */
export function openEventStore(
  directory: string,
  retention: RetentionPolicy,
  options: { replayWindowMs?: number; now?: () => number } = {},
): EventStoreWriter {
  mkdirSync(path.join(directory, "repositories"), { recursive: true, mode: 0o700 });
  const unlock = lockWriter(directory);
  const now = options.now ?? (() => Date.now());
  const replayWindowMs = options.replayWindowMs ?? 20 * 60_000;
  let state: StoreState;
  try {
    state = readState(directory, true);
  } catch (e) {
    unlock();
    throw e;
  }
  const ids = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  const oldest = new Map<string, number>();
  /** Ids retention dropped recently, with their receipt time. */
  const dropped = new Map<string, Map<string, number>>();
  const saveState = () => writeAtomic(directory, STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);

  // Recover from the files themselves: the state may lag them (a crash after an append).
  for (const f of readdirSync(path.join(directory, "repositories"))) {
    const m = /^([0-9a-f]{32})\.jsonl$/.exec(f);
    if (!m) continue;
    const key = m[1] as string;
    const file = fileOf(directory, key);
    repairTail(file);
    const lines = readLines(file);
    const last = lines.at(-1);
    let entry = state.repositories[key];
    if (!entry && last)
      entry = state.repositories[key] = {
        name: last.event.data.repository,
        repositoryId: last.event.data.repositoryId,
        nextSeq: last.seq + 1,
      };
    if (!entry) continue;
    if (last && last.seq >= entry.nextSeq) entry.nextSeq = last.seq + 1;
    ids.set(key, new Set(lines.map((l) => l.event.id)));
    counts.set(key, lines.length);
    if (lines[0]) oldest.set(key, Date.parse(lines[0].receivedAt));
  }
  saveState();

  const trim = (key: string, nowMs: number) => {
    const file = fileOf(directory, key);
    const cutoff = nowMs - retention.maxAgeDays * 86_400_000;
    const lines = readLines(file);
    const kept = lines
      .filter((l) => Date.parse(l.receivedAt) >= cutoff)
      .slice(-retention.maxEventsPerRepository);
    const keptIds = new Set(kept.map((l) => l.event.id));
    const recent = dropped.get(key) ?? new Map<string, number>();
    for (const l of lines) {
      const at = Date.parse(l.receivedAt);
      if (!keptIds.has(l.event.id) && at >= nowMs - replayWindowMs) recent.set(l.event.id, at);
    }
    for (const [id, at] of recent) if (at < nowMs - replayWindowMs) recent.delete(id);
    dropped.set(key, recent);
    writeAtomic(
      path.dirname(file),
      path.basename(file),
      kept.map((l) => `${JSON.stringify(l)}\n`).join(""),
    );
    ids.set(key, keptIds);
    counts.set(key, kept.length);
    if (kept[0]) oldest.set(key, Date.parse(kept[0].receivedAt));
    else oldest.delete(key);
    saveState();
  };
  const ageDue = (nowMs: number) => {
    const cutoff = nowMs - retention.maxAgeDays * 86_400_000;
    for (const [key, at] of oldest) if (at < cutoff) trim(key, nowMs);
  };
  ageDue(now());

  return {
    append(source, event, receivedAt) {
      const name = event.data.repository;
      const id = event.data.repositoryId;
      const key = repositoryKey(name);
      const entry = state.repositories[key];
      if (entry && entry.repositoryId !== id) return { outcome: "identity-mismatch" };
      if (!entry) {
        state.repositories[key] = { name, repositoryId: id, nextSeq: 1 };
        ids.set(key, new Set());
        counts.set(key, 0);
        saveState();
      }
      const seen = ids.get(key) as Set<string>;
      if (seen.has(event.id) || dropped.get(key)?.has(event.id)) return { outcome: "duplicate" };
      const repo = state.repositories[key] as RepositoryEntry;
      const seq = repo.nextSeq;
      const file = fileOf(directory, key);
      const line = Buffer.from(
        `${JSON.stringify({ seq, receivedAt, source, event } satisfies StoredEvent)}\n`,
      );
      const fd = openSync(
        file,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | fsConstants.O_NOFOLLOW,
        0o600,
      );
      const before = fstatSync(fd).size;
      try {
        const written = writeSync(fd, line);
        if (written !== line.length) throw new Error("short write");
        fsyncSync(fd);
      } catch (e) {
        // Nothing half-written stays behind to swallow the next line.
        try {
          ftruncateSync(fd, before);
        } catch {
          // the tail is repaired when the store next opens
        }
        throw e;
      } finally {
        closeSync(fd);
      }
      if (before === 0) syncDirectory(path.dirname(file));
      repo.nextSeq = seq + 1;
      seen.add(event.id);
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (!oldest.has(key)) oldest.set(key, Date.parse(receivedAt));
      const nowMs = Date.parse(receivedAt);
      // Trim in batches (a tenth over the bound), so a busy repository is not rewritten per event.
      if (count > retention.maxEventsPerRepository * 1.1) trim(key, nowMs);
      else ageDue(nowMs);
      return { outcome: "stored", seq };
    },
    heartbeat(source, at, receivedAt) {
      // Ordered by this receiver's clock only: a sender's clock may differ from ours.
      const prev = state.heartbeats[source];
      if (prev && prev.receivedAt >= receivedAt) return;
      state.heartbeats[source] = { at, receivedAt };
      saveState();
      ageDue(Date.parse(receivedAt));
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
  /** Declared senders that can verify nothing: their secret is missing or under 16 bytes. */
  readonly unusableSources: readonly string[];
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
  const declared = config.sources.map((s) => ({ ...s, secret: input.env[s.secretEnv] ?? "" }));
  const usable = (s: { secret: string }) =>
    s.secret !== "" && webhookKey(s.secret).length >= MIN_WEBHOOK_KEY_BYTES;
  const sources = declared.filter(usable);
  const unusableSources = declared.filter((s) => !usable(s)).map((s) => s.id);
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
        const bytes = await readBounded(request, MAX_DELIVERY_BYTES);
        if (!bytes) return refuse(413, "too-large");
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
        // A lifecycle event, only from a sender declared for them; checked by its own contract.
        const typeOf = (() => {
          try {
            return (JSON.parse(body) as { type?: unknown }).type;
          } catch {
            return undefined;
          }
        })();
        const lifecycleType = typeOf === LIFECYCLE_EVENT_TYPE;
        let event: DispatchCloudEvent;
        let kind: "job" | "heartbeat" | "lifecycle";
        if (typeOf === INTERVENTION_DETAIL_EVENT_TYPE) {
          if (!sender.interventionDetail) return refuse(422, "invalid:type");
          const l = parseInterventionDetailEvent(JSON.parse(body));
          if (!l.ok) return refuse(422, `invalid:${l.field}`);
          event = l.event as unknown as DispatchCloudEvent;
          kind = "lifecycle";
        } else if (typeOf === LIFECYCLE_REFUSAL_EVENT_TYPE) {
          if (!sender.lifecycleRefusals) return refuse(422, "invalid:type");
          const l = parseLifecycleRefusalEvent(JSON.parse(body));
          if (!l.ok) return refuse(422, `invalid:${l.field}`);
          event = l.event as unknown as DispatchCloudEvent;
          kind = "lifecycle";
        } else if (lifecycleType) {
          if (!sender.lifecycle) return refuse(422, "invalid:type");
          const l = parseLifecycleEvent(JSON.parse(body));
          if (!l.ok) return refuse(422, `invalid:${l.field}`);
          event = l.event as unknown as DispatchCloudEvent;
          kind = "lifecycle";
        } else {
          const parsed = parseDispatchEvent(body);
          if (!parsed.ok) return refuse(422, `invalid:${parsed.field}`);
          event = parsed.value.event;
          kind = parsed.value.kind;
        }
        if (request.headers.get("webhook-id") !== event.id) return refuse(422, "id-mismatch");
        const receivedAt = new Date(now()).toISOString();
        if (kind === "heartbeat") {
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
    unusableSources,
    stats: () => ({ ...stats, rejected: { ...stats.rejected } }),
    close: () => input.store.close(),
  };
}

/** A request body up to `max` bytes, or null past it: never more than that is read. */
async function readBounded(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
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

export const FEED_SCHEMA = "comforge-dispatch-feed/v1";

export interface FeedStatus {
  schema: typeof FEED_SCHEMA;
  repository: string;
  /** Null until the first event for it arrived (a declared repository with only heartbeats). */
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
  /**
   * Set when `after` is past every sequence this store assigned (the store was replaced): start
   * again without a cursor, or from `newestSeq`.
   */
  ahead: { newestSeq: number } | null;
}

/** Read-only access to one repository's view: what an MCP server or a dashboard is given. */
export interface RepositoryFeed {
  status(): FeedStatus;
  /** `state` is a job state; any other value matches nothing (it is the MCP tool's input). */
  jobs(options?: { state?: string; offset?: number; limit?: number }): {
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
  /**
   * 0.4.0 (issue #175): the newest events first, for a person reading what just happened. It
   * never changes `events`' oldest-first cursor: `resumeAfter` is the `after` a replay continues
   * from (the newest sequence retained), null when nothing was retained.
   */
  tail?(options?: { limit?: number; types?: readonly string[] }): {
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

function summarize(events: readonly StoredEvent[]): Map<string, JobSummary> {
  // Arrival order is not journal order (at-least-once, lookback): each job folds by sequence.
  const byJob = new Map<string, DispatchCloudEvent[]>();
  for (const { event } of events) {
    // Lifecycle events are an initiative's, never a job's: not folded into a job. Nor is a sealed
    // request detail (its own query), nor a refused lifecycle action.
    if (
      (event.type as string) === LIFECYCLE_EVENT_TYPE ||
      (event.type as string) === LIFECYCLE_REFUSAL_EVENT_TYPE ||
      (event.type as string) === INTERVENTION_DETAIL_EVENT_TYPE
    )
      continue;
    const list = byJob.get(event.data.jobId) ?? [];
    list.push(event);
    byJob.set(event.data.jobId, list);
  }
  const jobs = new Map<string, JobSummary>();
  for (const [jobId, list] of byJob) {
    const launched = new Set<string>();
    const notStarted = new Set<string>();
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
      launches: 0,
      grants: [],
      intervention: null,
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
      if (e.type === CLOUD_EVENT_TYPES.attempt) {
        j.attempts++;
        if (d.attemptId) {
          // 0.4.0 (revision, R2): an attempt whose spawn failed reports `started: false`; it
          // spent no launch, so it is not one, whichever of its two events arrives first.
          if (d.detail?.started === false) notStarted.add(d.attemptId);
          else launched.add(d.attemptId);
        }
        j.launches = [...launched].filter((a) => !notStarted.has(a)).length;
      }
      // Grant receipts: the identifiers the dispatcher's events carry, nothing else.
      const grantId =
        e.type === CLOUD_EVENT_TYPES.authorized
          ? d.detail?.authorizationId
          : e.type === CLOUD_EVENT_TYPES.note
            ? d.detail?.grant
            : undefined;
      if (typeof grantId === "string") {
        const outcome: JobSummary["grants"][number]["outcome"] | null =
          e.type === CLOUD_EVENT_TYPES.authorized
            ? "applied"
            : d.detail?.outcome === "refused"
              ? "refused"
              : d.detail?.outcome === "deferred"
                ? "deferred"
                : null;
        if (outcome)
          j.grants = [
            ...j.grants.filter((g) => !(g.authorizationId === grantId && g.outcome === outcome)),
            {
              authorizationId: grantId,
              outcome,
              reason: typeof d.detail?.reason === "string" ? d.detail.reason : null,
            },
          ].slice(-10);
      }
      if (
        e.type === CLOUD_EVENT_TYPES.note &&
        typeof d.detail?.intervention === "string" &&
        typeof d.detail.state === "string"
      )
        j.intervention = {
          requestId: d.detail.intervention,
          kind:
            typeof d.detail.kind === "string"
              ? d.detail.kind
              : j.intervention?.requestId === d.detail.intervention
                ? j.intervention.kind
                : null,
          state: d.detail.state,
          head:
            typeof d.detail.head === "string" && /^[0-9a-f]{40}$/.test(d.detail.head)
              ? d.detail.head
              : j.intervention?.requestId === d.detail.intervention
                ? j.intervention.head
                : null,
        };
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
      // Completed with a pull request: published, whether directly or after a recovery
      // (`recovered`); a completion that left delivery to the owner has none.
      if (
        d.to === "completed" &&
        d.pullRequest !== undefined &&
        d.reason !== "delivery-not-authorized"
      )
        j.published = true;
    }
    jobs.set(jobId, j);
  }
  return jobs;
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
  repository(name: string): { name: string; repositoryId: string | null; nextSeq: number } | null;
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
export function openStoreReader(
  directory: string,
  options: {
    sources: readonly ReceiverSource[];
    staleAfterSeconds: number;
    now?: () => number;
  },
): StoreReader {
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
  return createFeedReader(
    {
      repository(name) {
        const entry = readState(directory, false).repositories[repositoryKey(name)];
        return entry
          ? { name: entry.name, repositoryId: entry.repositoryId, nextSeq: entry.nextSeq }
          : null;
      },
      events: (name) => linesOf(repositoryKey(name)),
      lastHeartbeat(sources) {
        const beats = readState(directory, false).heartbeats;
        let last: string | null = null;
        for (const id of sources) {
          const b = beats[id];
          if (b && (!last || b.receivedAt > last)) last = b.receivedAt;
        }
        return last;
      },
      stamp: (name) => stamp(fileOf(directory, repositoryKey(name))),
    },
    options,
  );
}

/**
 * A reader over any store's read side: each repository's status, job summaries, one job and its
 * events, and its event pages with retention gaps and replaced-store cursors. The same answers
 * `openStoreReader` gives over the file store, for the same events.
 */
export function createFeedReader(
  port: FeedStorePort,
  options: {
    sources: readonly ReceiverSource[];
    staleAfterSeconds: number;
    now?: () => number;
  },
): StoreReader {
  const now = options.now ?? (() => Date.now());
  return {
    feed(repository) {
      const want = repository.toLowerCase();
      const allowedSources = options.sources
        .filter((s) => s.repositories.some((r) => r.toLowerCase() === want))
        .map((s) => s.id);
      // A repository a sender is declared for has a feed from the start, events or not: an
      // idle dispatcher is seen by its heartbeat, never mistaken for one not configured.
      const declared = options.sources
        .flatMap((s) => s.repositories)
        .find((r) => r.toLowerCase() === want);
      const known = () => port.repository(want);
      if (!known() && !declared) return null;
      const entryNow = () =>
        known() ?? { name: declared as string, repositoryId: null, nextSeq: 1 };
      const lines = () => port.events(want);
      const freshness = (): {
        last: string | null;
        age: number | null;
        state: FeedStatus["heartbeat"]["state"];
      } => {
        const last = port.lastHeartbeat(allowedSources);
        const age = last ? Math.max(0, Math.round((now() - Date.parse(last)) / 1000)) : null;
        return {
          last,
          age,
          state: age === null ? "never" : age > options.staleAfterSeconds ? "stale" : "fresh",
        };
      };

      const status = (): FeedStatus => {
        const all = lines();
        const entry = entryNow();
        const { last, age, state } = freshness();
        const jobs = summarize(all);
        const byState: Record<string, number> = {};
        for (const j of jobs.values()) {
          const k = j.state ?? "unknown";
          byState[k] = (byState[k] ?? 0) + 1;
        }
        return {
          schema: FEED_SCHEMA,
          repository: entry.name,
          repositoryId: entry.repositoryId,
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
            state,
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
          // The recorded next sequence may lag what was stored (the file store's state file is
          // rewritten only on a new repository or a trim): the newest retained event bounds it.
          const newest = Math.max(entryNow().nextSeq - 1, all.at(-1)?.seq ?? 0);
          const gap =
            o.after !== undefined && oldest !== null && oldest > after + 1
              ? { from: after + 1, to: oldest - 1 }
              : // Everything after the cursor was dropped and nothing newer kept.
                o.after !== undefined && oldest === null && newest > after
                ? { from: after + 1, to: newest }
                : null;
          // A cursor past anything this store ever assigned: not this store's (it was replaced).
          if (o.after !== undefined && after > newest)
            return {
              events: [],
              nextCursor: newest > 0 ? newest : null,
              more: false,
              gap: null,
              ahead: { newestSeq: newest },
            };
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
          return { events: out, nextCursor: cursor, more, gap, ahead: null };
        },
        interventionDetail(jobId) {
          const all = lines();
          // The job's own dispatcher: the source of its journal events. Only its details count,
          // so another source scoped to the repository cannot plant one (review of revision 2).
          const owner = all.find(
            (l) =>
              (l.event.type as string) !== INTERVENTION_DETAIL_EVENT_TYPE &&
              (l.event.type as string) !== LIFECYCLE_EVENT_TYPE &&
              (l.event.type as string) !== LIFECYCLE_REFUSAL_EVENT_TYPE &&
              l.event.data?.jobId === jobId,
          )?.source;
          if (!owner) return { state: "missing" as const, requestId: null, event: null };
          // The request its own events say is current, and its state.
          let current: { requestId: string; state: string } | null = null;
          for (const l of all) {
            if (l.source !== owner || l.event.data?.jobId !== jobId) continue;
            const det = l.event.data.detail as
              | { intervention?: unknown; state?: unknown }
              | undefined;
            if (typeof det?.intervention === "string" && typeof det.state === "string")
              current = { requestId: det.intervention, state: det.state };
          }
          if (current && current.state !== "pending")
            return {
              state: current.state === "answered" ? ("answered" as const) : ("expired" as const),
              requestId: current.requestId,
              event: null,
            };
          let newest: StoredEvent | null = null;
          for (const l of all)
            if (
              l.source === owner &&
              (l.event.type as string) === INTERVENTION_DETAIL_EVENT_TYPE &&
              l.event.data.jobId === jobId &&
              (!current ||
                (l.event.data as unknown as { requestId: string }).requestId === current.requestId)
            )
              newest = l;
          if (!newest)
            return {
              state: "missing" as const,
              requestId: current?.requestId ?? null,
              event: null,
            };
          const d = newest.event.data as unknown as { requestId: string; expiresAt: string };
          return {
            state: Date.parse(d.expiresAt) <= now() ? ("expired" as const) : ("available" as const),
            requestId: d.requestId,
            event: newest.event,
          };
        },
        tail(o = {}) {
          const all = lines();
          const limit = Math.min(Math.max(o.limit ?? 20, 1), 200);
          const types = o.types?.length ? new Set(o.types) : null;
          const out: EventsPage["events"] = [];
          for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
            const l = all[i] as StoredEvent;
            if (types && !types.has(l.event.type)) continue;
            out.push({ seq: l.seq, receivedAt: l.receivedAt, event: l.event });
          }
          return { events: out, resumeAfter: all.at(-1)?.seq ?? null };
        },
        version() {
          // The freshness is part of it: a dispatcher going quiet changes the status by itself.
          const f = freshness();
          return `${port.stamp(want)}|${f.last ?? ""}|${f.state}`;
        },
      };
    },
  };
}

/** Reads a receiver configuration file: the JSON, checked, with defaults filled. */
export function readReceiverConfig(file: string): ReceiverConfig {
  return ReceiverConfigSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
