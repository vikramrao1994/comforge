/**
 * The finding and report contract shared by the hygiene and architecture engines.
 *
 * A report is deterministic for a given repository state and policy: findings are sorted, no
 * timing or host detail is included, and paths are project-relative. That is what lets an agent
 * or CI cache, diff and compare two runs.
 */
import { compareStrings } from "./paths.js";
/** This package's version; the release version step rewrites it. */
export const VALIDATION_VERSION = "0.2.0";
export const REPORT_SCHEMA = "comforge-validation-report/v1";
export const MODES = ["check", "validate", "plan"];
/** Exit statuses, aligned with `comforge`'s own: 0 ok, 1 refused (fail), 4 incomplete. */
export const EXIT = { pass: 0, fail: 1, usage: 2, failed: 3, incomplete: 4 };
export function exitStatus(report) {
    if (report.mode === "plan")
        return report.outcome === "incomplete" ? EXIT.incomplete : EXIT.pass;
    if (report.outcome === "fail")
        return EXIT.fail;
    if (report.outcome === "incomplete")
        return EXIT.incomplete;
    return EXIT.pass;
}
export function compareFindings(a, b) {
    if (a.severity !== b.severity)
        return a.severity === "error" ? -1 : 1;
    return (compareStrings(a.rule, b.rule) ||
        compareStrings(a.path ?? "", b.path ?? "") ||
        (a.line ?? 0) - (b.line ?? 0) ||
        compareStrings(a.code ?? "", b.code ?? "") ||
        compareStrings(a.message, b.message));
}
export function buildReport(input) {
    const findings = [...input.findings].sort(compareFindings);
    const errors = findings.filter((f) => f.severity === "error").length;
    const reasons = [...new Set(input.reasons ?? [])].sort(compareStrings);
    const outcome = input.skipped
        ? "skipped"
        : errors > 0
            ? "fail"
            : reasons.length > 0
                ? "incomplete"
                : "pass";
    return {
        schema: REPORT_SCHEMA,
        engine: input.engine,
        mode: input.mode,
        outcome,
        policy: input.policy,
        summary: { errors, warnings: findings.length - errors, rules: input.rules },
        findings,
        reasons,
        ...(input.coverage && { coverage: input.coverage }),
        ...(input.plan !== undefined && { plan: input.plan }),
    };
}
/** A compact human rendering; the JSON report is the contract, this is a convenience. */
export function renderReport(report) {
    const lines = [
        `${report.engine} ${report.mode}: ${report.outcome} — ${report.summary.errors} error(s), ${report.summary.warnings} warning(s), ${report.summary.rules} rule(s)`,
    ];
    for (const reason of report.reasons)
        lines.push(`  ${report.outcome}: ${reason}`);
    for (const f of report.findings) {
        const where = f.path ? ` ${f.path}${f.line ? `:${f.line}` : ""}` : "";
        lines.push(`${f.severity === "error" ? "ERROR" : "WARN "} (${f.rule})${where}`);
        lines.push(`  ${f.message}`);
        if (f.remediation)
            lines.push(`  fix: ${f.remediation}`);
    }
    for (const c of report.coverage ?? []) {
        lines.push(`coverage ${c.analyzer}: ${c.status}${c.reason ? ` (${c.reason})` : ""} — ${c.parsed}/${c.files} parsed, ${c.failed} failed, ${c.edges} edges, ${c.unresolved} unresolved, ${c.unsupported} unsupported`);
    }
    return lines.join("\n");
}
