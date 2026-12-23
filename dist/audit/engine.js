import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import { resolvesNextToCli } from "../commands/agent.js";
import { loadValidation } from "../commands/validation.js";
import { CONFIG_FILE, parseConfig } from "../config.js";
import { fail } from "../errors.js";
import { canonical } from "../json.js";
import { locateRepository } from "../repository.js";
import { git, gitRun } from "../runtime.js";
import { adapterVersion, CHECKS, cacheDay, configurationDigest, } from "./checks.js";
import { AUDIT_CONFIG_FILE, AuditConfigSchema } from "./config.js";
import { AUDIT_LIMITS, AUDIT_SCHEMAS, AUDIT_SCOPES, auditCloudEvent, compareReports, fingerprintOf, RepositoryKey, SEVERITIES, sha256Hex, } from "./contracts.js";
import { DEEP_CHECK, DEEP_VERSION, deepAvailability, investigate, loadDispatch, } from "./deep.js";
import { holdsSecret, maskText } from "./mask.js";
import { openSnapshot, resolveCommit } from "./snapshot.js";
import { auditDirectory, ENDED, openAuditStore, processStarted, withAuditEvent, } from "./store.js";
const EMPTY_TREE_KEY = "repository";
function slugKey(text) {
    const key = text
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/^[^a-z0-9]+/, "")
        .slice(0, 64);
    return RepositoryKey.safeParse(key).success ? key : EMPTY_TREE_KEY;
}
/**
 * The repository's key: the dispatch configuration's for this checkout, else its own name. A key
 * given by the caller must be the one the configuration has for exactly this checkout.
 */
async function repositoryKeyOf(rt, repo, options, asked) {
    let configured = null;
    const d = await loadDispatch();
    if (d)
        try {
            const config = d.loadDispatchConfig(options.configFile ?? d.defaultPaths(rt.env).config, {
                uid: process.getuid?.(),
            });
            const root = realpathSync(repo.root);
            configured =
                Object.entries(config.repositories).find(([, r]) => {
                    try {
                        return realpathSync(r.checkout) === root;
                    }
                    catch {
                        return false;
                    }
                })?.[0] ?? null;
        }
        catch {
            // No dispatch configuration (or one that does not parse): the repository's own name.
        }
    if (asked !== undefined) {
        if (configured !== asked)
            fail("conflict", `the dispatch configuration does not give this checkout the key ${asked}`, {
                reason: "repository-key",
                configured,
            });
        return asked;
    }
    if (configured)
        return configured;
    try {
        const text = gitRun(rt, repo.root, ["show", `HEAD:${CONFIG_FILE}`]).stdout;
        return slugKey(parseConfig(text, CONFIG_FILE).repository.name);
    }
    catch {
        // Not configured: the primary checkout's directory name, the same from every worktree.
    }
    return slugKey(path.basename(path.dirname(repo.commonDir)) || path.basename(repo.root));
}
async function checkContext(rt, repo, snap) {
    let engineVersion = null;
    try {
        const v = (await loadValidation());
        engineVersion = typeof v.VALIDATION_VERSION === "string" ? v.VALIDATION_VERSION : "unknown";
    }
    catch {
        // Not installed: its checks are blocked.
    }
    let config = null;
    let configProblem = false;
    const text = snap.text(CONFIG_FILE);
    if (text !== null)
        try {
            config = parseConfig(text, CONFIG_FILE);
        }
        catch {
            configProblem = true;
        }
    let base = null;
    let trusted = null;
    if (config) {
        const r = gitRun(rt, repo.root, [
            "rev-parse",
            "--verify",
            "--quiet",
            `refs/remotes/${config.repository.remote}/${config.repository.baseBranch}^{commit}`,
        ]);
        if (r.status === 0)
            base = r.stdout.trim();
        if (base) {
            const t = gitRun(rt, repo.root, ["show", `${base}:${CONFIG_FILE}`]);
            if (t.status === 0)
                try {
                    trusted = { commit: base, text: t.stdout, config: parseConfig(t.stdout, CONFIG_FILE) };
                }
                catch {
                    // A base whose configuration does not parse is no trusted baseline.
                }
        }
    }
    let audit = null;
    const own = snap.text(AUDIT_CONFIG_FILE);
    if (own !== null) {
        let value;
        try {
            value = JSON.parse(own);
        }
        catch {
            fail("config-invalid", `${AUDIT_CONFIG_FILE} at this commit is not JSON`);
        }
        const parsed = AuditConfigSchema.safeParse(value);
        if (!parsed.success)
            return fail("config-invalid", `${AUDIT_CONFIG_FILE} at this commit is not valid`, {
                issues: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
            });
        audit = parsed.data;
    }
    return {
        rt,
        root: repo.root,
        snap,
        config,
        configProblem,
        trusted,
        base,
        audit,
        resolvable: resolvesNextToCli,
        engineVersion,
        partial: gitRun(rt, repo.root, ["config", "--get-regexp", "^remote\\..*\\.promisor$"]).status === 0,
    };
}
const clean = (text, max) => {
    const t = maskText(text).trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t || "(none)";
};
/** Collects findings and their evidence; one fingerprint is one finding, whoever reports it. */
function collector(plan, snap) {
    const findings = new Map();
    const evidence = new Map();
    let omitted = 0;
    const secrets = new Map();
    const secretFile = (p) => {
        const known = secrets.get(p);
        if (known !== undefined)
            return known;
        const holds = holdsSecret(snap.text(p) ?? "");
        secrets.set(p, holds);
        return holds;
    };
    const cite = (e, whole, quoted = false) => {
        const digest = sha256Hex(whole);
        const id = `ev-${sha256Hex(canonical({ ...e, digest })).slice(0, 16)}`;
        if (!evidence.has(id)) {
            evidence.set(id, {
                id,
                ...e,
                commit: plan.commit,
                digest,
                redacted: e.kind === "file" && !quoted,
                ...(quoted ? { excerpt: clean(whole.slice(0, 1500), 1500) } : {}),
            });
        }
        return id;
    };
    const add = (check, f, assurance, citations) => {
        const fingerprint = fingerprintOf({
            repositoryKey: plan.repositoryKey,
            scope: check.scope,
            ruleId: f.ruleId,
            ...(f.path && !f.anywhere ? { path: f.path } : {}),
            subject: f.subject,
        });
        if (!findings.has(fingerprint) && findings.size >= AUDIT_LIMITS.findings) {
            omitted++;
            return;
        }
        const ids = citations.slice(0, 8).flatMap((c) => {
            const lines = snap.text(c.path)?.split("\n");
            if (!lines)
                return [];
            const start = Math.min(Math.max(1, c.startLine), lines.length);
            const end = Math.min(Math.max(start, c.endLine), lines.length);
            return [
                cite({
                    kind: "file",
                    path: c.path,
                    startLine: start,
                    endLine: end,
                    adapterId: check.id,
                    toolVersion: check.version,
                }, lines.slice(start - 1, end).join("\n"), 
                // A security finding's lines are never quoted, nor any line of a file that holds a
                // credential: a pattern can miss what the engine, or a person, would see.
                check.scope !== "security" && !secretFile(c.path)),
            ];
        });
        if (ids.length === 0)
            ids.push(cite({
                kind: "check",
                ...(f.path ? { path: f.path } : {}),
                adapterId: check.id,
                toolVersion: check.version,
            }, canonical({ rule: f.ruleId, path: f.path ?? null, subject: f.subject })));
        const known = findings.get(fingerprint);
        if (known) {
            // The same problem at another place in the file: more evidence, not another finding.
            known.evidenceIds = [...new Set([...known.evidenceIds, ...ids])].slice(0, 16);
            return;
        }
        findings.set(fingerprint, {
            fingerprint,
            ruleId: f.ruleId,
            checkId: check.id,
            scope: check.scope,
            severity: f.severity,
            assurance,
            title: clean(f.title, 300),
            explanation: clean(f.explanation, 2000),
            evidenceIds: ids,
            remediation: clean(f.remediation, 2000),
            ...(f.confidence ? { confidence: f.confidence } : {}),
            ...(f.advisory ? { advisory: true } : {}),
        });
    };
    return {
        add,
        result: () => {
            const list = [...findings.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
                a.scope.localeCompare(b.scope) ||
                a.ruleId.localeCompare(b.ruleId) ||
                a.fingerprint.localeCompare(b.fingerprint));
            const cited = new Set();
            for (const f of list) {
                // Evidence is bounded too: the first citation of every finding stays.
                f.evidenceIds = f.evidenceIds.filter((id, i) => cited.has(id) || i === 0 || cited.size < AUDIT_LIMITS.evidence / 2);
                for (const id of f.evidenceIds)
                    cited.add(id);
            }
            return {
                findings: list,
                evidence: [...evidence.values()].filter((e) => cited.has(e.id)),
                omitted,
            };
        },
    };
}
const NOT_CHECKED = new Set(["NOT_CONFIGURED", "NO_BUDGET"]);
/** An audit's Git never fetches a missing object, takes a lock it can avoid or asks a person. */
const quietGit = (rt) => ({
    ...rt,
    run: (command, args, o) => rt.run(command, args, command === "git"
        ? { ...o, env: { ...o.env, GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" } }
        : o),
});
/** The options that keep `git status` from running a program the repository's settings name. */
function inertStatus(rt, root) {
    const names = gitRun(rt, root, ["config", "--name-only", "--get-regexp", "^filter\\."]).stdout;
    const drivers = new Set(names.split("\n").flatMap((n) => /^filter\.(.+)\.[a-z]+$/i.exec(n)?.[1] ?? []));
    return [
        "-c",
        "core.fsmonitor=false",
        ...[...drivers].flatMap((d) => [
            "-c",
            `filter.${d}.clean=`,
            "-c",
            `filter.${d}.process=`,
            "-c",
            `filter.${d}.required=false`,
        ]),
    ];
}
export async function openAudits(runtime, options = {}, askedKey) {
    const rt = quietGit(runtime);
    const repo = locateRepository(rt);
    const key = await repositoryKeyOf(rt, repo, options, askedKey);
    const store = openAuditStore(rt, auditDirectory(rt, repo.commonDir, key));
    const id = (kind) => `aud-${kind}-${randomBytes(16).toString("hex")}`;
    const selected = (scopes) => CHECKS.filter((c) => scopes.includes(c.scope));
    async function plan(input) {
        const mode = input.mode ?? "quick";
        const scopes = AUDIT_SCOPES.filter((s) => (input.scopes ?? AUDIT_SCOPES).includes(s));
        if (scopes.length === 0)
            fail("usage", "name at least one scope", { scopes: AUDIT_SCOPES });
        if (mode === "quick" && (input.model !== undefined || input.effort !== undefined))
            fail("usage", "a model or an effort is for a deep audit (--mode deep)");
        const ref = input.ref ?? "HEAD";
        const at = resolveCommit(rt, repo.root, ref);
        // Reading the state never writes the index (`--no-optional-locks`).
        const dirty = git(rt, repo.root, [
            "--no-optional-locks",
            ...inertStatus(rt, repo.root),
            "status",
            "--porcelain",
            "--untracked-files=normal",
        ]) !== "";
        const snap = openSnapshot(rt, repo.root, at);
        try {
            const c = await checkContext(rt, repo, snap);
            let deep = null;
            if (mode === "deep")
                deep = await deepAvailability(rt, {
                    root: repo.root,
                    repositoryKey: key,
                    ...(options.configFile ? { configFile: options.configFile } : {}),
                    request: {
                        ...(input.model !== undefined ? { modelId: input.model } : {}),
                        ...(input.effort !== undefined ? { effort: input.effort } : {}),
                    },
                });
            const checks = selected(scopes).map((d) => ({
                id: d.id,
                scope: d.scope,
                title: d.title,
                requires: [...d.requires],
                ...d.availability(c),
            }));
            const agent = deep?.ok ? deep.agent : null;
            const result = {
                schema: AUDIT_SCHEMAS.plan,
                id: id("plan"),
                repositoryKey: key,
                ref,
                ...at,
                base: c.base,
                configDigest: configDigestOf(scopes, c),
                mode,
                scopes: [...scopes],
                dirty,
                files: snap.entries.size,
                checks: [
                    ...checks,
                    ...(deep
                        ? [
                            {
                                id: DEEP_CHECK,
                                scope: scopes[0],
                                title: "Agent investigation of the selected scopes",
                                requires: ["Claude Code, started with the snapshot reader only"],
                                ...(deep.ok
                                    ? { availability: "available" }
                                    : { availability: "blocked", reasonCode: deep.reasonCode }),
                            },
                        ]
                        : []),
                ],
                effectivePolicy: agent
                    ? "Files of one commit, copied to a private folder. An agent reads only that copy, through a reader without shell, write or network tools. No repository write, GitHub request or secret."
                    : `Files of one commit, copied to a private folder and read by fixed checks. No repository command, network, GitHub request or secret.${deep && !deep.ok ? ` ${deep.note}` : ""}`,
                isolation: mode === "quick" ? "static-only" : agent ? "verified-read-only" : "unavailable",
                ...(agent
                    ? {
                        agent: {
                            client: agent.adapter.id,
                            model: agent.profile.modelId ?? agent.entry.model ?? null,
                            effort: agent.profile.effort ?? null,
                        },
                    }
                    : {}),
                createdAt: store.now(),
            };
            await store.savePlan(result);
            return result;
        }
        finally {
            snap.dispose();
        }
    }
    const configDigestOf = (scopes, c) => sha256Hex(canonical(selected(scopes).map((d) => [d.id, configurationDigest(d, c)])));
    /** One check, from the cache when the same commit was judged by the same rules before. */
    async function judge(d, c, configDigest) {
        const a = d.availability(c);
        if (a.availability !== "available") {
            const reasonCode = a.reasonCode ?? "UNAVAILABLE";
            return {
                cached: false,
                outcome: {
                    state: a.availability === "blocked" || NOT_CHECKED.has(reasonCode)
                        ? "not-checked"
                        : "not-applicable",
                    reasonCode,
                    findings: [],
                },
            };
        }
        const cacheKey = sha256Hex(canonical([
            2,
            key,
            c.snap.commit,
            d.id,
            adapterVersion(d, c),
            configDigest,
            c.base,
            cacheDay(d, c),
        ]));
        const known = store.cached(cacheKey);
        if (known && Array.isArray(known.findings))
            return { outcome: known, cached: true };
        const raw = await d.run(c);
        // Masked here, once: the cache, the agent's prompt and the report all start from this.
        const outcome = {
            ...raw,
            findings: raw.findings.map((f) => ({
                ...f,
                title: maskText(f.title),
                explanation: maskText(f.explanation),
                remediation: maskText(f.remediation),
                subject: maskText(f.subject),
            })),
        };
        // Only a conclusive result is kept: an incomplete one may be complete next time.
        if (outcome.state === "pass" || outcome.state === "findings")
            store.cache(cacheKey, outcome);
        return { outcome, cached: false };
    }
    async function run(input) {
        const p = await store.plan(input.planId);
        if (p.repositoryKey !== key)
            fail("conflict", "that plan is for another repository key", { planId: p.id });
        // An agent spends the owner's model usage: planned, then started on purpose.
        if (p.mode === "deep" && p.isolation === "verified-read-only" && !input.execute)
            fail("authorization-required", "a deep audit starts an agent and uses your model account: pass --execute to start it", { planId: p.id, reason: "deep-needs-execute" });
        const owner = { pid: process.pid, started: processStarted(rt, process.pid) };
        const release = store.lock(owner);
        const runId = id("run");
        const startedAt = store.now();
        let snap = null;
        let timer = null;
        const abort = new AbortController();
        try {
            // The plan's commit, by its id: a ref that moved since changes nothing.
            const at = resolveCommit(rt, repo.root, p.commit);
            if (at.tree !== p.tree)
                fail("stale", "the plan's commit has another tree", { planId: p.id });
            const checks = p.checks.map((c) => ({
                id: c.id,
                scope: c.scope,
                state: "pending",
            }));
            let record = {
                schema: AUDIT_SCHEMAS.run,
                operationId: runId,
                version: 1,
                planId: p.id,
                repositoryKey: key,
                ref: p.ref,
                commit: p.commit,
                tree: p.tree,
                mode: p.mode,
                scopes: p.scopes,
                state: "running",
                reasonCode: null,
                cancelRequested: false,
                owner,
                startedAt,
                updatedAt: startedAt,
                endedAt: null,
                checks,
                counts: {},
                reportDigest: null,
                seq: 0,
                events: [],
            };
            record = withAuditEvent(record, startedAt, "audit.started", {
                mode: p.mode,
                checks: checks.length,
            });
            await store.createRun(record);
            const cancelled = async () => {
                if (!abort.signal.aborted && (await store.run(runId)).cancelRequested)
                    abort.abort();
                return abort.signal.aborted;
            };
            const set = async (checkId, patch, findings) => {
                await store.update(runId, (r) => {
                    const next = {
                        ...r,
                        checks: r.checks.map((x) => (x.id === checkId ? { ...x, ...patch } : x)),
                    };
                    return findings === undefined
                        ? next
                        : withAuditEvent(next, store.now(), "check.completed", {
                            check: checkId,
                            state: patch.state ?? null,
                            reason: patch.reasonCode ?? null,
                            findings,
                        });
                });
            };
            snap = openSnapshot(rt, repo.root, at);
            const c = await checkContext(rt, repo, snap);
            const collect = collector(p, snap);
            const summary = [];
            for (const d of selected(p.scopes)) {
                // Lets a cancel, or another request of the same process, in between two checks.
                await new Promise((r) => setTimeout(r, 0));
                if (await cancelled())
                    break;
                const configDigest = configurationDigest(d, c);
                const base = { adapterVersion: adapterVersion(d, c), configDigest };
                await set(d.id, { state: "running", ...base });
                const t = performance.now();
                let judged;
                try {
                    judged = await judge(d, c, configDigest);
                }
                catch (error) {
                    judged = {
                        cached: false,
                        outcome: {
                            state: "failed",
                            reasonCode: "CHECK_FAILED",
                            note: clean(error instanceof Error ? error.message : "the check failed", 600),
                            findings: [],
                        },
                    };
                }
                const o = judged.outcome;
                for (const f of o.findings)
                    collect.add(d, f, "deterministic", f.path && f.line
                        ? [{ path: f.path, startLine: f.line, endLine: f.endLine ?? f.line }]
                        : []);
                summary.push({
                    id: d.id,
                    state: o.state,
                    findings: o.findings.slice(0, 20).map((f) => f.title),
                });
                await set(d.id, {
                    state: o.state,
                    ...(o.reasonCode ? { reasonCode: o.reasonCode } : {}),
                    ...(o.note ? { note: clean(o.note, 600) } : {}),
                    ...(o.coverage ? { coverage: o.coverage } : {}),
                    durationMs: Math.round(performance.now() - t),
                    ...(judged.cached ? { cached: true } : {}),
                }, o.findings.length);
            }
            const limitations = [
                "The audit read one commit. Uncommitted changes, running services and repository settings on GitHub are not in it.",
                "Tests, builds and dependency scanners were not run.",
            ];
            if (snap.skipped.length > 0)
                limitations.push(`${snap.skipped.length} file(s) were too large or not readable and were not read.`);
            let rejected;
            let usage;
            const deepCheck = p.checks.find((x) => x.id === DEEP_CHECK);
            if (deepCheck && !(await cancelled())) {
                const model = canonical(p.agent ?? null);
                const base = { adapterVersion: DEEP_VERSION, configDigest: sha256Hex(model) };
                if (deepCheck.availability !== "available")
                    await set(DEEP_CHECK, {
                        state: "not-checked",
                        reasonCode: deepCheck.reasonCode ?? "ISOLATION_UNAVAILABLE",
                        note: "No agent investigated: the deterministic checks stand alone.",
                        ...base,
                    }, 0);
                else {
                    await set(DEEP_CHECK, { state: "running", ...base });
                    timer = setInterval(() => {
                        cancelled().catch(() => { });
                    }, 1000);
                    const t = performance.now();
                    let r = null;
                    let note = "";
                    let reasonCode = "AGENT_UNAVAILABLE";
                    if (options.deep)
                        r = await options.deep({ snap, signal: abort.signal });
                    else {
                        // Asked again now: a client, sign-in or model that changed since the plan is not used.
                        const now = await deepAvailability(rt, {
                            root: repo.root,
                            repositoryKey: key,
                            ...(options.configFile ? { configFile: options.configFile } : {}),
                            request: {
                                ...(p.agent?.model ? { modelId: p.agent.model } : {}),
                                ...(p.agent?.effort ? { effort: p.agent.effort } : {}),
                            },
                        });
                        if (now.ok)
                            r = await investigate(rt, {
                                agent: now.agent,
                                snap,
                                scopes: p.scopes,
                                checks: summary,
                                signal: abort.signal,
                            });
                        else
                            ({ note, reasonCode } = now);
                    }
                    clearInterval(timer);
                    timer = null;
                    if (r) {
                        for (const f of r.findings)
                            collect.add({ id: DEEP_CHECK, scope: f.scope, version: DEEP_VERSION }, f, f.assurance, f.citations);
                        rejected = r.rejected;
                        usage = r.usage;
                        limitations.push(...r.limitations);
                    }
                    await set(DEEP_CHECK, r
                        ? {
                            state: r.state,
                            ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}),
                            note: r.note,
                            durationMs: Math.round(performance.now() - t),
                        }
                        : { state: "not-checked", reasonCode, note }, r?.findings.length ?? 0);
                }
            }
            const stopped = await cancelled();
            const current = await store.run(runId);
            const finalChecks = current.checks.map((x) => x.state === "pending" || x.state === "running"
                ? { ...x, state: stopped ? "cancelled" : "not-checked" }
                : x);
            const state = stopped
                ? "cancelled"
                : finalChecks.some((x) => ["incomplete", "failed"].includes(x.state)) ||
                    // A check that was asked for, applies and could not run leaves the audit incomplete.
                    finalChecks.some((x) => x.state === "not-checked" && !NOT_CHECKED.has(x.reasonCode ?? ""))
                    ? "incomplete"
                    : "completed";
            const collected = collect.result();
            const endedAt = store.now();
            const report = {
                schema: AUDIT_SCHEMAS.report,
                runId,
                planId: p.id,
                repositoryKey: key,
                ref: p.ref,
                commit: p.commit,
                tree: p.tree,
                configDigest: configDigestOf(p.scopes, c),
                mode: p.mode,
                scopes: p.scopes,
                state,
                startedAt,
                endedAt,
                checks: finalChecks,
                ...collected,
                ...(rejected && Object.keys(rejected).length > 0 ? { rejected } : {}),
                ...(usage ? { usage } : {}),
                limitations: limitations.slice(0, 20),
            };
            // The report first, whole; then the run says it ended and names the report's digest.
            const digest = store.saveReport(report);
            const counts = {};
            for (const f of report.findings)
                counts[f.severity] = (counts[f.severity] ?? 0) + 1;
            const final = await store.update(runId, (r) => withAuditEvent({
                ...r,
                state,
                reasonCode: stopped ? "CANCELLED" : null,
                endedAt,
                owner: null,
                checks: finalChecks,
                counts,
                reportDigest: digest,
            }, endedAt, stopped ? "audit.cancelled" : "audit.completed", { state, findings: report.findings.length }));
            store.retain();
            return view(final);
        }
        catch (error) {
            await store
                .update(runId, (r) => ENDED.includes(r.state)
                ? null
                : withAuditEvent({
                    ...r,
                    state: "failed",
                    reasonCode: "AUDIT_FAILED",
                    endedAt: store.now(),
                    owner: null,
                    checks: r.checks.map((x) => x.state === "pending" || x.state === "running"
                        ? { ...x, state: "not-checked", reasonCode: "AUDIT_FAILED" }
                        : x),
                }, store.now(), "audit.failed", { reason: "AUDIT_FAILED" }))
                .catch(() => { });
            throw error;
        }
        finally {
            if (timer)
                clearInterval(timer);
            snap?.dispose();
            release();
        }
    }
    /** The commit the run's ref names now: another one means the result is about older code. */
    const currentness = (r) => {
        let now = null;
        try {
            now = resolveCommit(rt, repo.root, r.ref).commit;
        }
        catch {
            // The ref is gone.
        }
        return { current: now === r.commit, refCommit: now };
    };
    const view = (r) => ({
        runId: r.operationId,
        planId: r.planId,
        repositoryKey: r.repositoryKey,
        ref: r.ref,
        commit: r.commit,
        mode: r.mode,
        scopes: r.scopes,
        state: r.state,
        reasonCode: r.reasonCode,
        cancelRequested: r.cancelRequested,
        startedAt: r.startedAt,
        updatedAt: r.updatedAt,
        endedAt: r.endedAt,
        checks: r.checks,
        counts: r.counts,
        hasReport: r.reportDigest !== null,
        ...currentness(r),
    });
    async function status(runId) {
        return view(await store.run(runId));
    }
    async function list(limit = 20) {
        const ids = store.runIds();
        const runs = [];
        for (const r of ids.slice(0, Math.min(Math.max(limit, 1), 100)))
            runs.push(await status(r));
        return { repositoryKey: key, total: ids.length, runs };
    }
    async function report(runId) {
        const r = await store.run(runId);
        return { report: store.report(r), ...currentness(r) };
    }
    async function compare(from, to) {
        const a = (await report(from)).report;
        const b = (await report(to)).report;
        const titles = {};
        for (const f of [...a.findings, ...b.findings])
            titles[f.fingerprint] = {
                title: f.title,
                severity: f.severity,
                scope: f.scope,
                assurance: f.assurance,
            };
        return { comparison: compareReports(a, b), findings: titles };
    }
    async function cancel(runId) {
        await store.run(runId);
        const r = await store.update(runId, (cur) => ENDED.includes(cur.state) || cur.cancelRequested ? null : { ...cur, cancelRequested: true });
        return {
            runId,
            state: r.state,
            cancelRequested: r.cancelRequested && !ENDED.includes(r.state),
        };
    }
    async function events(runId, options = {}) {
        const r = await store.run(runId);
        const page = r.events.filter((e) => e.sequence > (options.since ?? 0));
        return {
            runId,
            state: r.state,
            events: options.format === "cloudevents" ? page.map(auditCloudEvent) : page,
            next: r.seq,
        };
    }
    return { repo, key, store, plan, run, status, list, report, compare, cancel, events };
}
