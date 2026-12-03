/**
 * The security report contract.
 *
 * A security report says what was evaluated (repository, base, head or staged snapshot, policy,
 * baseline, scanner versions), what was found, and how complete the facts were. It is
 * deterministic for a given state: findings are sorted, no timing or host detail is included, and
 * no matched secret is ever carried — only its kind, location and a one-way fingerprint.
 *
 * Exit semantics follow the validation engines: 0 pass, 1 fail, 4 incomplete. A missing required
 * scanner, an unparseable file of a supported format, a truncated or malformed scanner report, or
 * a policy that could not be read from the trusted base never yields a pass.
 */
import { createHash } from "node:crypto";
import { compareStrings } from "../paths.js";
import { printable } from "./redact.js";
export const SECURITY_REPORT_SCHEMA = "comforge-security-report/v1";
/** One-way, stable finding identity. The subject is hashed, so a secret never appears in it. */
export function findingId(parts) {
    const h = createHash("sha256")
        .update(JSON.stringify([parts.rule, parts.code, parts.path ?? "", parts.subject ?? ""]))
        .digest("hex");
    return `sec1:${h.slice(0, 20)}`;
}
const STATUS_ORDER = {
    unknown: 0,
    new: 1,
    existing: 2,
    baselined: 3,
    resolved: 4,
};
export function compareSecurityFindings(a, b) {
    if (a.blocking !== b.blocking)
        return a.blocking ? -1 : 1;
    if (a.severity !== b.severity)
        return a.severity === "error" ? -1 : 1;
    return (STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        compareStrings(a.rule, b.rule) ||
        compareStrings(a.path ?? "", b.path ?? "") ||
        (a.line ?? 0) - (b.line ?? 0) ||
        compareStrings(a.code, b.code) ||
        compareStrings(a.id, b.id));
}
export const SECURITY_EXIT = { pass: 0, fail: 1, usage: 2, failed: 3, incomplete: 4 };
export function securityExitStatus(report) {
    if (report.outcome === "fail")
        return SECURITY_EXIT.fail;
    if (report.outcome === "incomplete")
        return SECURITY_EXIT.incomplete;
    return SECURITY_EXIT.pass;
}
export function buildSecurityReport(input) {
    const unique = new Map();
    for (const f of input.findings) {
        const key = `${f.id}\0${f.status}\0${f.line ?? 0}`;
        if (!unique.has(key))
            unique.set(key, f);
    }
    const all = [...unique.values()].sort(compareSecurityFindings);
    const count = (pred) => all.filter(pred).length;
    const reasons = [...new Set(input.reasons)].sort(compareStrings);
    const blocking = count((f) => f.blocking);
    const outcome = input.skipped
        ? "skipped"
        : blocking > 0
            ? "fail"
            : reasons.length > 0
                ? "incomplete"
                : "pass";
    const findings = all.slice(0, input.maxFindings);
    return {
        schema: SECURITY_REPORT_SCHEMA,
        engine: "security",
        mode: input.mode,
        outcome,
        binding: input.binding,
        summary: {
            blocking,
            new: count((f) => f.status === "new"),
            existing: count((f) => f.status === "existing"),
            resolved: count((f) => f.status === "resolved"),
            baselined: count((f) => f.status === "baselined"),
            unknown: count((f) => f.status === "unknown"),
            errors: count((f) => f.severity === "error" && f.status !== "resolved"),
            warnings: count((f) => f.severity === "warning" && f.status !== "resolved"),
            changedFiles: input.changedFiles,
            rules: input.rules,
        },
        findings,
        omitted: all.length - findings.length,
        reasons,
        coverage: [...input.coverage].sort((a, b) => compareStrings(a.component, b.component)),
    };
}
/** A compact human rendering; the JSON report is the contract. */
export function renderSecurityReport(report, command = "security") {
    const s = report.summary;
    const lines = [
        `comforge ${command} ${report.mode}: ${report.outcome} — ${s.blocking} blocking, ${s.new} new, ${s.existing} existing, ${s.baselined} baselined, ${s.resolved} resolved${s.unknown ? `, ${s.unknown} unknown` : ""}`,
        `  evaluated ${report.binding.head}${report.binding.base ? ` against base ${report.binding.base}` : ""}; policy ${report.binding.policy.path} (${report.binding.policy.source}, ${report.binding.policy.digest.slice(0, 12)})`,
    ];
    for (const reason of report.reasons)
        lines.push(`  ${report.outcome}: ${reason}`);
    for (const f of report.findings) {
        const label = f.blocking ? "BLOCK" : f.severity === "error" ? "ERROR" : "WARN ";
        const where = f.path ? ` ${printable(f.path)}${f.line ? `:${f.line}` : ""}` : "";
        lines.push(`${label} [${f.status}] ${f.rule}/${f.code}${where}`);
        lines.push(`  ${f.message}${f.confidence === "heuristic" ? " (heuristic signal)" : ""}`);
        if (f.evidence?.before !== undefined || f.evidence?.after !== undefined)
            lines.push(`  before: ${f.evidence.before ?? "(absent)"}  after: ${f.evidence.after ?? "(absent)"}`);
        if (f.remediation)
            lines.push(`  fix: ${f.remediation}`);
        lines.push(`  id: ${f.id}`);
    }
    if (report.omitted > 0)
        lines.push(`… ${report.omitted} more finding(s); --json for the limit`);
    for (const c of report.coverage)
        if (c.status !== "complete" && c.status !== "not-applicable")
            lines.push(`coverage ${c.component}: ${c.status}${c.reason ? ` (${c.reason})` : ""}`);
    return lines.join("\n");
}
