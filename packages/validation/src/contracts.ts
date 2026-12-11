/**
 * The finding and report contract shared by the hygiene and architecture engines.
 *
 * A report is deterministic for a given repository state and policy: findings are sorted, no
 * timing or host detail is included, and paths are project-relative. That is what lets an agent
 * or CI cache, diff and compare two runs.
 */
import { compareStrings } from "./paths.ts";

/** This package's version; the release version step rewrites it. */
export const VALIDATION_VERSION = "0.7.0";

export const REPORT_SCHEMA = "comforge-validation-report/v1";

export type Engine = "hygiene" | "architecture";
/** `check` = staged changes only, `validate` = the whole tree, `plan` = read-only inventory. */
export type Mode = "check" | "validate" | "plan";
export type Severity = "error" | "warning";
/**
 * `pass`: every configured rule ran on complete facts and no error was found.
 * `fail`: at least one error finding. `incomplete`: a fact a rule needs was unavailable (a
 * required analyzer not configured or unavailable, parse failures over the configured budget, a
 * fact family a rule needs that the graph does not declare), so the absence of findings proves
 * nothing. An error finding takes precedence: a run with errors and missing facts is `fail`
 * (exit 1), with the incompleteness still listed in `reasons`. `skipped`: `check` found no staged
 * change on a relevant path.
 */
export type Outcome = "pass" | "fail" | "incomplete" | "skipped";

export const MODES: readonly Mode[] = ["check", "validate", "plan"];

export interface Finding {
  /** The rule instance id the policy declared — the consumer's stable id. */
  readonly rule: string;
  /** The engine rule type that produced it, e.g. `path-exists`. */
  readonly type: string;
  readonly severity: Severity;
  readonly path?: string;
  readonly line?: number;
  /** A sub-case of the rule (e.g. `missing` vs `malformed`), stable for a rule type. */
  readonly code?: string;
  readonly message: string;
  /** The policy's remediation text for this rule instance, when it declared one. */
  readonly remediation?: string;
}

export interface PolicyIdentity {
  readonly path: string;
  /** sha256 of the policy file bytes, so a report names exactly which policy produced it. */
  readonly digest: string;
}

export interface AnalyzerCoverage {
  readonly analyzer: string;
  readonly language: string;
  /**
   * `missing`: the policy requires this analyzer (`coverage.require`) but it did not run — it is
   * not configured in `analyzers`, or a supplied graph does not declare it. Always incomplete.
   */
  readonly status: "complete" | "partial" | "unavailable" | "missing";
  readonly version?: string;
  readonly reason?: string;
  readonly files: number;
  readonly parsed: number;
  readonly failed: number;
  readonly edges: number;
  readonly unresolved: number;
  readonly unsupported: number;
}

export interface Report {
  readonly schema: typeof REPORT_SCHEMA;
  readonly engine: Engine;
  readonly mode: Mode;
  readonly outcome: Outcome;
  readonly policy: PolicyIdentity;
  readonly summary: { readonly errors: number; readonly warnings: number; readonly rules: number };
  readonly findings: readonly Finding[];
  /** Why the outcome is `incomplete` or `skipped`; empty otherwise. */
  readonly reasons: readonly string[];
  readonly coverage?: readonly AnalyzerCoverage[];
  readonly plan?: unknown;
}

/** Exit statuses, aligned with `comforge`'s own: 0 ok, 1 refused (fail), 4 incomplete. */
export const EXIT = { pass: 0, fail: 1, usage: 2, failed: 3, incomplete: 4 } as const;

export function exitStatus(report: Report): number {
  if (report.mode === "plan") return report.outcome === "incomplete" ? EXIT.incomplete : EXIT.pass;
  if (report.outcome === "fail") return EXIT.fail;
  if (report.outcome === "incomplete") return EXIT.incomplete;
  return EXIT.pass;
}

export function compareFindings(a: Finding, b: Finding): number {
  if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
  return (
    compareStrings(a.rule, b.rule) ||
    compareStrings(a.path ?? "", b.path ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    compareStrings(a.code ?? "", b.code ?? "") ||
    compareStrings(a.message, b.message)
  );
}

export function buildReport(input: {
  engine: Engine;
  mode: Mode;
  policy: PolicyIdentity;
  findings: readonly Finding[];
  rules: number;
  reasons?: readonly string[];
  skipped?: boolean;
  coverage?: readonly AnalyzerCoverage[];
  plan?: unknown;
}): Report {
  const findings = [...input.findings].sort(compareFindings);
  const errors = findings.filter((f) => f.severity === "error").length;
  const reasons = [...new Set(input.reasons ?? [])].sort(compareStrings);
  const outcome: Outcome = input.skipped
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
export function renderReport(report: Report): string {
  const lines = [
    `${report.engine} ${report.mode}: ${report.outcome} — ${report.summary.errors} error(s), ${report.summary.warnings} warning(s), ${report.summary.rules} rule(s)`,
  ];
  for (const reason of report.reasons) lines.push(`  ${report.outcome}: ${reason}`);
  for (const f of report.findings) {
    const where = f.path ? ` ${f.path}${f.line ? `:${f.line}` : ""}` : "";
    lines.push(`${f.severity === "error" ? "ERROR" : "WARN "} (${f.rule})${where}`);
    lines.push(`  ${f.message}`);
    if (f.remediation) lines.push(`  fix: ${f.remediation}`);
  }
  for (const c of report.coverage ?? []) {
    lines.push(
      `coverage ${c.analyzer}: ${c.status}${c.reason ? ` (${c.reason})` : ""} — ${c.parsed}/${c.files} parsed, ${c.failed} failed, ${c.edges} edges, ${c.unresolved} unresolved, ${c.unsupported} unsupported`,
    );
  }
  return lines.join("\n");
}
