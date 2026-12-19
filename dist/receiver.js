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
import { closeSync, constants as fsConstants, fstatSync, fsyncSync, ftruncateSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, truncateSync, unlinkSync, writeSync, } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CLOUD_EVENT_TYPES, MIN_WEBHOOK_KEY_BYTES, parseDispatchEvent, syncDirectory, verifyWebhook, webhookKey, writeAtomic, } from "./events.js";
import { INTERVENTION_DETAIL_EVENT_TYPE, parseInterventionDetailEvent } from "./intervention.js";
import { LIFECYCLE_EVENT_TYPE, LIFECYCLE_REFUSAL_EVENT_TYPE, parseLifecycleEvent, parseLifecycleRefusalEvent, } from "./lifecycle.js";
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
    const ids = new Set();
    const envs = new Set();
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
/** The largest delivery body accepted, in bytes. */
export const MAX_DELIVERY_BYTES = 16_384;
export { parseDispatchEvent } from "./events.js";
// --- The store ---------------------------------------------------------------------------------
export const STORE_SCHEMA = "comforge-dispatch-store/v1";
const Key = z.string().regex(/^[0-9a-f]{32}$/);
const StoreStateFile = z
    .object({
    schema: z.literal(STORE_SCHEMA),
    repositories: z.record(Key, z.object({
        name: RepositoryName,
        repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
        nextSeq: z.number().int().min(1),
    })),
    heartbeats: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), z.object({ at: Iso, receivedAt: Iso })),
})
    .strict();
const STATE_FILE = "state.json";
const LOCK_FILE = "writer.lock";
/** A repository's file: keyed by its name, so no sender can claim another tenant's file by id. */
export const repositoryKey = (name) => createHash("sha256").update(name.toLowerCase()).digest("hex").slice(0, 32);
const fileOf = (dir, key) => path.join(dir, "repositories", `${key}.jsonl`);
const empty = () => ({ schema: STORE_SCHEMA, repositories: {}, heartbeats: {} });
/**
 * The store's state. Absent: empty. Present but unreadable: the writer refuses to start (it would
 * reuse sequence numbers and forget identities); a reader treats it as empty.
 */
function readState(dir, strict) {
    let text;
    try {
        text = readFileSync(path.join(dir, STATE_FILE), "utf8");
    }
    catch {
        return empty();
    }
    try {
        const r = StoreStateFile.safeParse(JSON.parse(text));
        if (r.success)
            return r.data;
    }
    catch {
        // not JSON
    }
    if (strict)
        throw new Error(`the store's ${STATE_FILE} in ${dir} is damaged; restore it from a backup or move the store aside`);
    return empty();
}
/** A repository's stored events, oldest first; a torn last line (a write in progress) is skipped. */
function readLines(file) {
    let text;
    try {
        text = readFileSync(file, "utf8");
    }
    catch {
        return [];
    }
    const out = [];
    for (const line of text.split("\n")) {
        if (!line)
            continue;
        try {
            const v = JSON.parse(line);
            if (typeof v?.seq === "number" && v.event && typeof v.event.id === "string")
                out.push(v);
        }
        catch {
            // a partial line: the writer has not finished it
        }
    }
    return out;
}
/** Cuts a file back to its last complete line: what a crash mid-append leaves is removed. */
function repairTail(file) {
    let size;
    try {
        size = statSync(file).size;
    }
    catch {
        return;
    }
    if (size === 0)
        return;
    const text = readFileSync(file);
    const end = text.lastIndexOf(0x0a) + 1;
    if (end === size)
        return;
    truncateSync(file, end);
}
const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        return e.code === "EPERM";
    }
};
/**
 * Takes the store's single-writer lock, or throws when a live process holds it. A stale lock
 * (its process is gone, or it is empty and older than 30 s) is moved aside under a unique name
 * and checked again there, so two starters cannot both take it over.
 */
function lockWriter(dir) {
    const file = path.join(dir, LOCK_FILE);
    const holderOf = (f) => {
        try {
            return Number(readFileSync(f, "utf8"));
        }
        catch {
            return Number.NaN;
        }
    };
    const stale = (f) => {
        const holder = holderOf(f);
        if (Number.isInteger(holder) && holder > 0)
            return !alive(holder);
        try {
            return Date.now() - statSync(f).mtimeMs > 30_000;
        }
        catch {
            return false;
        }
    };
    for (let i = 0; i < 3; i++) {
        try {
            const fd = openSync(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
            writeSync(fd, String(process.pid));
            fsyncSync(fd);
            closeSync(fd);
            return () => {
                try {
                    if (holderOf(file) === process.pid)
                        unlinkSync(file);
                }
                catch {
                    // already gone
                }
            };
        }
        catch (e) {
            if (e.code !== "EEXIST")
                throw e;
            if (!stale(file))
                throw new Error(`the store ${dir} has a writer already (process ${holderOf(file)})`);
            const aside = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
            try {
                renameSync(file, aside);
            }
            catch {
                continue; // someone else moved it first
            }
            // What was moved may be a lock another starter took meanwhile: then it is theirs.
            if (!stale(aside)) {
                try {
                    linkSync(aside, file);
                }
                catch {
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
/**
 * Opens a store directory for writing (mode 700, files 600). Each event is appended and synced
 * to disk before `append` returns; a failed write is cut back out. Ids are deduplicated within
 * retention, and for `replayWindowMs` (default 20 minutes, longer than a delivery's timestamp
 * tolerance) after retention dropped them, so a captured delivery cannot be stored twice.
 * Retention is applied when the store opens, when an event or heartbeat arrives, and in
 * batches: a repository holds at most a tenth more than `maxEventsPerRepository` between trims.
 */
export function openEventStore(directory, retention, options = {}) {
    mkdirSync(path.join(directory, "repositories"), { recursive: true, mode: 0o700 });
    const unlock = lockWriter(directory);
    const now = options.now ?? (() => Date.now());
    const replayWindowMs = options.replayWindowMs ?? 20 * 60_000;
    let state;
    try {
        state = readState(directory, true);
    }
    catch (e) {
        unlock();
        throw e;
    }
    const ids = new Map();
    const counts = new Map();
    const oldest = new Map();
    /** Ids retention dropped recently, with their receipt time. */
    const dropped = new Map();
    const saveState = () => writeAtomic(directory, STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
    // Recover from the files themselves: the state may lag them (a crash after an append).
    for (const f of readdirSync(path.join(directory, "repositories"))) {
        const m = /^([0-9a-f]{32})\.jsonl$/.exec(f);
        if (!m)
            continue;
        const key = m[1];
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
        if (!entry)
            continue;
        if (last && last.seq >= entry.nextSeq)
            entry.nextSeq = last.seq + 1;
        ids.set(key, new Set(lines.map((l) => l.event.id)));
        counts.set(key, lines.length);
        if (lines[0])
            oldest.set(key, Date.parse(lines[0].receivedAt));
    }
    saveState();
    const trim = (key, nowMs) => {
        const file = fileOf(directory, key);
        const cutoff = nowMs - retention.maxAgeDays * 86_400_000;
        const lines = readLines(file);
        const kept = lines
            .filter((l) => Date.parse(l.receivedAt) >= cutoff)
            .slice(-retention.maxEventsPerRepository);
        const keptIds = new Set(kept.map((l) => l.event.id));
        const recent = dropped.get(key) ?? new Map();
        for (const l of lines) {
            const at = Date.parse(l.receivedAt);
            if (!keptIds.has(l.event.id) && at >= nowMs - replayWindowMs)
                recent.set(l.event.id, at);
        }
        for (const [id, at] of recent)
            if (at < nowMs - replayWindowMs)
                recent.delete(id);
        dropped.set(key, recent);
        writeAtomic(path.dirname(file), path.basename(file), kept.map((l) => `${JSON.stringify(l)}\n`).join(""));
        ids.set(key, keptIds);
        counts.set(key, kept.length);
        if (kept[0])
            oldest.set(key, Date.parse(kept[0].receivedAt));
        else
            oldest.delete(key);
        saveState();
    };
    const ageDue = (nowMs) => {
        const cutoff = nowMs - retention.maxAgeDays * 86_400_000;
        for (const [key, at] of oldest)
            if (at < cutoff)
                trim(key, nowMs);
    };
    ageDue(now());
    return {
        append(source, event, receivedAt) {
            const name = event.data.repository;
            const id = event.data.repositoryId;
            const key = repositoryKey(name);
            const entry = state.repositories[key];
            if (entry && entry.repositoryId !== id)
                return { outcome: "identity-mismatch" };
            if (!entry) {
                state.repositories[key] = { name, repositoryId: id, nextSeq: 1 };
                ids.set(key, new Set());
                counts.set(key, 0);
                saveState();
            }
            const seen = ids.get(key);
            if (seen.has(event.id) || dropped.get(key)?.has(event.id))
                return { outcome: "duplicate" };
            const repo = state.repositories[key];
            const seq = repo.nextSeq;
            const file = fileOf(directory, key);
            const line = Buffer.from(`${JSON.stringify({ seq, receivedAt, source, event })}\n`);
            const fd = openSync(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | fsConstants.O_NOFOLLOW, 0o600);
            const before = fstatSync(fd).size;
            try {
                const written = writeSync(fd, line);
                if (written !== line.length)
                    throw new Error("short write");
                fsyncSync(fd);
            }
            catch (e) {
                // Nothing half-written stays behind to swallow the next line.
                try {
                    ftruncateSync(fd, before);
                }
                catch {
                    // the tail is repaired when the store next opens
                }
                throw e;
            }
            finally {
                closeSync(fd);
            }
            if (before === 0)
                syncDirectory(path.dirname(file));
            repo.nextSeq = seq + 1;
            seen.add(event.id);
            const count = (counts.get(key) ?? 0) + 1;
            counts.set(key, count);
            if (!oldest.has(key))
                oldest.set(key, Date.parse(receivedAt));
            const nowMs = Date.parse(receivedAt);
            // Trim in batches (a tenth over the bound), so a busy repository is not rewritten per event.
            if (count > retention.maxEventsPerRepository * 1.1)
                trim(key, nowMs);
            else
                ageDue(nowMs);
            return { outcome: "stored", seq };
        },
        heartbeat(source, at, receivedAt) {
            // Ordered by this receiver's clock only: a sender's clock may differ from ours.
            const prev = state.heartbeats[source];
            if (prev && prev.receivedAt >= receivedAt)
                return;
            state.heartbeats[source] = { at, receivedAt };
            saveState();
            ageDue(Date.parse(receivedAt));
        },
        close() {
            unlock();
        },
    };
}
/**
 * A webhook receiver over a store. `env` supplies each source's secret; a source whose secret
 * is missing or shorter than 16 bytes accepts nothing.
 */
export function createDispatchReceiver(input) {
    const config = ReceiverConfigSchema.parse(input.config);
    const now = input.now ?? (() => Date.now());
    const stats = {
        requests: 0,
        stored: 0,
        duplicates: 0,
        heartbeats: 0,
        rejected: {},
    };
    const declared = config.sources.map((s) => ({ ...s, secret: input.env[s.secretEnv] ?? "" }));
    const usable = (s) => s.secret !== "" && webhookKey(s.secret).length >= MIN_WEBHOOK_KEY_BYTES;
    const sources = declared.filter(usable);
    const unusableSources = declared.filter((s) => !usable(s)).map((s) => s.id);
    const refuse = (status, reason) => {
        stats.rejected[reason] = (stats.rejected[reason] ?? 0) + 1;
        return new Response(JSON.stringify({ error: reason }), {
            status,
            headers: { "content-type": "application/json" },
        });
    };
    const ok = (body) => new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
    });
    return {
        async handle(request) {
            stats.requests++;
            try {
                if (request.method !== "POST")
                    return refuse(405, "method");
                const declared = Number(request.headers.get("content-length") ?? "0");
                if (declared > MAX_DELIVERY_BYTES)
                    return refuse(413, "too-large");
                const bytes = await readBounded(request, MAX_DELIVERY_BYTES);
                if (!bytes)
                    return refuse(413, "too-large");
                const body = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
                // The sender is whichever declared source's secret verifies the signature.
                let sender = null;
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
                    if (v.reason === "stale")
                        stale = true;
                    if (v.reason === "missing-headers")
                        return refuse(400, "missing-headers");
                }
                if (!sender)
                    return refuse(401, stale ? "stale" : "bad-signature");
                // A lifecycle event, only from a sender declared for them; checked by its own contract.
                const typeOf = (() => {
                    try {
                        return JSON.parse(body).type;
                    }
                    catch {
                        return undefined;
                    }
                })();
                const lifecycleType = typeOf === LIFECYCLE_EVENT_TYPE;
                let event;
                let kind;
                if (typeOf === INTERVENTION_DETAIL_EVENT_TYPE) {
                    if (!sender.interventionDetail)
                        return refuse(422, "invalid:type");
                    const l = parseInterventionDetailEvent(JSON.parse(body));
                    if (!l.ok)
                        return refuse(422, `invalid:${l.field}`);
                    event = l.event;
                    kind = "lifecycle";
                }
                else if (typeOf === LIFECYCLE_REFUSAL_EVENT_TYPE) {
                    if (!sender.lifecycleRefusals)
                        return refuse(422, "invalid:type");
                    const l = parseLifecycleRefusalEvent(JSON.parse(body));
                    if (!l.ok)
                        return refuse(422, `invalid:${l.field}`);
                    event = l.event;
                    kind = "lifecycle";
                }
                else if (lifecycleType) {
                    if (!sender.lifecycle)
                        return refuse(422, "invalid:type");
                    const l = parseLifecycleEvent(JSON.parse(body));
                    if (!l.ok)
                        return refuse(422, `invalid:${l.field}`);
                    event = l.event;
                    kind = "lifecycle";
                }
                else {
                    const parsed = parseDispatchEvent(body);
                    if (!parsed.ok)
                        return refuse(422, `invalid:${parsed.field}`);
                    event = parsed.value.event;
                    kind = parsed.value.kind;
                }
                if (request.headers.get("webhook-id") !== event.id)
                    return refuse(422, "id-mismatch");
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
                if (r.outcome === "identity-mismatch")
                    return refuse(409, "identity-mismatch");
                // Delivery counts as a sign of life too.
                input.store.heartbeat(sender.id, receivedAt, receivedAt);
                if (r.outcome === "duplicate") {
                    stats.duplicates++;
                    return ok({ accepted: "duplicate" });
                }
                stats.stored++;
                return ok({ accepted: "stored", seq: r.seq });
            }
            catch (e) {
                return refuse(500, e instanceof Error ? `internal:${e.name}` : "internal");
            }
        },
        unusableSources,
        stats: () => ({ ...stats, rejected: { ...stats.rejected } }),
        close: () => input.store.close(),
    };
}
/** A request body up to `max` bytes, or null past it: never more than that is read. */
async function readBounded(request, max) {
    if (!request.body)
        return new Uint8Array();
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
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
export function nodeListener(receiver) {
    return (req, res) => {
        const chunks = [];
        let size = 0;
        let done = false;
        const finish = (response) => response.text().then((text) => {
            res.writeHead(response.status, { "content-type": "application/json" });
            res.end(text);
        });
        req.on("data", (chunk) => {
            if (done)
                return;
            const b = chunk;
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
            if (done)
                return;
            done = true;
            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers))
                if (v !== undefined)
                    headers.set(k, Array.isArray(v) ? v.join(" ") : v);
            void receiver
                .handle(new Request("http://receiver.invalid/", {
                method: req.method ?? "POST",
                headers,
                ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}),
            }))
                .then(finish);
        });
    };
}
export const FEED_SCHEMA = "comforge-dispatch-feed/v1";
function summarize(events) {
    // Arrival order is not journal order (at-least-once, lookback): each job folds by sequence.
    const byJob = new Map();
    for (const { event } of events) {
        // Lifecycle events are an initiative's, never a job's: not folded into a job. Nor is a sealed
        // request detail (its own query), nor a refused lifecycle action.
        if (event.type === LIFECYCLE_EVENT_TYPE ||
            event.type === LIFECYCLE_REFUSAL_EVENT_TYPE ||
            event.type === INTERVENTION_DETAIL_EVENT_TYPE)
            continue;
        const list = byJob.get(event.data.jobId) ?? [];
        list.push(event);
        byJob.set(event.data.jobId, list);
    }
    const jobs = new Map();
    for (const [jobId, list] of byJob) {
        const launched = new Set();
        const notStarted = new Set();
        list.sort((a, b) => a.data.sequence - b.data.sequence);
        const first = list[0];
        const j = {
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
                    if (d.detail?.started === false)
                        notStarted.add(d.attemptId);
                    else
                        launched.add(d.attemptId);
                }
                j.launches = [...launched].filter((a) => !notStarted.has(a)).length;
            }
            // Grant receipts: the identifiers the dispatcher's events carry, nothing else.
            const grantId = e.type === CLOUD_EVENT_TYPES.authorized
                ? d.detail?.authorizationId
                : e.type === CLOUD_EVENT_TYPES.note
                    ? d.detail?.grant
                    : undefined;
            if (typeof grantId === "string") {
                const outcome = e.type === CLOUD_EVENT_TYPES.authorized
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
            if (e.type === CLOUD_EVENT_TYPES.note &&
                typeof d.detail?.intervention === "string" &&
                typeof d.detail.state === "string")
                j.intervention = {
                    requestId: d.detail.intervention,
                    kind: typeof d.detail.kind === "string"
                        ? d.detail.kind
                        : j.intervention?.requestId === d.detail.intervention
                            ? j.intervention.kind
                            : null,
                    state: d.detail.state,
                    head: typeof d.detail.head === "string" && /^[0-9a-f]{40}$/.test(d.detail.head)
                        ? d.detail.head
                        : j.intervention?.requestId === d.detail.intervention
                            ? j.intervention.head
                            : null,
                };
            if (d.head)
                j.head = d.head;
            if (d.pullRequest !== undefined)
                j.pullRequest = d.pullRequest;
            if (d.reason === "ci-passing")
                j.ci = "passing";
            if (d.reason === "ci-failing")
                j.ci = "failing";
            if (!d.to)
                continue;
            j.state = d.to;
            j.reason = d.reason ?? null;
            j.severity = d.severity;
            if (d.from === "verifying")
                j.verification = d.to === "blocked" || d.to === "failed" ? "failed" : "passed";
            // Completed with a pull request: published, whether directly or after a recovery
            // (`recovered`); a completion that left delivery to the owner has none.
            if (d.to === "completed" &&
                d.pullRequest !== undefined &&
                d.reason !== "delivery-not-authorized")
                j.published = true;
        }
        jobs.set(jobId, j);
    }
    return jobs;
}
/**
 * Opens a store directory for reading. Files are re-read only when they changed; a reader never
 * writes, so it runs beside the receiver in any process with read access.
 */
export function openStoreReader(directory, options) {
    const cache = new Map();
    const stamp = (file) => {
        try {
            const s = statSync(file);
            return `${s.size}:${s.mtimeMs}:${s.ino}`;
        }
        catch {
            return "none";
        }
    };
    const linesOf = (id) => {
        const file = fileOf(directory, id);
        const key = stamp(file);
        const held = cache.get(id);
        if (held && held.key === key)
            return held.lines;
        const lines = readLines(file);
        cache.set(id, { key, lines });
        return lines;
    };
    return createFeedReader({
        repository(name) {
            const entry = readState(directory, false).repositories[repositoryKey(name)];
            return entry
                ? { name: entry.name, repositoryId: entry.repositoryId, nextSeq: entry.nextSeq }
                : null;
        },
        events: (name) => linesOf(repositoryKey(name)),
        lastHeartbeat(sources) {
            const beats = readState(directory, false).heartbeats;
            let last = null;
            for (const id of sources) {
                const b = beats[id];
                if (b && (!last || b.receivedAt > last))
                    last = b.receivedAt;
            }
            return last;
        },
        stamp: (name) => stamp(fileOf(directory, repositoryKey(name))),
    }, options);
}
/**
 * A reader over any store's read side: each repository's status, job summaries, one job and its
 * events, and its event pages with retention gaps and replaced-store cursors. The same answers
 * `openStoreReader` gives over the file store, for the same events.
 */
export function createFeedReader(port, options) {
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
            if (!known() && !declared)
                return null;
            const entryNow = () => known() ?? { name: declared, repositoryId: null, nextSeq: 1 };
            const lines = () => port.events(want);
            const freshness = () => {
                const last = port.lastHeartbeat(allowedSources);
                const age = last ? Math.max(0, Math.round((now() - Date.parse(last)) / 1000)) : null;
                return {
                    last,
                    age,
                    state: age === null ? "never" : age > options.staleAfterSeconds ? "stale" : "fresh",
                };
            };
            const status = () => {
                const all = lines();
                const entry = entryNow();
                const { last, age, state } = freshness();
                const jobs = summarize(all);
                const byState = {};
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
                        .sort((a, b) => a.updatedAt === b.updatedAt
                        ? a.jobId < b.jobId
                            ? -1
                            : 1
                        : a.updatedAt < b.updatedAt
                            ? 1
                            : -1);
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
                    if (!summary)
                        return null;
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
                    const gap = o.after !== undefined && oldest !== null && oldest > after + 1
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
                    const out = [];
                    let cursor = after > 0 ? after : null;
                    let more = false;
                    for (const l of all) {
                        if (l.seq <= after)
                            continue;
                        if (out.length >= limit) {
                            more = true;
                            break;
                        }
                        cursor = l.seq;
                        if (types && !types.has(l.event.type))
                            continue;
                        out.push({ seq: l.seq, receivedAt: l.receivedAt, event: l.event });
                    }
                    return { events: out, nextCursor: cursor, more, gap, ahead: null };
                },
                interventionDetail(jobId) {
                    const all = lines();
                    // The job's own dispatcher: the source of its journal events. Only its details count,
                    // so another source scoped to the repository cannot plant one (review of revision 2).
                    const owner = all.find((l) => l.event.type !== INTERVENTION_DETAIL_EVENT_TYPE &&
                        l.event.type !== LIFECYCLE_EVENT_TYPE &&
                        l.event.type !== LIFECYCLE_REFUSAL_EVENT_TYPE &&
                        l.event.data?.jobId === jobId)?.source;
                    if (!owner)
                        return { state: "missing", requestId: null, event: null };
                    // The request its own events say is current, and its state.
                    let current = null;
                    for (const l of all) {
                        if (l.source !== owner || l.event.data?.jobId !== jobId)
                            continue;
                        const det = l.event.data.detail;
                        if (typeof det?.intervention === "string" && typeof det.state === "string")
                            current = { requestId: det.intervention, state: det.state };
                    }
                    if (current && current.state !== "pending")
                        return {
                            state: current.state === "answered" ? "answered" : "expired",
                            requestId: current.requestId,
                            event: null,
                        };
                    let newest = null;
                    for (const l of all)
                        if (l.source === owner &&
                            l.event.type === INTERVENTION_DETAIL_EVENT_TYPE &&
                            l.event.data.jobId === jobId &&
                            (!current ||
                                l.event.data.requestId === current.requestId))
                            newest = l;
                    if (!newest)
                        return {
                            state: "missing",
                            requestId: current?.requestId ?? null,
                            event: null,
                        };
                    const d = newest.event.data;
                    return {
                        state: Date.parse(d.expiresAt) <= now() ? "expired" : "available",
                        requestId: d.requestId,
                        event: newest.event,
                    };
                },
                tail(o = {}) {
                    const all = lines();
                    const limit = Math.min(Math.max(o.limit ?? 20, 1), 200);
                    const types = o.types?.length ? new Set(o.types) : null;
                    const out = [];
                    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
                        const l = all[i];
                        if (types && !types.has(l.event.type))
                            continue;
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
export function readReceiverConfig(file) {
    return ReceiverConfigSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
