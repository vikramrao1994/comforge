/**
 * 0.19.0: remote dispatch control, composed by a host. An owner approves one exact job (or one
 * exact cancel, revoke or retry of it) through the host's own control plane; the host signs it
 * through a signing port it owns and publishes it as a marked comment on the job's
 * specification issue; the owner's local dispatcher finds it on its own outbound poll, verifies
 * it against the keys its owner pinned, and acts. Nothing here reaches the dispatcher.
 *
 * What this module is not: a signer (it never sees a private key), an approval (the host's
 * `approve` decides, outside any model's reach, and must name an approver who is not the
 * requester), a mutation tool (none is registered: a host that wants one exposes `submit`
 * behind its own authenticated route), or proof that anything ran. Each answer names its stage
 * exactly; whether the dispatcher accepted it, and whether an agent was launched, is only ever
 * what the dispatcher later reports through its signed events.
 *
 * `@comforge/dispatch/control` is loaded by `dispatchStore.ts` (the one module that loads the
 * optional package), through a specifier no bundler follows; without it, there is no control.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { loadDispatchModule } from "./dispatchStore.js";
/** The control actions: an execution authorization, and the three commands on one job. */
export const DISPATCH_CONTROL_ACTIONS = ["authorize", "cancel", "revoke", "retry"];
/** The profile a principal needs to ask for a control action (inspection needs none). */
export const DISPATCH_CONTROL_PROFILE = "publisher";
const Id = z.string().uuid();
const JobId = z.string().regex(/^job-[0-9a-f]{32}$/);
const Positive = z.number().int().positive().max(1_000_000_000);
/**
 * What a caller may ask for: identifiers and bounded choices, never a key, a path, a URL, a
 * repository identity (the host's binding gives it) or free text that lands in the comment.
 */
export const DispatchControlRequestSchema = z.union([
    z
        .object({
        action: z.literal("authorize"),
        issue: Positive,
        jobId: JobId,
        ticket: z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,79}$/),
        specDigest: z.string().regex(/^[0-9a-f]{64}$/),
        kind: z.enum(["initial", "revision"]),
        revision: z
            .object({
            pullRequest: Positive,
            reviewedHead: z.string().regex(/^[0-9a-f]{40}$/),
            reviewDigest: z.string().regex(/^[0-9a-f]{64}$/),
        })
            .strict()
            .optional(),
        agents: z
            .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/))
            .min(1)
            .max(8),
        maxLaunches: z.number().int().min(1).max(3),
        delivery: z.enum(["none", "draft", "ready"]),
        hours: z.number().int().min(1).max(168).default(24),
        inputs: z.array(z.record(z.string(), z.unknown())).max(16).optional(),
        /**
         * 0.21.0 (issue #178): the repository's secret scope the owner approves, as the dispatcher
         * reports it for the job (`secrets.scope` and `secrets.names`): names and a digest, never a
         * value. Signed into the authorization, so the owner sees exactly which credentials it lets
         * the agent have. The dispatcher refuses a grant that does not name its current scope.
         */
        secrets: z
            .object({
            scope: z.string().regex(/^[0-9a-f]{64}$/),
            names: z
                .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
                .min(1)
                .max(16),
            /** Issue #178 revision: the names the dispatcher's verification is given too. */
            verify: z
                .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
                .max(16)
                .optional(),
        })
            .strict()
            .optional(),
        /**
         * 0.22.0 (issue #198): the effective agent policy the owner approves, per agent, by digest,
         * as the dispatcher reports it for the job (`policy`). Signed into the authorization; the
         * dispatcher (0.7.0) refuses a grant that names none (`policy-unbound`) or another one
         * (`policy-changed`).
         */
        policy: z
            .record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), z.string().regex(/^[0-9a-f]{64}$/))
            .optional(),
        /**
         * 0.22.1 (issue #206 R2): the grant the dispatcher itself derived for this job (`payload`
         * of `comforge dispatch prepare JOB`), signed unchanged instead of one built here. It must
         * bind exactly the job asked for, and carry each agent's policy digest; its nonce, id and
         * expiry are the dispatcher's. The other fields of the request must agree with it.
         */
        prepared: z.record(z.string(), z.unknown()).optional(),
        /**
         * 0.22.0 (issue #198, second revision): a bounded follow-up budget for the pull request an
         * initial job delivers (CI corrections, trusted review revisions), signed into the grant.
         * The dispatcher (0.7.0) authorizes each later round from it and never beyond it.
         */
        followUp: z
            .object({
            ci: z.boolean(),
            reviews: z.boolean(),
            rounds: z.number().int().min(1).max(5),
            launches: z.number().int().min(1).max(10),
            expiresAt: z.string().datetime(),
            reviewers: z
                .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/))
                .max(8)
                .optional(),
        })
            .strict()
            .optional(),
    })
        .strict(),
    z
        .object({
        action: z.enum(["cancel", "revoke", "retry"]),
        /** The job's specification issue: signed into the command, and where it is published. */
        issue: Positive,
        jobId: JobId,
        authorizationId: Id,
        hours: z.number().int().min(1).max(24).default(24),
    })
        .strict(),
]);
const REQUIRED = [
    "prepareAuthorization",
    "prepareCommand",
    "exportPrepared",
    "restorePrepared",
    "signThrough",
    "controlComment",
    "validateEnvelope",
    "envelopesInComment",
    "commandsInComment",
    "envelopeDigestOf",
    "SCHEMAS",
];
/** How long a prepared payload may be submitted: an approval is a person's, in minutes. */
const PREPARED_TTL_MS = 60 * 60 * 1000;
const STAGE = {
    verified: "published",
    accepted: "publication-unverified",
    indeterminate: "publication-uncertain",
};
/**
 * The control service a host composes, or null when `@comforge/dispatch` (0.3.0 or later) is
 * not installed. A broken install of it throws.
 */
export async function createDispatchControl(host) {
    const mod = await loadDispatchModule("control");
    if (!mod)
        return null;
    const missing = REQUIRED.filter((k) => mod[k] === undefined);
    if (missing.length > 0)
        throw new Error(`@comforge/dispatch/control does not provide ${missing.join(", ")}: install the version @comforge/mcp peers`);
    const m = mod;
    const now = () => host.now?.() ?? Date.now();
    const full = (r) => `${r.owner}/${r.name}`;
    /** What `prepare` issued: `submit` takes back only these, unchanged, from the same principal. */
    const issued = new Map();
    const base = (repository, action, jobId, issue) => ({
        stage: "refused",
        action,
        repository,
        jobId,
        issue,
        id: null,
        payloadDigest: null,
        dispatcher: "not-observed",
    });
    /** A host hook that throws is a typed refusal: its message (it may name a path) never leaves. */
    async function hook(run) {
        try {
            return { ok: true, value: await run() };
        }
        catch {
            return { ok: false };
        }
    }
    function binding(id) {
        return host.repositories.find((r) => r.id === id) ?? null;
    }
    async function admitted(repository, principal, action) {
        const served = principal.repositories === "*" || principal.repositories.includes(repository.id);
        if (!served)
            return false;
        if (action !== "inspect" && !principal.profiles.includes(DISPATCH_CONTROL_PROFILE))
            return false;
        const r = await hook(() => host.admit({ repository, principal, action }));
        return r.ok && r.value === true;
    }
    const digestOf = (payload) => {
        const isCommand = payload.schema === m.SCHEMAS.command;
        const payloadDigest = isCommand
            ? m.prepareCommand(payload).payloadDigest
            : m.prepareAuthorization(payload).payloadDigest;
        return {
            payloadDigest,
            id: String(isCommand ? payload.commandId : payload.authorizationId),
            action: (isCommand ? payload.action : "authorize"),
            jobId: String(payload.jobId ?? ""),
            issue: typeof payload.issue === "number" ? payload.issue : null,
        };
    };
    const refusalOf = (error) => {
        const e = error;
        return {
            reason: typeof e.reason === "string" ? e.reason : "invalid-request",
            ...(Array.isArray(e.detail?.issues) ? { issues: e.detail.issues.map(String) } : {}),
        };
    };
    const commentIdOf = (out) => out.resource && "id" in out.resource && typeof out.resource.id === "number"
        ? out.resource.id
        : null;
    async function publish(repository, issue, envelope, result) {
        // The comment is exactly the envelope and fixed text: nothing a caller wrote.
        const { body, operationId } = m.controlComment(envelope);
        const opId = `dispatch-control:${operationId}`;
        const w = await hook(() => host.writer(repository));
        if (!w.ok)
            return { ...result, stage: "refused", reason: "host-writer-unavailable" };
        try {
            const out = await w.value.execute({
                kind: "issue.comment",
                operationId: opId,
                issueNumber: issue,
                body,
            });
            return {
                ...result,
                stage: STAGE[out.status],
                publication: { operationId: opId, commentId: commentIdOf(out), replayed: out.replayed },
            };
        }
        catch (error) {
            const code = error.code;
            return {
                ...result,
                stage: "refused",
                reason: typeof code === "string" ? code : "publication-refused",
                publication: { operationId: opId, commentId: null, replayed: false },
            };
        }
    }
    /**
     * How a restore refusal reads to a caller. Closed: a reason this build does not know is
     * `refused`, never quietly treated as submittable.
     */
    const PREPARED_STAGE = {
        "prepared-expired": "expired",
        "prepared-malformed": "stale",
        "prepared-unsupported": "stale",
        "prepared-digest-mismatch": "stale",
        "prepared-payload-mismatch": "stale",
        "prepared-mismatch": "stale",
    };
    /**
     * Finds and verifies one persisted prepared request: from the host's store by request id, or
     * the pair a host already holds. Every path validates the record as untrusted input and binds
     * it to this repository, this binding and this principal. Reads only.
     */
    async function readPrepared(principal, repository, input) {
        if (!(await admitted(repository, principal, "inspect")))
            return { stage: "refused", reason: "not-admitted" };
        const store = await hook(() => host.prepared?.(repository) ?? null);
        if (!store.ok)
            return { stage: "refused", reason: "host-store-unavailable" };
        let raw = input.record;
        let recordDigest = typeof input.recordDigest === "string" ? input.recordDigest : undefined;
        let stored = false;
        // Whose bytes win. A host that keeps a store is the authority on what it prepared: a record
        // is always read back from it, by its own request id, even when the caller also handed one in,
        // so a record the host never prepared cannot be submitted at all. Only a host without a store
        // is answered from the record it passes, and there it is the host's own copy by construction.
        const named = typeof input.requestId === "string"
            ? input.requestId
            : raw && typeof raw === "object" && !Array.isArray(raw)
                ? raw.requestId
                : undefined;
        if (store.value) {
            if (typeof named !== "string" || !Id.safeParse(named).success)
                return { stage: "refused", reason: "invalid-request" };
            const held = await hook(() => store.value.get(named));
            if (!held.ok)
                return { stage: "refused", reason: "host-store-unavailable" };
            if (!held.value)
                return { stage: "refused", reason: "not-prepared" };
            raw = held.value.record;
            recordDigest = held.value.recordDigest;
            stored = true;
        }
        else if (typeof input.requestId === "string")
            return { stage: "refused", reason: "no-prepared-store" };
        else if (raw === undefined)
            return { stage: "refused", reason: "invalid-request" };
        const restored = m.restorePrepared(raw, {
            now: new Date(now()),
            ...(recordDigest === undefined ? {} : { recordDigest }),
            // The record must already be this repository's, this binding's and this principal's: a
            // record of another is refused, never rebound to the caller that handed it in.
            expect: {
                repository: full(repository),
                repositoryId: repository.repositoryId,
                binding: repository.id,
                principal: principal.id,
            },
        });
        if (!restored.ok)
            return { stage: PREPARED_STAGE[restored.reason] ?? "refused", reason: restored.reason };
        return { record: raw, restored, stored };
    }
    return {
        /**
         * Step 1: validate a request and return the exact payload and its digest, to show the
         * owner. Signs nothing, publishes nothing. The payload is remembered for an hour, for this
         * principal only: `submit` accepts nothing else.
         */
        async prepare(principal, repositoryId, input) {
            const raw = (input ?? {});
            const action = (typeof raw.action === "string" &&
                DISPATCH_CONTROL_ACTIONS.includes(raw.action)
                ? raw.action
                : "authorize");
            const asked = base(repositoryId, action, typeof raw.jobId === "string" ? raw.jobId : "", typeof raw.issue === "number" ? raw.issue : null);
            const repository = binding(repositoryId);
            if (!repository)
                return { ...asked, reason: "repository-not-served" };
            const parsed = DispatchControlRequestSchema.safeParse(input);
            if (!parsed.success)
                return {
                    ...asked,
                    reason: "invalid-request",
                    issues: parsed.error.issues
                        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
                        .slice(0, 8),
                };
            const r = parsed.data;
            if (!(await admitted(repository, principal, r.action)))
                return { ...asked, reason: "not-admitted" };
            const at = now();
            const common = {
                nonce: randomBytes(16).toString("hex"),
                repository: full(repository),
                repositoryId: repository.repositoryId,
                issue: r.issue,
                jobId: r.jobId,
                issuedAt: new Date(at).toISOString(),
                expiresAt: new Date(at + Number(r.hours) * 3_600_000).toISOString(),
            };
            let payload;
            let payloadDigest;
            try {
                if (r.action === "authorize" && r.prepared) {
                    // The dispatcher's own derivation: validated, bound to exactly this request, signed as is.
                    const p = m.prepareAuthorization(r.prepared);
                    const a = p.authorization;
                    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
                    const mismatch = [
                        ["repositoryId", repository.repositoryId],
                        ["issue", r.issue],
                        ["jobId", r.jobId],
                        ["ticket", r.ticket],
                        ["specDigest", r.specDigest],
                        ["kind", r.kind],
                        ["agents", r.agents],
                    ]
                        .filter(([k, v]) => !same(a[k], v))
                        .map(([k]) => k);
                    const policy = a.policy;
                    if (!policy || r.agents.some((id) => !policy[id]))
                        return {
                            ...asked,
                            reason: "invalid-request",
                            issues: ["prepared: it binds no policy digest for every agent it names"],
                        };
                    if (mismatch.length > 0)
                        return {
                            ...asked,
                            reason: "invalid-request",
                            issues: mismatch.map((k) => `prepared.${k}: not the job this request names`),
                        };
                    payload = p.authorization;
                    payloadDigest = p.payloadDigest;
                }
                else if (r.action === "authorize") {
                    const p = m.prepareAuthorization({
                        schema: m.SCHEMAS.authorization,
                        authorizationId: randomUUID(),
                        ...common,
                        ticket: r.ticket,
                        specDigest: r.specDigest,
                        kind: r.kind,
                        ...(r.revision ? { revision: r.revision } : {}),
                        agents: r.agents,
                        maxLaunches: r.maxLaunches,
                        delivery: r.delivery,
                        ...(r.inputs ? { inputs: r.inputs } : {}),
                        ...(r.secrets ? { secrets: r.secrets } : {}),
                        ...(r.policy ? { policy: r.policy } : {}),
                        ...(r.followUp ? { followUp: r.followUp } : {}),
                    });
                    payload = p.authorization;
                    payloadDigest = p.payloadDigest;
                }
                else {
                    const p = m.prepareCommand({
                        schema: m.SCHEMAS.command,
                        commandId: randomUUID(),
                        ...common,
                        action: r.action,
                        authorizationId: r.authorizationId,
                    });
                    payload = p.command;
                    payloadDigest = p.payloadDigest;
                }
            }
            catch (error) {
                return { ...asked, ...refusalOf(error) };
            }
            const until = Math.min(at + PREPARED_TTL_MS, Date.parse(String(payload.expiresAt)));
            for (const [k, v] of issued)
                if (v.until <= at)
                    issued.delete(k);
            issued.set(payloadDigest, {
                principal: principal.id,
                repository: repository.id,
                issue: Number(r.issue),
                until,
            });
            // The portable record of this exact request: the same payload, the same digest, plus the
            // requester, the admission context and a durable request identity. It is built whether or
            // not the host stores anything, so a host can adopt durability without changing `prepare`.
            const requestId = randomUUID();
            let exported;
            try {
                exported = m.exportPrepared({
                    requestId,
                    action: r.action,
                    payload,
                    requestedBy: {
                        principal: principal.id,
                        binding: repository.id,
                        profiles: principal.profiles,
                    },
                    preparedAt: new Date(at).toISOString(),
                    expiresAt: new Date(until).toISOString(),
                });
            }
            catch (error) {
                return { ...asked, ...refusalOf(error) };
            }
            const store = await hook(() => host.prepared?.(repository) ?? null);
            if (!store.ok)
                return { ...asked, reason: "host-store-unavailable" };
            let stored = false;
            if (store.value) {
                // Written before the answer, so a host that crashes between the two has the record and
                // not an approval it cannot place. A store that refuses is a refusal, never a silent
                // in-process-only preparation the host would believe is durable.
                const written = await hook(() => store.value.put({
                    requestId,
                    recordDigest: exported.recordDigest,
                    expiresAt: new Date(until).toISOString(),
                    record: exported.record,
                }));
                if (!written.ok)
                    return { ...asked, reason: "prepared-not-stored" };
                stored = true;
            }
            const d = digestOf(payload);
            return {
                ...asked,
                stage: "prepared",
                jobId: d.jobId,
                issue: Number(r.issue),
                id: d.id,
                payloadDigest,
                payload,
                prepared: {
                    requestId,
                    record: exported.record,
                    recordDigest: exported.recordDigest,
                    expiresAt: new Date(until).toISOString(),
                    stored,
                },
            };
        },
        /**
         * Step 1b, after a restart: one record the host persisted, read back and verified. Reads
         * only — it approves nothing, signs nothing, claims nothing, renews nothing and starts
         * nothing, so a host may call it for every record it holds at startup with no effect.
         *
         * `requestId` reads through the host's own store; `record` verifies a pair the host already
         * holds. The answer is `restored` with the exact payload and digest the owner must approve,
         * or `expired`, `stale` or `refused`. The record is untrusted input either way: its digest is
         * checked against its bytes, its payload against the digest it states, and its identity
         * against this repository, this binding and this principal.
         */
        async restore(principal, repositoryId, input) {
            const asked = base(repositoryId, "authorize", "", null);
            const repository = binding(repositoryId);
            if (!repository)
                return { ...asked, reason: "repository-not-served" };
            const found = await readPrepared(principal, repository, input);
            if ("reason" in found)
                return { ...asked, stage: found.stage, reason: found.reason };
            const rec = found.restored.record;
            return {
                ...base(repositoryId, rec.action, rec.jobId, rec.issue),
                stage: "restored",
                id: rec.payloadId,
                payloadDigest: found.restored.payloadDigest,
                payload: rec.payload,
                prepared: {
                    requestId: rec.requestId,
                    record: found.record,
                    recordDigest: found.restored.recordDigest,
                    expiresAt: rec.expiresAt,
                    stored: found.stored,
                },
            };
        },
        /**
         * Step 2: only a payload this service prepared, unchanged, in one of two ways.
         *
         * - `{ payload, payloadDigest }`: a payload `prepare` issued in this process, to this
         *   principal, for this repository, within the hour. The ephemeral default, unchanged.
         * - `{ requestId }` or `{ record, recordDigest }`: the portable record of that same
         *   preparation, which a host persisted and read back after a restart. The record is treated
         *   as untrusted input (its digest against its bytes, its payload against the digest it
         *   states, its identity against this repository, binding and principal), and when the host
         *   has a store, it is claimed durably — exactly once — before the owner is asked.
         *
         * Either way, everything after this point is identical and nothing is skipped: current
         * admission, the owner's explicit approval of the exact digest by somebody who is not the
         * requester, admission again after that approval, the host's signer, the dispatcher's pinned
         * keys, and one idempotent publication through the host's writer. A record restores a
         * request, never an approval. The answer is the publication, never an execution.
         */
        async submit(principal, repositoryId, input) {
            const durable = input.requestId !== undefined || input.record !== undefined;
            let payload = input.payload;
            let restored = null;
            let store = null;
            if (durable) {
                const repo = binding(repositoryId);
                if (!repo)
                    return { ...base(repositoryId, "authorize", "", null), reason: "repository-not-served" };
                const found = await readPrepared(principal, repo, input);
                if ("reason" in found)
                    return {
                        ...base(repositoryId, "authorize", "", null),
                        stage: found.stage,
                        reason: found.reason,
                    };
                restored = found.restored;
                payload = found.restored.record.payload;
                const held = await hook(() => host.prepared?.(repo) ?? null);
                store = held.ok ? (held.value ?? null) : null;
            }
            let d;
            try {
                if (!payload || typeof payload !== "object")
                    throw new Error("no payload");
                d = digestOf(payload);
            }
            catch (error) {
                return { ...base(repositoryId, "authorize", "", null), ...refusalOf(error) };
            }
            const refused = (reason) => ({
                ...base(repositoryId, d.action, d.jobId, d.issue),
                id: d.id,
                payloadDigest: d.payloadDigest,
                reason,
            });
            const repository = binding(repositoryId);
            if (!repository)
                return refused("repository-not-served");
            if (restored) {
                // The restore already derived this digest from the payload; that it also equals what
                // `digestOf` computes here is the same bytes read twice, and a caller's `payloadDigest`,
                // when it sent one, must still be it.
                if (restored.payloadDigest !== d.payloadDigest)
                    return refused("digest-mismatch");
                if (input.payloadDigest !== undefined && input.payloadDigest !== d.payloadDigest)
                    return refused("digest-mismatch");
                // Claimed durably before the owner is asked: a second submit of the same preparation,
                // in this process or another, finds the claim taken and stops here.
                if (store) {
                    const claimed = await hook(() => store.claim(restored.record.requestId));
                    if (!claimed.ok)
                        return refused("host-store-unavailable");
                    if (claimed.value !== true)
                        return { ...refused("already-claimed"), stage: "claimed" };
                }
            }
            else {
                // The exact digest the owner is shown is the one that is signed: nothing in between changes.
                if (input.payloadDigest !== d.payloadDigest)
                    return refused("digest-mismatch");
                const ticket = issued.get(d.payloadDigest);
                if (!ticket || ticket.until <= now())
                    return refused("not-prepared");
                if (ticket.principal !== principal.id)
                    return refused("prepared-by-another-principal");
                if (ticket.repository !== repository.id || d.issue !== ticket.issue)
                    return refused("repository-mismatch");
            }
            if (String(payload?.repository).toLowerCase() !== full(repository).toLowerCase() ||
                payload?.repositoryId !== repository.repositoryId)
                return refused("repository-mismatch");
            if (!(await admitted(repository, principal, d.action)))
                return refused("not-admitted");
            if (Date.parse(String(payload?.expiresAt)) <= now())
                return durable ? { ...refused("expired"), stage: "expired" } : refused("expired");
            const issue = d.issue;
            const approval = await hook(() => host.approve({
                repository,
                requestedBy: principal,
                action: d.action,
                issue,
                payload: payload,
                payloadDigest: d.payloadDigest,
            }));
            const denied = (reason) => ({
                ...refused(reason),
                stage: "approval-denied",
            });
            if (!approval.ok)
                return denied("approval-failed");
            const a = approval.value;
            if (!a.approved)
                return denied(a.reason);
            if (a.payloadDigest !== d.payloadDigest)
                return denied("approved-another-digest");
            if (typeof a.approvedBy !== "string" || a.approvedBy.length === 0)
                return denied("approver-unknown");
            if (a.approvedBy === principal.id)
                return denied("self-approval");
            // An approval can take minutes: the requester must still be admitted.
            if (!(await admitted(repository, principal, d.action)))
                return refused("not-admitted");
            const signer = await hook(() => host.signer(repository));
            if (!signer.ok)
                return refused("host-signer-unavailable");
            if (!signer.value)
                return refused("no-signer");
            let envelope;
            try {
                envelope = await m.signThrough(payload, signer.value, signer.value.publicKeyPem);
            }
            catch {
                return refused("signature-failed");
            }
            const pinned = await hook(() => host.pinnedKeys(repository));
            if (!pinned.ok)
                return refused("host-keys-unavailable");
            const valid = m.validateEnvelope(envelope, pinned.value, new Date(now()));
            if (!valid.ok)
                return refused(`not-pinned:${valid.reason}`);
            return publish(repository, issue, envelope, {
                ...base(repositoryId, d.action, d.jobId, issue),
                id: d.id,
                payloadDigest: d.payloadDigest,
            });
        },
        /**
         * Settles a publication whose answer was lost (`publication-uncertain`) through the
         * writer's own reconciliation: reads only, nothing is sent. Never submit again blind.
         */
        async reconcile(principal, repositoryId, operationId) {
            const repository = binding(repositoryId);
            if (!repository)
                return { ok: false, reason: "repository-not-served" };
            if (!/^dispatch-control:[0-9a-f]{32}$/.test(operationId))
                return { ok: false, reason: "invalid-request" };
            if (!(await admitted(repository, principal, "inspect")))
                return { ok: false, reason: "not-admitted" };
            const w = await hook(() => host.writer(repository));
            if (!w.ok)
                return { ok: false, reason: "host-writer-unavailable" };
            try {
                const out = await w.value.reconcile(operationId);
                return {
                    ok: true,
                    stage: STAGE[out.status],
                    commentId: commentIdOf(out),
                    dispatcher: "not-observed",
                };
            }
            catch (error) {
                const code = error.code;
                return {
                    ok: false,
                    reason: typeof code === "string" ? code : "reconcile-failed",
                };
            }
        },
        /**
         * Read-only: the signed authorizations and commands on an issue, newest kept, each validated
         * against the host's copy of the dispatcher's keys and bound (or not) to this repository and
         * issue. Identifiers and verdicts only: no signature, no key material. Whether the dispatcher
         * accepted, used or refused one is in its own events, not here.
         */
        async inspect(principal, repositoryId, issue) {
            const repository = binding(repositoryId);
            if (!repository)
                return { ok: false, reason: "repository-not-served" };
            if (!Number.isInteger(issue) || issue < 1)
                return { ok: false, reason: "invalid-request" };
            if (!(await admitted(repository, principal, "inspect")))
                return { ok: false, reason: "not-admitted" };
            const pinned = await hook(() => host.pinnedKeys(repository));
            if (!pinned.ok)
                return { ok: false, reason: "host-keys-unavailable" };
            const read = await hook(() => host.comments(repository, issue));
            if (!read.ok)
                return { ok: false, reason: "comments-unreadable" };
            const at = new Date(now());
            const text = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
            const found = [];
            let malformed = 0;
            for (const c of read.value)
                for (const raw of [...m.envelopesInComment(c.body), ...m.commandsInComment(c.body)]) {
                    try {
                        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
                            malformed += 1;
                            continue;
                        }
                        const isCommand = "command" in raw;
                        const inner = ((isCommand
                            ? raw.command
                            : raw.authorization) ?? {});
                        const v = m.validateEnvelope(raw, pinned.value, at);
                        const bound = typeof inner.repository === "string" &&
                            inner.repository.toLowerCase() === full(repository).toLowerCase() &&
                            inner.repositoryId === repository.repositoryId &&
                            (inner.issue === undefined || inner.issue === issue);
                        found.push({
                            commentId: c.commentId,
                            type: isCommand ? "command" : "authorization",
                            id: v.ok ? v.id : null,
                            valid: v.ok,
                            reason: v.ok ? null : v.reason,
                            bound,
                            jobId: text(inner.jobId, /^job-[0-9a-f]{32}$/),
                            action: isCommand ? text(inner.action, /^(cancel|revoke|retry)$/) : null,
                            expiresAt: text(inner.expiresAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/),
                            envelopeDigest: v.ok ? v.envelopeDigest : m.envelopeDigestOf(raw),
                            payloadDigest: v.ok ? v.payloadDigest : null,
                        });
                    }
                    catch {
                        malformed += 1;
                    }
                }
            const LIMIT = 100;
            return {
                ok: true,
                repository: repository.id,
                issue,
                envelopes: found.slice(-LIMIT),
                truncated: found.length > LIMIT,
                malformed,
                note: "verified against the keys this host supplied, which must mirror the dispatcher's; acceptance, use and execution are only what the dispatcher reports",
            };
        },
    };
}
