import { AUDIT_MODES, AUDIT_SCOPES, PlanId, RunId, } from "../audit/contracts.js";
import { loadDispatch } from "../audit/deep.js";
import { openAudits } from "../audit/engine.js";
import { draftRemediation } from "../audit/remediation.js";
import { EXIT, fail } from "../errors.js";
/**
 * `comforge audit`: repository health audits (issue #216). Every action but `run` and `cancel`
 * only reads (a plan and a run are recorded in the user's own state directory). Nothing here
 * writes the repository or GitHub, and a result authorizes nothing.
 */
export const AUDIT_ACTIONS = [
    "plan",
    "run",
    "status",
    "list",
    "report",
    "compare",
    "cancel",
    "events",
    "draft",
    "handoff",
];
export const AUDIT_ACTION_FLAGS = {
    plan: ["--scopes", "--ref", "--mode", "--model", "--effort"],
    run: ["--plan-id", "--execute"],
    status: ["--run-id"],
    list: ["--limit"],
    report: ["--run-id"],
    compare: ["--from", "--to"],
    cancel: ["--run-id"],
    events: ["--run-id", "--since", "--format"],
    draft: ["--run-id", "--findings"],
    handoff: ["--run-id", "--client"],
};
/** Every action takes these: the configuration the dispatcher uses, and the key to check. */
export const AUDIT_COMMON_FLAGS = ["--config", "--repository"];
export async function audit(rt, o, engine = {}) {
    const id = (value, flag, schema) => {
        const r = schema.safeParse(value);
        return r.success ? r.data : fail("usage", `audit ${o.action} needs ${flag}`, { flag });
    };
    // Arguments first: a usage error opens nothing.
    const scopes = o.scopes?.map((s) => AUDIT_SCOPES.includes(s)
        ? s
        : fail("usage", `--scopes takes ${AUDIT_SCOPES.join(", ")}`, { unknown: s }));
    if (o.mode !== undefined && !AUDIT_MODES.includes(o.mode))
        fail("usage", `--mode is ${AUDIT_MODES.join(" or ")}`);
    if (o.format !== undefined && !["journal", "cloudevents"].includes(o.format))
        fail("usage", "--format is journal or cloudevents");
    const since = o.since === undefined ? undefined : Number(o.since);
    if (since !== undefined && (!Number.isSafeInteger(since) || since < 0))
        fail("usage", "--since is the sequence number of the last event you have");
    const audits = await openAudits(rt, { ...engine, ...(o.config ? { configFile: o.config } : {}) }, o.repository);
    const result = (value, exit) => ({
        result: { action: o.action, ...value },
        ...(exit === undefined ? {} : { exit }),
    });
    switch (o.action) {
        case "plan":
            return result({
                plan: await audits.plan({
                    ...(o.ref !== undefined ? { ref: o.ref } : {}),
                    ...(scopes ? { scopes } : {}),
                    ...(o.mode ? { mode: o.mode } : {}),
                    ...(o.model !== undefined ? { model: o.model } : {}),
                    ...(o.effort !== undefined ? { effort: o.effort } : {}),
                }),
            });
        case "run": {
            const run = await audits.run({
                planId: id(o.planId, "--plan-id", PlanId),
                execute: o.execute === true,
            });
            // Findings are a result, not a failure. An audit that did not finish is never a success.
            return result({ run }, run.state === "completed" ? EXIT.ok : EXIT.incomplete);
        }
        case "status":
            return result({ run: await audits.status(id(o.runId, "--run-id", RunId)) });
        case "list":
            return result(await audits.list(o.limit));
        case "report":
            return result(await audits.report(id(o.runId, "--run-id", RunId)));
        case "compare":
            return result(await audits.compare(id(o.from, "--from", RunId), id(o.to, "--to", RunId)));
        case "cancel":
            return result(await audits.cancel(id(o.runId, "--run-id", RunId)));
        case "events":
            return result(await audits.events(id(o.runId, "--run-id", RunId), {
                ...(since !== undefined ? { since } : {}),
                ...(o.format ? { format: o.format } : {}),
            }));
        case "draft": {
            const r = await audits.report(id(o.runId, "--run-id", RunId));
            return result({ draft: draftRemediation(r.report, o.findings ?? []), current: r.current });
        }
        case "handoff": {
            const r = await audits.report(id(o.runId, "--run-id", RunId));
            const d = await loadDispatch();
            if (!d)
                return fail("usage", "a handoff needs @comforge/dispatch 0.9.0 or later");
            const client = d.HANDOFF_CLIENTS.includes(o.client ?? "generic")
                ? (o.client ?? "generic")
                : fail("usage", `--client is ${d.HANDOFF_CLIENTS.join(", ")}`);
            const facts = {
                schema: d.HANDOFF_SCHEMA,
                repositoryKey: audits.key,
                auditRunId: r.report.runId,
                baseSha: r.report.commit,
                candidateSha: r.report.commit,
                checkout: audits.repo.root,
                checkpoint: `audit-${r.report.state}`,
                reasonCode: r.report.state,
                dirtySummary: { tracked: 0, untracked: 0, paths: [] },
                validation: { status: "not-run" },
                artifactRefs: [],
                knowledgeRefs: [],
                excerpts: r.report.findings.slice(0, 20).map((f) => {
                    const e = r.report.evidence.find((x) => x.id === f.evidenceIds[0]);
                    return d.handoffText(`[${f.severity}, ${f.assurance}] ${f.title}${e?.path ? ` (${e.path}${e.startLine ? `:${e.startLine}` : ""})` : ""}`);
                }),
                recovery: "check the findings against the source at that commit and report which hold",
                readOnly: true,
            };
            const handoff = d.ManualHandoffSchema.parse({
                ...facts,
                id: d.handoffId(facts),
                createdAt: new Date(rt.now()).toISOString(),
                state: r.current ? "preview" : "stale",
            });
            return result({ handoff, prompt: d.renderHandoff(handoff, client), ready: r.current });
        }
    }
}
/** Human output; `--json` prints the records themselves. */
export function renderAudit(result) {
    const lines = [];
    const short = (sha) => String(sha).slice(0, 12);
    if (result.plan) {
        const p = result.plan;
        lines.push(`audit plan ${p.id}`, `  ${p.repositoryKey} at ${p.ref} (${short(p.commit)}), ${p.mode}, ${p.files} files${p.dirty ? "; uncommitted changes are not included" : ""}`, `  ${p.effectivePolicy}`);
        for (const c of p.checks)
            lines.push(`  ${String(c.availability).padEnd(14)} ${c.id}${c.reasonCode ? ` (${c.reasonCode})` : ""}`);
        lines.push(`run it: comforge audit run --plan-id ${p.id}${p.mode === "deep" ? " --execute" : ""}`);
    }
    else if (result.run) {
        const r = result.run;
        lines.push(`audit ${r.runId}: ${r.state}${r.reasonCode ? ` (${r.reasonCode})` : ""} at ${short(r.commit)}${r.current === false ? ", which the ref no longer names" : ""}`);
        for (const c of r.checks) {
            const v = c.coverage;
            lines.push(`  ${String(c.state).padEnd(14)} ${c.id}${v ? ` ${v.checked}/${v.expected}` : ""}${c.reasonCode ? ` (${c.reasonCode})` : ""}`);
        }
        const counts = Object.entries(r.counts);
        lines.push(`findings: ${counts.length > 0 ? counts.map(([k, n]) => `${n} ${k}`).join(", ") : "none reported"} (comforge audit report --run-id ${r.runId})`);
    }
    else if (result.report) {
        const r = result.report;
        lines.push(`audit report ${r.runId}: ${r.state} at ${short(r.commit)}`);
        const evidence = new Map(r.evidence.map((e) => [e.id, e]));
        for (const f of r.findings) {
            const e = evidence.get(f.evidenceIds[0] ?? "");
            lines.push(`${String(f.severity).toUpperCase()} ${f.title} [${f.assurance}]`, `  ${e?.path ?? f.checkId}${e?.startLine ? `:${e.startLine}` : ""}  ${String(f.fingerprint).slice(0, 12)}`, `  fix: ${f.remediation}`);
        }
        for (const l of r.limitations)
            lines.push(`note: ${l}`);
    }
    else if (result.comparison) {
        const c = result.comparison;
        const titles = result.findings;
        lines.push(`audit comparison ${short(c.previousCommit)} → ${short(c.currentCommit)}${c.comparable ? "" : " (not every check is comparable)"}`);
        for (const k of ["introduced", "persistent", "resolved", "unknown"])
            for (const f of c[k] ?? [])
                lines.push(`  ${k.padEnd(10)} ${titles[f]?.title ?? f}`);
    }
    else if (result.draft)
        return `${result.draft.body}`;
    else if (typeof result.prompt === "string")
        return result.prompt;
    else if (Array.isArray(result.runs)) {
        lines.push(`${result.repositoryKey}: ${result.total} audit(s)`);
        for (const r of result.runs)
            lines.push(`  ${r.runId} ${String(r.state).padEnd(10)} ${short(r.commit)} ${r.mode} ${r.startedAt}`);
    }
    else
        return `${JSON.stringify(result, null, 2)}\n`;
    return `${lines.join("\n")}\n`;
}
