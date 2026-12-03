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
import { compareStrings } from "../paths.ts";
import { printable } from "./redact.ts";

export const SECURITY_REPORT_SCHEMA = "comforge-security-report/v1";

/** `check`: a change (staged, or committed against a trusted base). `validate`: the whole tree. */
export type SecurityMode = "check" | "validate";
export type SecurityOutcome = "pass" | "fail" | "incomplete" | "skipped";

/**
 * - `new`: present after the change and not before it (or, in `validate`, not in the baseline).
 * - `existing`: present before and after; reported, blocking only when the policy says so.
 * - `resolved`: present before, gone after; informational.
 * - `baselined`: matched by an unexpired entry of the trusted baseline.
 * - `unknown`: the fact could not be established (a file could not be parsed); never a pass.
 */
export type FindingStatus = "new" | "existing" | "resolved" | "baselined" | "unknown";

/**
 * How much a finding proves.
 * - `semantic`: a structured comparison of a supported format established it (e.g. a permission
 *   was added to an allow list).
 * - `changed`: a protected file changed; the change itself is not proven to be an escalation.
 * - `heuristic`: a pattern signal (e.g. an instruction that resembles prompt injection). A signal,
 *   never proof that something is or is not malicious.
 * - `reported`: an external scanner reported it; its accuracy is the scanner's.
 */
export type Confidence = "semantic" | "changed" | "heuristic" | "reported";

export type SecuritySeverity = "error" | "warning";

export interface SecurityFinding {
  /** Stable identity: the rule, the code, the path and the subject — never a line number. */
  readonly id: string;
  readonly rule: string;
  /** The rule type (`agent-permissions`, `scanner`, …) or `policy`/`baseline`/`format`. */
  readonly type: string;
  readonly code: string;
  readonly severity: SecuritySeverity;
  readonly status: FindingStatus;
  readonly confidence: Confidence;
  /** `true` when this finding alone makes the outcome `fail`. */
  readonly blocking: boolean;
  readonly path?: string;
  readonly line?: number;
  /** What the finding is about (a permission, a server name, an action reference); redacted. */
  readonly subject?: string;
  readonly message: string;
  readonly remediation?: string;
  /** Redacted before/after values for a semantic change. */
  readonly evidence?: { readonly before?: string; readonly after?: string };
  /** `builtin`, or the scanner (`gitleaks`, `zizmor`, `osv-scanner`, an imported SARIF tool). */
  readonly source: string;
}

export interface SecurityCoverage {
  /** A rule id, or `scanner:<name>`. */
  readonly component: string;
  readonly status: "complete" | "partial" | "unavailable" | "failed" | "not-applicable";
  readonly files: number;
  readonly version?: string;
  readonly reason?: string;
}

export interface Binding {
  readonly repository: string;
  /** The commit a change was compared from (the merge base with `--base`); null in `validate`. */
  readonly base: string | null;
  /**
   * The evaluated state: a commit SHA, `index:<sha256 of the staged index listing>`, or
   * `worktree:<HEAD sha or "none">` for `validate` (the working tree is not content-addressed).
   */
  readonly head: string;
  readonly policy: {
    readonly path: string;
    readonly digest: string;
    /** `base`: read from the trusted base. `worktree`: read from the files under assessment. */
    readonly source: "base" | "worktree";
    /** The commit the policy was read from, when `source` is `base` (the base tip). */
    readonly revision?: string;
  };
  readonly baseline: {
    readonly path: string;
    readonly digest: string | null;
    readonly source: "base" | "worktree";
  } | null;
  readonly tools: readonly { readonly name: string; readonly version: string }[];
}

export interface SecuritySummary {
  readonly blocking: number;
  readonly new: number;
  readonly existing: number;
  readonly resolved: number;
  readonly baselined: number;
  readonly unknown: number;
  readonly errors: number;
  readonly warnings: number;
  readonly changedFiles: number;
  readonly rules: number;
}

export interface SecurityReport {
  readonly schema: typeof SECURITY_REPORT_SCHEMA;
  readonly engine: "security";
  readonly mode: SecurityMode;
  readonly outcome: SecurityOutcome;
  readonly binding: Binding;
  readonly summary: SecuritySummary;
  readonly findings: readonly SecurityFinding[];
  /** Findings beyond `maxFindings` are counted here, never silently dropped. */
  readonly omitted: number;
  /** Why the outcome is `incomplete` or `skipped`; empty otherwise. */
  readonly reasons: readonly string[];
  readonly coverage: readonly SecurityCoverage[];
}

/** One-way, stable finding identity. The subject is hashed, so a secret never appears in it. */
export function findingId(parts: {
  rule: string;
  code: string;
  path?: string;
  subject?: string;
}): string {
  const h = createHash("sha256")
    .update(JSON.stringify([parts.rule, parts.code, parts.path ?? "", parts.subject ?? ""]))
    .digest("hex");
  return `sec1:${h.slice(0, 20)}`;
}

const STATUS_ORDER: Record<FindingStatus, number> = {
  unknown: 0,
  new: 1,
  existing: 2,
  baselined: 3,
  resolved: 4,
};

export function compareSecurityFindings(a: SecurityFinding, b: SecurityFinding): number {
  if (a.blocking !== b.blocking) return a.blocking ? -1 : 1;
  if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    compareStrings(a.rule, b.rule) ||
    compareStrings(a.path ?? "", b.path ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    compareStrings(a.code, b.code) ||
    compareStrings(a.id, b.id)
  );
}

export const SECURITY_EXIT = { pass: 0, fail: 1, usage: 2, failed: 3, incomplete: 4 } as const;

export function securityExitStatus(report: Pick<SecurityReport, "outcome">): number {
  if (report.outcome === "fail") return SECURITY_EXIT.fail;
  if (report.outcome === "incomplete") return SECURITY_EXIT.incomplete;
  return SECURITY_EXIT.pass;
}

export function buildSecurityReport(input: {
  mode: SecurityMode;
  binding: Binding;
  findings: readonly SecurityFinding[];
  reasons: readonly string[];
  coverage: readonly SecurityCoverage[];
  rules: number;
  changedFiles: number;
  maxFindings: number;
  skipped?: boolean;
}): SecurityReport {
  const unique = new Map<string, SecurityFinding>();
  for (const f of input.findings) {
    const key = `${f.id}\0${f.status}\0${f.line ?? 0}`;
    if (!unique.has(key)) unique.set(key, f);
  }
  const all = [...unique.values()].sort(compareSecurityFindings);
  const count = (pred: (f: SecurityFinding) => boolean) => all.filter(pred).length;
  const reasons = [...new Set(input.reasons)].sort(compareStrings);
  const blocking = count((f) => f.blocking);
  const outcome: SecurityOutcome = input.skipped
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
export function renderSecurityReport(report: SecurityReport, command = "security"): string {
  const s = report.summary;
  const lines = [
    `comforge ${command} ${report.mode}: ${report.outcome} — ${s.blocking} blocking, ${s.new} new, ${s.existing} existing, ${s.baselined} baselined, ${s.resolved} resolved${s.unknown ? `, ${s.unknown} unknown` : ""}`,
    `  evaluated ${report.binding.head}${report.binding.base ? ` against base ${report.binding.base}` : ""}; policy ${report.binding.policy.path} (${report.binding.policy.source}, ${report.binding.policy.digest.slice(0, 12)})`,
  ];
  for (const reason of report.reasons) lines.push(`  ${report.outcome}: ${reason}`);
  for (const f of report.findings) {
    const label = f.blocking ? "BLOCK" : f.severity === "error" ? "ERROR" : "WARN ";
    const where = f.path ? ` ${printable(f.path)}${f.line ? `:${f.line}` : ""}` : "";
    lines.push(`${label} [${f.status}] ${f.rule}/${f.code}${where}`);
    lines.push(`  ${f.message}${f.confidence === "heuristic" ? " (heuristic signal)" : ""}`);
    if (f.evidence?.before !== undefined || f.evidence?.after !== undefined)
      lines.push(
        `  before: ${f.evidence.before ?? "(absent)"}  after: ${f.evidence.after ?? "(absent)"}`,
      );
    if (f.remediation) lines.push(`  fix: ${f.remediation}`);
    lines.push(`  id: ${f.id}`);
  }
  if (report.omitted > 0) lines.push(`… ${report.omitted} more finding(s); --json for the limit`);
  for (const c of report.coverage)
    if (c.status !== "complete" && c.status !== "not-applicable")
      lines.push(`coverage ${c.component}: ${c.status}${c.reason ? ` (${c.reason})` : ""}`);
  return lines.join("\n");
}
