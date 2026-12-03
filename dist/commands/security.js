import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { readWorkingConfig } from "../config.js";
import { CliError, EXIT, fail } from "../errors.js";
import { canonical } from "../json.js";
import { loadValidation } from "./validation.js";
/**
 * `comforge security`: the security engine of `@comforge/validation` (optional, loaded on first
 * use).
 *
 * - `check` judges a change: the staged index against HEAD, or with `--base REF` the committed
 *   HEAD against a trusted base. The policy and baseline come from the base side, never from the
 *   change.
 * - `validate` inspects the working tree against its own policy and baseline.
 * - `explain` describes a rule type or finding code. `doctor` reports readiness (policy, baseline,
 *   scanners). `baseline` prints a proposed baseline for the current findings.
 *
 * Read-only on the repository: it never edits, suppresses or fixes anything, and `baseline`
 * prints a proposal instead of writing one. Offline by default; scanners are optional and run only
 * as the trusted policy configures them.
 */
export const SECURITY_ACTIONS = ["check", "validate", "explain", "doctor", "baseline"];
const MAX_SARIF_BYTES = 32 * 1024 * 1024;
const SECURITY_EXPORTS = [
    "runSecurity",
    "securityExitStatus",
    "parseSecurityPolicy",
    "parseBaseline",
    "proposeBaseline",
    "explain",
    "resolveBinary",
    "SecurityInputError",
];
/** Loads `@comforge/validation` and requires the security engine (0.3.0 and later). */
export async function loadSecurity(loader) {
    const mod = (await loadValidation(loader));
    const missing = SECURITY_EXPORTS.filter((name) => mod[name] === undefined);
    if (missing.length > 0)
        return fail("io", `@comforge/validation is installed but has no security engine (missing ${missing.join(", ")}): install the version this CLI pins as its peer`, { reason: "validation-incompatible", package: "@comforge/validation", missing });
    return mod;
}
function repositoryRoot(rt) {
    const r = rt.run("git", ["rev-parse", "--show-toplevel"], { cwd: rt.cwd, env: rt.env });
    return r.status === 0 ? r.stdout.trim() : rt.cwd;
}
function repositoryName(root) {
    try {
        const c = readWorkingConfig(root);
        return `${c.repository.owner}/${c.repository.name}`;
    }
    catch {
        return undefined;
    }
}
export async function security(rt, o) {
    const v = await loadSecurity();
    if (o.action === "explain") {
        if (!o.query)
            fail("usage", "security explain <TYPE|TYPE/CODE|CODE>");
        const entries = v.explain(o.query);
        if (entries.length === 0)
            fail("not-found", `nothing is called "${o.query}"`, { types: v.CATALOG.map((t) => t.type) });
        return { result: { explain: o.query, entries } };
    }
    const root = repositoryRoot(rt);
    const repo = v.openRepository(root, {
        git: (args) => {
            const r = rt.run("git", args, { cwd: root, env: rt.env });
            return { status: r.status, stdout: r.stdout };
        },
    });
    const policyPath = o.policy ?? v.DEFAULT_SECURITY_POLICY_PATH;
    if (o.action === "doctor")
        return doctor(v, rt, root, policyPath);
    const sarif = (o.sarif ?? []).map((file) => {
        const abs = path.resolve(rt.cwd, file);
        try {
            if (statSync(abs).size > MAX_SARIF_BYTES)
                fail("usage", `--sarif ${file} is larger than ${MAX_SARIF_BYTES} bytes`);
            return { label: path.basename(file), text: readFileSync(abs, "utf8") };
        }
        catch (error) {
            if (error instanceof CliError)
                throw error;
            return fail("usage", `--sarif ${file} is not a readable file`);
        }
    });
    let policyText;
    if (o.action !== "check" && o.policy) {
        try {
            policyText = readFileSync(path.resolve(rt.cwd, o.policy), "utf8");
        }
        catch {
            fail("config-missing", `no security policy at ${o.policy}`);
        }
    }
    const repository = repositoryName(root);
    let report;
    try {
        report = await v.runSecurity({
            repo,
            mode: o.action === "check" ? "check" : "validate",
            ...(o.action === "check" && o.base !== undefined && { base: o.base }),
            ...(o.action === "check" && o.head !== undefined && { head: o.head }),
            ...(o.action === "check" && o.policy !== undefined && { policyPath: o.policy }),
            ...(policyText !== undefined && {
                policyText,
                policyPath: path.basename(o.policy),
            }),
            ...(o.requireTrustedPolicy && { requireTrustedPolicy: true }),
            ...(repository && { repository }),
            sarif,
        });
    }
    catch (error) {
        rethrow(v, error);
    }
    if (o.action === "baseline") {
        const findings = (report.findings ?? []).filter((f) => f.status === "new" || f.status === "baselined" || f.status === "existing");
        const existingPath = report.binding.baseline?.path;
        let existing;
        if (existingPath) {
            try {
                existing = v.parseBaseline(readFileSync(path.join(root, existingPath), "utf8"), existingPath);
            }
            catch {
                existing = undefined;
            }
        }
        const proposal = v.proposeBaseline(findings, existing, o.reason);
        return {
            result: {
                proposal,
                path: existingPath ?? null,
                entries: proposal.entries.length,
                omitted: report.omitted,
                note: "A proposal, not written. It takes effect only once it is in the trusted base; a change that adds entries for itself is refused by check.",
            },
            ...(report.outcome === "incomplete" && { exit: EXIT.incomplete }),
        };
    }
    const status = v.securityExitStatus(report);
    return { result: report, ...(status !== EXIT.ok && { exit: status }) };
}
function rethrow(v, error) {
    if (error instanceof v.PolicyError)
        fail("config-invalid", error.message, { issues: error.issues });
    if (error instanceof v.SecurityInputError)
        fail(error.reason === "policy-missing" ? "config-missing" : "usage", error.message, {
            reason: error.reason,
        });
    throw error;
}
function doctor(v, rt, root, policyPath) {
    const problems = [];
    const git = (args) => rt.run("git", args, { cwd: root, env: rt.env });
    const gitOk = git(["rev-parse", "--is-inside-work-tree"]).status === 0;
    let policy;
    let policyInfo;
    const text = (() => {
        try {
            return readFileSync(path.join(root, policyPath), "utf8");
        }
        catch {
            return undefined;
        }
    })();
    if (text === undefined) {
        problems.push(`no security policy at ${policyPath}`);
        policyInfo = { path: policyPath, present: false };
    }
    else {
        try {
            const loaded = v.parseSecurityPolicy(text, policyPath);
            policy = loaded.policy;
            const atHead = gitOk ? git(["show", `HEAD:${policyPath}`]) : { status: 1, stdout: "" };
            const trusted = atHead.status === 0;
            policyInfo = {
                path: policyPath,
                present: true,
                valid: true,
                digest: loaded.identity.digest,
                rules: loaded.policy.rules.map((r) => `${r.id} (${r.type})`),
                committed: trusted,
                workingTreeMatchesHead: trusted &&
                    createHash("sha256").update(atHead.stdout).digest("hex") === loaded.identity.digest,
            };
            if (!trusted)
                problems.push("the policy is not committed: a check reads the policy from the trusted base, so until it is committed every check judges a change by the change's own policy");
        }
        catch (error) {
            if (!(error instanceof v.PolicyError))
                throw error;
            problems.push(error.message);
            policyInfo = { path: policyPath, present: true, valid: false, issues: error.issues };
        }
    }
    let baselineInfo = null;
    if (policy?.baseline) {
        const bp = policy.baseline.path;
        let btext;
        try {
            btext = readFileSync(path.join(root, bp), "utf8");
        }
        catch {
            btext = undefined;
        }
        if (btext === undefined)
            baselineInfo = { path: bp, present: false };
        else
            try {
                const b = v.parseBaseline(btext, bp);
                baselineInfo = { path: bp, present: true, valid: true, entries: b.entries.length };
            }
            catch (error) {
                if (!(error instanceof v.BaselineError))
                    throw error;
                problems.push(error.message);
                baselineInfo = { path: bp, present: true, valid: false, issues: error.issues };
            }
    }
    const scanners = Object.entries(policy?.scanners ?? {})
        .filter(([, c]) => c !== undefined)
        .map(([name, c]) => {
        const found = v.resolveBinary(name, root);
        let version;
        if (found && "path" in found) {
            const r = v.defaultProcessRunner(found.path, v.ADAPTERS[name]?.versionArgs ?? ["--version"], {
                timeoutMs: 10_000,
                cwd: root,
            });
            version = /\d+\.\d+\.\d+[\w.+-]*/.exec(r.stdout)?.[0];
        }
        const status = !found
            ? "missing"
            : "refused" in found
                ? "refused"
                : version
                    ? "ready"
                    : "broken";
        if (status !== "ready" && c?.required)
            problems.push(`required scanner ${name} is ${status}`);
        return {
            name,
            required: c?.required ?? false,
            status,
            ...(version && { version }),
            ...(found && "refused" in found && { reason: found.refused }),
        };
    });
    const ready = problems.length === 0;
    const result = {
        ready,
        git: gitOk,
        policy: policyInfo,
        baseline: baselineInfo,
        scanners,
        problems,
        digest: createHash("sha256")
            .update(canonical({ policyInfo, baselineInfo, scanners }))
            .digest("hex"),
    };
    return {
        result,
        ...(!ready && {
            exit: text === undefined || policy === undefined ? EXIT.usage : EXIT.incomplete,
        }),
    };
}
/** Escapes characters a path could use to forge or hide terminal output. */
const printable = (value) => value.replace(
// biome-ignore lint/suspicious/noControlCharactersInRegex: escaping them is the point
/[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
/** Human rendering; `--json`/`--agent` print the report itself. */
export function renderSecurity(result) {
    if (result.schema !== "comforge-security-report/v1") {
        if (Array.isArray(result.entries) && "explain" in result) {
            const lines = [];
            for (const t of result.entries) {
                lines.push(`${t.type}: ${t.summary}`, `  reads: ${t.reads}`, `  modes: ${t.modes}`);
                if (t.limits)
                    lines.push(`  limits: ${t.limits}`);
                for (const c of t.codes)
                    lines.push(`  ${t.type}/${c.code}: ${c.meaning}`, `    fix: ${c.remediation}`);
            }
            return `${lines.join("\n")}\n`;
        }
        return `${JSON.stringify(result, null, 2)}\n`;
    }
    const s = result.summary;
    const binding = result.binding;
    const lines = [
        `comforge security ${String(result.mode)}: ${String(result.outcome)} — ${s.blocking} blocking, ${s.new} new, ${s.existing} existing, ${s.baselined} baselined, ${s.resolved} resolved${s.unknown ? `, ${s.unknown} unknown` : ""}`,
        `  evaluated ${binding.head}${binding.base ? ` against ${binding.base}` : ""}; policy ${binding.policy.path} from ${binding.policy.source} (${binding.policy.digest.slice(0, 12)})`,
    ];
    for (const reason of result.reasons ?? [])
        lines.push(`  ${String(result.outcome)}: ${reason}`);
    for (const f of result.findings ?? []) {
        const label = f.blocking ? "BLOCK" : f.severity === "error" ? "ERROR" : "WARN ";
        lines.push(`${label} [${f.status}] ${f.rule}/${f.code}${f.path ? ` ${printable(f.path)}${f.line ? `:${f.line}` : ""}` : ""}`);
        lines.push(`  ${f.message}${f.confidence === "heuristic" ? " (heuristic signal)" : ""}`);
        if (f.evidence && (f.evidence.before !== undefined || f.evidence.after !== undefined))
            lines.push(`  was: ${f.evidence.before ?? "(absent)"} → now: ${f.evidence.after ?? "(absent)"}`);
        if (f.remediation)
            lines.push(`  fix: ${f.remediation}`);
    }
    if (Number(result.omitted) > 0)
        lines.push(`… ${String(result.omitted)} more (--json shows the limit)`);
    for (const c of result.coverage ?? [])
        if (c.status !== "complete" && c.status !== "not-applicable")
            lines.push(`coverage ${c.component}: ${c.status}${c.reason ? ` (${c.reason})` : ""}`);
    if ((result.findings ?? []).length > 0)
        lines.push("Explain a finding: comforge security explain <type/code>");
    return `${lines.join("\n")}\n`;
}
