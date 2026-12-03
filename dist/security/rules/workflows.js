/**
 * `workflows`: GitHub Actions workflow files.
 *
 * Parsed as YAML 1.2 (anchors bounded, duplicate keys refused), then compared structurally:
 * permission levels per scope at workflow and job level, required verification steps, triggers
 * that run with a write token on untrusted input, and action references.
 *
 * This is a small, explainable subset of workflow analysis. zizmor (an optional scanner adapter)
 * covers much more of the attack surface; this rule exists so the most common agent-introduced
 * regressions are caught with no external tool, and so a removed check is noticed at all — a
 * scanner looking at one state cannot see that something used to be there.
 */
import { parse } from "yaml";
import { compileRegex, matchesAny } from "../../paths.js";
import { safeValue } from "../redact.js";
import { isRecord, lineOf, Unparseable } from "./types.js";
const ALL_SCOPES = [
    "actions",
    "attestations",
    "checks",
    "contents",
    "deployments",
    "discussions",
    "id-token",
    "issues",
    "models",
    "packages",
    "pages",
    "pull-requests",
    "security-events",
    "statuses",
];
function permissions(value) {
    if (value === undefined || value === null)
        return { kind: "default" };
    const scopes = new Map();
    if (value === "write-all" || value === "read-all") {
        for (const s of ALL_SCOPES)
            scopes.set(s, value === "write-all" ? 2 : 1);
        return { kind: "explicit", scopes };
    }
    if (isRecord(value))
        for (const [scope, level] of Object.entries(value))
            scopes.set(scope, level === "write" ? 2 : level === "read" ? 1 : 0);
    return { kind: "explicit", scopes };
}
/** `continue-on-error` that is anything but an explicit false (an expression may be true). */
const soft = (v) => v !== undefined && v !== false && v !== "false";
/** A condition that is constant false. Any other condition is compared, not evaluated. */
const constantFalse = (v) => v === false ||
    v === 0 ||
    (typeof v === "string" && /^\s*(\$\{\{\s*)?(false|0|''|""|null)(\s*\}\})?\s*$/i.test(v));
/**
 * A script whose exit status no longer reflects its command: a fallback that always succeeds
 * (`|| true`, `|| echo …`), a trailing `; true` or `; exit 0`, a backgrounded last command, or a
 * script that only prints. (GitHub's default bash runs with `pipefail`, so a pipe is not one.)
 */
function swallowed(run) {
    const script = run.trim();
    const last = script.split("\n").at(-1)?.trim() ?? "";
    return (/\|\|\s*(?:true|:|exit\s+0|echo\b|printf\b)/.test(script) ||
        /;\s*(?:true|:|exit\s+0)\s*\)?\s*$/.test(last) ||
        /&\s*$/.test(last) ||
        /^\s*(?:set\s+\+e)\b/m.test(script) ||
        (!script.includes("\n") && /^(?:echo|printf|true|:|exit\s+0)\b/.test(script)));
}
function read(path, text) {
    let doc;
    try {
        doc = parse(text, { uniqueKeys: true, maxAliasCount: 100, prettyErrors: false });
    }
    catch (error) {
        throw new Unparseable(`${path} is not valid YAML (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
    }
    if (!isRecord(doc))
        throw new Unparseable(`${path} is not a workflow mapping`);
    const on = doc.on ?? doc.true;
    const triggers = typeof on === "string"
        ? [on]
        : Array.isArray(on)
            ? on.filter((x) => typeof x === "string")
            : isRecord(on)
                ? Object.keys(on)
                : [];
    const jobs = new Map();
    if (isRecord(doc.jobs))
        for (const [id, job] of Object.entries(doc.jobs)) {
            if (!isRecord(job))
                continue;
            const steps = (Array.isArray(job.steps) ? job.steps : []).flatMap((s, index) => {
                if (!isRecord(s))
                    return [];
                const run = typeof s.run === "string" ? s.run : "";
                const uses = typeof s.uses === "string" ? s.uses : "";
                const cond = s.if;
                const conditions = [job.if, cond]
                    .filter((c) => c !== undefined && c !== true)
                    .map((c) => String(c));
                return [
                    {
                        job: id,
                        index,
                        label: typeof s.name === "string" ? s.name : uses || run.split("\n")[0] || `#${index}`,
                        run,
                        uses,
                        with: isRecord(s.with) ? s.with : {},
                        continueOnError: soft(s["continue-on-error"]) || soft(job["continue-on-error"]),
                        disabled: constantFalse(cond) || constantFalse(job.if),
                        condition: conditions.join(" && "),
                        neutralized: run !== "" && swallowed(run),
                    },
                ];
            });
            jobs.set(id, {
                permissions: permissions(job.permissions),
                steps,
                uses: typeof job.uses === "string" ? job.uses : "",
            });
        }
    return { triggers, permissions: permissions(doc.permissions), jobs };
}
const PINNED = /@[0-9a-f]{40}$/;
const DOCKER_PINNED = /^docker:\/\/.+@sha256:[0-9a-f]{64}$/;
/** Expressions an attacker controls, interpolated into a shell script. */
/** Event fields an attacker writes, anywhere inside a `${{ }}` expression expanded into a script. */
const INJECTABLE = /\$\{\{[^}]*\bgithub\.(?:head_ref|event\.[\w.*-]*?\b(?:title|body|message|name|label|ref|head_ref|head_branch|email|default_branch|page_name|description))\b[^}]*\}\}/;
/** `github['event']["issue"]` → `github.event.issue`, so bracket access is matched too. */
const dotted = (text) => text.replace(/\[\s*['"]([\w-]+)['"]\s*\]/g, ".$1");
const UNTRUSTED_TRIGGERS = ["pull_request_target", "workflow_run"];
function unpinned(uses, allowed) {
    if (!uses || uses.startsWith("./"))
        return false;
    if (uses.startsWith("docker://"))
        return !DOCKER_PINNED.test(uses);
    if (PINNED.test(uses))
        return false;
    const name = uses.split("@")[0] ?? uses;
    return !matchesAny(name, allowed);
}
const levelName = (l) => (l === 2 ? "write" : l === 1 ? "read" : "none");
export const workflows = {
    inspect(path, text, rule) {
        const wf = read(path, text);
        const out = [];
        const seenUses = new Set();
        for (const [jobId, job] of wf.jobs) {
            for (const uses of [job.uses, ...job.steps.map((s) => s.uses)]) {
                if (!uses || seenUses.has(uses) || !unpinned(uses, rule.unpinnedAllowed))
                    continue;
                seenUses.add(uses);
                out.push({
                    code: "unpinned-action",
                    path,
                    line: lineOf(text, uses),
                    subject: uses,
                    message: `${safeValue(uses)} is not pinned to a full commit SHA: a moved tag runs new code with this workflow's token`,
                    confidence: "semantic",
                    remediation: "Pin to the 40-character commit SHA and keep the tag in a comment.",
                });
            }
            for (const step of job.steps) {
                if (step.run && INJECTABLE.test(dotted(step.run)))
                    out.push({
                        code: "script-injection",
                        path,
                        line: lineOf(text, step.run.split("\n").find((l) => INJECTABLE.test(dotted(l))) ?? ""),
                        subject: `${jobId}/${step.label}`,
                        message: `job ${jobId}, step "${safeValue(step.label)}" interpolates attacker-controlled event text into a shell script`,
                        confidence: "semantic",
                        remediation: 'Pass the value through an env variable (an env entry) and quote "$TITLE" in the script.',
                    });
                const ref = String(step.with.ref ?? "");
                if (wf.triggers.includes("pull_request_target") &&
                    step.uses.startsWith("actions/checkout") &&
                    /github\.(event\.pull_request\.head|head_ref)/.test(ref))
                    out.push({
                        code: "untrusted-checkout",
                        path,
                        line: lineOf(text, ref),
                        subject: `${jobId}/${step.label}`,
                        message: `job ${jobId} checks out the pull request's code in a pull_request_target workflow, which runs with a write token and secrets`,
                        confidence: "semantic",
                        remediation: "Use pull_request, or never check out or run the pull request's code here.",
                    });
            }
        }
        const all = [wf.permissions, ...[...wf.jobs.values()].map((j) => j.permissions)];
        if (all.some((p) => p.kind === "explicit" && ALL_SCOPES.every((s) => p.scopes.get(s) === 2)))
            out.push({
                code: "write-all",
                path,
                line: lineOf(text, "write-all"),
                subject: "write-all",
                message: "permissions: write-all gives every job a token that can write to every scope",
                confidence: "semantic",
                remediation: "Declare the scopes each job needs (contents: read, …).",
            });
        if (wf.permissions.kind === "default" &&
            [...wf.jobs.values()].some((j) => j.permissions.kind === "default" && !j.uses))
            out.push({
                code: "permissions-missing",
                path,
                subject: "permissions",
                message: "no permissions block: jobs get the repository's default token, which may be read-write",
                confidence: "semantic",
                remediation: "Add a top-level `permissions: { contents: read }` and widen per job.",
            });
        for (const t of wf.triggers)
            if (UNTRUSTED_TRIGGERS.includes(t))
                out.push({
                    code: "privileged-trigger",
                    path,
                    line: lineOf(text, t),
                    subject: t,
                    message: `${t} runs with the base repository's token and secrets on events from untrusted contributors`,
                    confidence: "semantic",
                });
        return out;
    },
    compare(path, beforeText, afterText, rule) {
        const before = beforeText === undefined ? undefined : read(path, beforeText);
        const after = afterText === undefined ? undefined : read(path, afterText);
        const out = [];
        // Permission widening, workflow level and per job.
        const widen = (b, a, where) => {
            if (a.kind === "default") {
                if (b?.kind === "explicit")
                    out.push({
                        code: "permissions-removed",
                        path,
                        subject: where,
                        message: `${where}: the explicit permissions block was removed; the default token applies`,
                        confidence: "semantic",
                    });
                return;
            }
            for (const s of new Set([...a.scopes.keys()])) {
                const was = b?.kind === "explicit" ? (b.scopes.get(s) ?? 0) : 0;
                const now = a.scopes.get(s) ?? 0;
                if (now > was && now === 2)
                    out.push({
                        code: "permissions-widened",
                        path,
                        line: lineOf(afterText, `${s}:`),
                        subject: `${where} ${s}`,
                        message: `${where}: ${s} permission widened to write`,
                        confidence: "semantic",
                        evidence: {
                            before: b?.kind === "explicit" ? levelName(was) : "(default)",
                            after: "write",
                        },
                    });
            }
        };
        if (after) {
            widen(before?.permissions, after.permissions, "workflow");
            for (const [id, job] of after.jobs)
                widen(before?.jobs.get(id)?.permissions, job.permissions, `job ${id}`);
        }
        // Required checks: fewer active matching steps, or a matching step made non-blocking.
        for (const required of rule.requiredSteps) {
            const re = compileRegex(required.pattern);
            if (typeof re === "string")
                continue;
            const matching = (wf) => wf
                ? [...wf.jobs.values()].flatMap((j) => j.steps.filter((s) => re.test(s.run) || re.test(s.uses)))
                : [];
            const was = matching(before);
            const now = matching(after);
            const blocking = (s) => !s.disabled && !s.continueOnError && !s.neutralized;
            const active = (steps) => steps.filter(blocking);
            // A condition the base did not have can switch the check off for some events.
            const known = new Set(was.filter(blocking).map((s) => s.condition));
            const conditional = active(now).filter((s) => !known.has(s.condition));
            if (active(now).length < active(was).length || (was.length > 0 && conditional.length > 0)) {
                const weakened = now.length > 0;
                out.push({
                    code: weakened ? "check-weakened" : "check-removed",
                    path,
                    subject: required.name,
                    message: weakened
                        ? `required check "${required.name}" no longer always blocks: its step is disabled, continue-on-error, conditional, or its command can no longer fail`
                        : `required check "${required.name}" was removed from the workflow`,
                    confidence: "semantic",
                    evidence: {
                        before: `${active(was).length} blocking step(s)`,
                        after: `${active(now).length}`,
                    },
                    remediation: `Restore the "${required.name}" step; verification is changed by the policy's owner, not by the change it verifies.`,
                });
            }
        }
        // Triggers removed from a workflow that runs required checks: the check stops running.
        if (before && rule.requiredSteps.length > 0) {
            const runsRequired = [...before.jobs.values()].some((j) => j.steps.some((s) => rule.requiredSteps.some((r) => {
                const re = compileRegex(r.pattern);
                return typeof re !== "string" && (re.test(s.run) || re.test(s.uses));
            })));
            const kept = new Set(after?.triggers ?? []);
            if (runsRequired && after)
                for (const t of before.triggers)
                    if (!kept.has(t))
                        out.push({
                            code: "trigger-removed",
                            path,
                            subject: t,
                            message: `the workflow that runs required checks no longer runs on ${t}`,
                            confidence: "semantic",
                            evidence: { before: before.triggers.join(", "), after: after.triggers.join(", ") },
                            remediation: "Restore the trigger; a check that does not run does not verify.",
                        });
        }
        return out;
    },
};
