import { randomBytes } from "node:crypto";
import { createFileLedger } from "@comforge/ledger/file";
import { ACTIVE_STATES, candidateKey, canTransition, HELD_STATES, JOB_ID, JOB_STATES, jobIdFor, SCHEMAS, streamKey, TERMINAL_STATES, } from "./model.js";
/** Attempts that actually started (a failed spawn is not one): what the attempt limit counts. */
export const startedAttempts = (j) => j.attempts.filter((a) => a.started !== false).length;
export const CLEANUP_STATES = [
    "awaiting-merge",
    "eligible",
    "awaiting-authorization",
    "cleaning",
    "cleaned",
    "skipped",
    "blocked",
    "failed",
];
/** Thrown to a holder whose lease is gone: it must stop, and touches nothing more. */
export class LeaseLost extends Error {
    jobId;
    constructor(jobId) {
        super(`the lease on ${jobId} is no longer held`);
        this.name = "LeaseLost";
        this.jobId = jobId;
    }
}
export class StoreConflict extends Error {
    reason;
    constructor(reason, message) {
        super(message);
        this.name = "StoreConflict";
        this.reason = reason;
    }
}
const MAX_EVENTS = 100;
const CAS_RETRIES = 32;
export function newHolder(pid) {
    return `${pid}-${randomBytes(6).toString("hex")}`;
}
export const isoAt = (ms) => new Date(ms).toISOString();
/** Appends an event to a job (bounded), returning the updated job. */
export function withEvent(job, at, event) {
    const sequence = job.seq + 1;
    const e = {
        schema: SCHEMAS.event,
        eventId: `${job.operationId}:${sequence}`,
        jobId: job.operationId,
        sequence,
        at,
        repositoryId: job.candidate.repositoryId,
        repository: job.candidate.repository,
        ticket: job.candidate.ticket,
        kind: job.candidate.kind,
        ...event,
    };
    return { ...job, seq: sequence, events: [...job.events, e].slice(-MAX_EVENTS) };
}
/**
 * A state transition, checked against the state machine. A refused transition is a programming
 * error or a lost race, never silently written.
 */
export function transition(job, to, at, reason = null, detail = null) {
    if (!canTransition(job.state, to))
        throw new StoreConflict("invalid-transition", `${job.operationId}: ${job.state} → ${to} is not allowed`);
    // A person works in this job's checkout: nothing may queue a launch into it, whatever asks.
    if (to === "ready" && job.manual?.state === "active")
        throw new StoreConflict("manual-takeover", `${job.operationId} is continued by hand`);
    const next = {
        ...job,
        state: to,
        reason,
        reasonDetail: detail,
        updatedAt: at,
        lease: ACTIVE_STATES.includes(to) ? job.lease : null,
        // A cancel request survives into every state a job waits in: whatever moves the job next
        // (a recovery, a retry) must honour it, never drop it.
        cancelRequested: ACTIVE_STATES.includes(to) || to === "uncertain" || to === "blocked" || to === "failed"
            ? job.cancelRequested
            : false,
    };
    const lastAt = job.events.at(-1)?.at;
    return withEvent(next, at, {
        type: "transition",
        from: job.state,
        to,
        ...(reason ? { reasonCode: reason } : {}),
        ...(lastAt ? { durationMs: Math.max(0, Date.parse(at) - Date.parse(lastAt)) } : {}),
        ...(job.head ? { head: job.head } : {}),
        ...(job.pullRequest ? { pullRequest: job.pullRequest } : {}),
        ...(detail ? { detail } : {}),
    });
}
/**
 * Issue #181 (3): a held job (blocked, failed, uncertain) whose blocking reason changed without a
 * move (a retry refused because its authorization can launch no more): the new reason is the
 * job's, and a transition to the same state says so, so a consumer that reads state and reason
 * from transitions shows what the job needs now. Null when nothing changes.
 */
export function restate(job, reason, at, detail = null) {
    if (!HELD_STATES.includes(job.state) || job.reason === reason)
        return null;
    const lastAt = job.events.at(-1)?.at;
    return withEvent({ ...job, reason, reasonDetail: detail, updatedAt: at }, at, {
        type: "transition",
        from: job.state,
        to: job.state,
        reasonCode: reason,
        ...(lastAt ? { durationMs: Math.max(0, Date.parse(at) - Date.parse(lastAt)) } : {}),
        ...(job.head ? { head: job.head } : {}),
        ...(job.pullRequest ? { pullRequest: job.pullRequest } : {}),
        detail: { ...(detail ?? {}), previous: job.reason },
    });
}
function validate(record) {
    if (record.operationId === "control") {
        if (record.schema !== SCHEMAS.control)
            throw new Error("not a control record");
    }
    else if (record.operationId === "slots") {
        if (record.schema !== SCHEMAS.slots)
            throw new Error("not a slots record");
    }
    else if (JOB_ID.test(record.operationId)) {
        if (record.schema !== SCHEMAS.job)
            throw new Error("not a job record");
    }
    else if (record.schema !== "comforge-dispatch-marker/v1")
        throw new Error("unknown record");
}
export function createDispatchStore(options) {
    let file = null;
    const ledger = options.ledger ??
        (() => {
            if (!options.directory)
                throw new TypeError("a store needs a directory or a ledger");
            file = createFileLedger({
                directory: options.directory,
                namespace: "dispatch",
                validate,
                clock: options.clock,
            });
            return file;
        })();
    const holder = options.holder ?? newHolder(process.pid);
    const now = () => isoAt(options.clock());
    async function cas(id, initial, mutate) {
        for (let i = 0; i < CAS_RETRIES; i++) {
            const current = (await ledger.get(id));
            if (!current) {
                const first = mutate(initial());
                if (!first)
                    return initial();
                if (await ledger.create({ ...first, version: 1 }))
                    return { ...first, version: 1 };
                continue;
            }
            const next = mutate(current);
            if (!next)
                return current;
            const written = { ...next, version: current.version + 1 };
            if (await ledger.replace(id, current.version, written))
                return written;
        }
        throw new StoreConflict("contention", `${id}: too many concurrent writers`);
    }
    const control = () => ({
        schema: SCHEMAS.control,
        operationId: "control",
        version: 0,
        paused: false,
        pausedAt: null,
        jobs: [],
    });
    const slots = () => ({
        schema: SCHEMAS.slots,
        operationId: "slots",
        version: 0,
        holdings: [],
    });
    const get = async (jobId) => {
        if (!JOB_ID.test(jobId))
            return null;
        const job = (await ledger.get(jobId));
        // A state this version does not know (a newer dispatcher's) is refused, never guessed at.
        if (job && !JOB_STATES.includes(job.state))
            throw new StoreConflict("unknown-state", `${jobId} is in a state this version does not know`);
        return job;
    };
    /** Makes sure the index names a job (idempotent). */
    const indexJob = async (id) => {
        await cas("control", control, (cur) => cur.jobs.includes(id) ? null : { ...cur, jobs: [...cur.jobs, id] });
    };
    const list = async () => {
        const c = (await ledger.get("control"));
        const jobs = [];
        for (const id of c?.jobs ?? []) {
            const j = await get(id);
            if (j)
                jobs.push(j);
        }
        return jobs;
    };
    const update = async (jobId, mutate, opts = {}) => {
        for (let i = 0; i < CAS_RETRIES; i++) {
            const current = await get(jobId);
            if (!current)
                throw new StoreConflict("not-found", `no job ${jobId}`);
            if (opts.lease !== undefined && current.lease?.token !== opts.lease)
                throw new LeaseLost(jobId);
            const next = mutate(current);
            if (!next)
                return current;
            const written = { ...next, version: current.version + 1 };
            if (await ledger.replace(jobId, current.version, written))
                return written;
        }
        throw new StoreConflict("contention", `${jobId}: too many concurrent writers`);
    };
    const activeHoldings = async () => {
        const s = (await ledger.get("slots"));
        return s?.holdings ?? [];
    };
    /**
     * A holding is live while its job is active under the same holder, or uncertain: an uncertain
     * job's agent may still run, so its slot is kept until recovery resolves the job.
     */
    const live = async (h) => {
        const job = await get(h.jobId);
        if (!job)
            return false;
        if (job.state === "uncertain")
            return true;
        return ACTIVE_STATES.includes(job.state) && job.lease?.holder === h.holder;
    };
    const release = async (jobId, opts = {}) => {
        let any = false;
        if (opts.stale) {
            const job = await get(jobId);
            any = !!job && !ACTIVE_STATES.includes(job.state) && job.state !== "uncertain";
        }
        const mine = (h) => h.jobId === jobId && (any || h.holder === holder);
        await cas("slots", slots, (cur) => cur.holdings.some(mine) ? { ...cur, holdings: cur.holdings.filter((h) => !mine(h)) } : null);
    };
    return {
        holder,
        get,
        release,
        list,
        update,
        activeHoldings,
        index: indexJob,
        async record(candidate, o) {
            const id = jobIdFor(candidate);
            const existing = await get(id);
            if (existing) {
                // A crash between an earlier create and its indexing left it unindexed: repair that.
                await indexJob(id);
                return { job: existing, created: false };
            }
            const at = now();
            const c = (await ledger.get("control"));
            let open = 0;
            for (const jid of c?.jobs ?? []) {
                const j = await get(jid);
                if (j && !TERMINAL_STATES.includes(j.state) && j.state !== "failed")
                    open += 1;
            }
            if (open >= o.maxQueue)
                throw new StoreConflict("queue-full", `the queue holds ${open} open jobs (limits.maxQueue)`);
            const job = withEvent({
                schema: SCHEMAS.job,
                operationId: id,
                version: 1,
                candidate,
                key: candidateKey(candidate),
                stream: streamKey(candidate),
                state: "discovered",
                reason: null,
                reasonDetail: null,
                priority: o.priority,
                createdAt: at,
                updatedAt: at,
                deadline: isoAt(options.clock() + o.deadlineHours * 3_600_000),
                authorization: null,
                agent: null,
                lease: null,
                cancelRequested: false,
                attempts: [],
                initiative: null,
                checkout: null,
                head: null,
                pullRequest: candidate.revision?.pullRequest ?? null,
                delivery: null,
                supersededBy: null,
                seq: 0,
                events: [],
            }, at, {
                type: "discovered",
                detail: {
                    kind: candidate.kind,
                    issue: candidate.issue,
                    pullRequest: candidate.revision?.pullRequest ?? null,
                },
            });
            // Indexed before it exists (the index skips missing ids), so no crash leaves it unindexed.
            await indexJob(id);
            const created = await ledger.create(job);
            const stored = await get(id);
            if (!stored)
                throw new StoreConflict("not-found", `${id} vanished`);
            return { job: stored, created };
        },
        async claim(jobId, limits) {
            const job = await get(jobId);
            if (!job || job.state !== "ready")
                return null;
            const repositoryId = job.candidate.repositoryId;
            // 1. Reserve a slot under both limits, dropping entries of jobs no longer active.
            const reserved = { ok: false };
            const liveHoldings = [];
            for (const h of await activeHoldings())
                if (await live(h))
                    liveHoldings.push(h);
            const liveIds = new Set(liveHoldings.map((h) => `${h.jobId}\n${h.holder}`));
            await cas("slots", slots, (cur) => {
                reserved.ok = false;
                // An entry is dropped only when its job is not active and it is older than a lease: a
                // younger one may be another dispatcher's claim in flight.
                const fresh = (h) => options.clock() - Date.parse(h.at) < limits.leaseSeconds * 1000;
                const kept = cur.holdings.filter((h) => liveIds.has(`${h.jobId}\n${h.holder}`) || fresh(h));
                if (kept.some((h) => h.jobId === jobId))
                    return null;
                if (kept.length >= limits.global)
                    return null;
                if (kept.filter((h) => h.repositoryId === repositoryId).length >= limits.repository)
                    return null;
                reserved.ok = true;
                return { ...cur, holdings: [...kept, { jobId, repositoryId, holder, at: now() }] };
            });
            if (!reserved.ok)
                return null;
            // 2. Claim the job; its new version is the lease token.
            const at = now();
            try {
                return await update(jobId, (cur) => {
                    if (cur.state !== "ready")
                        return null;
                    const next = transition(cur, "claimed", at);
                    return {
                        ...next,
                        lease: {
                            holder,
                            token: cur.version + 1,
                            expiresAt: isoAt(options.clock() + limits.leaseSeconds * 1000),
                        },
                    };
                }).then(async (claimed) => {
                    if (claimed.state === "claimed" && claimed.lease?.holder === holder)
                        return claimed;
                    await release(jobId);
                    return null;
                });
            }
            catch (error) {
                await release(jobId);
                throw error;
            }
        },
        async settleNonce(nonce) {
            if (!/^[0-9a-f]{32}$/.test(nonce))
                return;
            await cas(`nonce-${nonce}`, () => ({
                schema: "comforge-dispatch-marker/v1",
                operationId: `nonce-${nonce}`,
                version: 0,
                value: { at: now() },
            }), (cur) => cur.value.settled === true ? null : { ...cur, value: { ...cur.value, settled: true } });
        },
        async nonceSettled(nonce) {
            if (!/^[0-9a-f]{32}$/.test(nonce))
                return false;
            const r = (await ledger.get(`nonce-${nonce}`));
            return r?.value.settled === true;
        },
        async useNonce(nonce, detail) {
            if (!/^[0-9a-f]{32}$/.test(nonce))
                return false;
            const fresh = await ledger.create({
                schema: "comforge-dispatch-marker/v1",
                operationId: `nonce-${nonce}`,
                version: 1,
                value: { ...detail, at: now() },
            });
            if (fresh)
                return true;
            // The same authorization for the same job again (a crash or lost race after spending it):
            // not a replay. Any other use of the nonce is.
            const used = (await ledger.get(`nonce-${nonce}`));
            return (!!used &&
                used.value.settled !== true &&
                Object.entries(detail).every(([k, v]) => used.value[k] === v) &&
                Object.keys(detail).length > 0);
        },
        async paused() {
            const c = (await ledger.get("control"));
            return c?.paused ?? false;
        },
        async setPaused(paused) {
            await cas("control", control, (cur) => cur.paused === paused ? null : { ...cur, paused, pausedAt: paused ? now() : null });
        },
        async marker(name) {
            const r = (await ledger.get(`marker-${name}`));
            return r?.value ?? null;
        },
        async setMarker(name, value) {
            await cas(`marker-${name}`, () => ({
                schema: "comforge-dispatch-marker/v1",
                operationId: `marker-${name}`,
                version: 0,
                value: {},
            }), (cur) => (JSON.stringify(cur.value) === JSON.stringify(value) ? null : { ...cur, value }));
        },
        async retain(retainDays) {
            const cutoff = options.clock() - retainDays * 86_400_000;
            const finished = [];
            const expired = [];
            for (const job of await list()) {
                // Only terminal states: a failed job may still be retried, so it stays indexed.
                if (!TERMINAL_STATES.includes(job.state))
                    continue;
                finished.push(job.operationId);
                if (Date.parse(job.updatedAt) < cutoff)
                    expired.push(job.operationId);
            }
            let compacted = 0;
            if (file) {
                const f = file;
                // A finished job's current version holds its whole history; earlier versions are stubbed.
                for (const id of finished)
                    compacted += await f.compactHistory(id);
                // The control and slot records gain a version per claim and change: stub the old ones.
                compacted += await f.compactHistory("control");
                compacted += await f.compactHistory("slots");
            }
            if (expired.length > 0)
                await cas("control", control, (cur) => ({
                    ...cur,
                    jobs: cur.jobs.filter((id) => !expired.includes(id)),
                }));
            return { compacted, dropped: expired.length };
        },
    };
}
