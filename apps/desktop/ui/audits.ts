/**
 * Repository health audits as the window shows them (issue #216). Pure: what a run's records say,
 * in words. A category is healthy only when every check that applies finished without a finding;
 * anything unfinished says so, and there is no score.
 */
import type { Label } from "./model.ts";
import { atLeast } from "./permissions.ts";

export const SCOPES = [
  { value: "documentation", label: "Documentation", icon: "i-lucide-book-open" },
  { value: "architecture", label: "Architecture", icon: "i-lucide-network" },
  { value: "validation", label: "Validation", icon: "i-lucide-flask-conical" },
  { value: "security", label: "Security", icon: "i-lucide-shield-check" },
  { value: "agent-readiness", label: "Agent readiness", icon: "i-lucide-bot" },
  { value: "maintainability", label: "Maintainability", icon: "i-lucide-wrench" },
  { value: "performance", label: "Performance", icon: "i-lucide-activity" },
] as const;
export type Scope = (typeof SCOPES)[number]["value"];
export const scopeName = (s: string): string => SCOPES.find((x) => x.value === s)?.label ?? s;

/** The first engine with `comforge audit`, launch profiles and manual continuation. */
export const AUDIT_NEEDS = { cli: "0.29.0", dispatch: "0.9.0" } as const;
export const supportsAudits = (v: { cli?: string; dispatch?: string } | null | undefined) =>
  atLeast(v?.cli, AUDIT_NEEDS.cli) && atLeast(v?.dispatch, AUDIT_NEEDS.dispatch);

/** What a repository tab's audit button preselects, and says. */
export const AUDIT_LABEL: Record<string, string> = {
  readiness: "Audit validation",
  capabilities: "Audit agent readiness",
  governance: "Audit architecture and security",
};
const TAB_SCOPES: Record<string, Scope[]> = {
  readiness: ["validation"],
  capabilities: ["agent-readiness"],
  governance: ["architecture", "security"],
};
/** A route's query for a preselected scope; the person can change it, nothing widens it. */
export const auditScopes = (tab: string): string =>
  `audit:${(TAB_SCOPES[tab] ?? SCOPES.map((s) => s.value)).join(",")}`;
export function askedScopes(query: string | undefined): Scope[] | null {
  if (!query?.startsWith("audit:")) return null;
  const known = SCOPES.map((s) => s.value as string);
  const asked = query
    .slice(6)
    .split(",")
    .filter((s): s is Scope => known.includes(s));
  return asked.length > 0 ? asked : null;
}

export type CheckState =
  | "pending"
  | "running"
  | "pass"
  | "findings"
  | "incomplete"
  | "not-applicable"
  | "not-checked"
  | "failed"
  | "cancelled";
export interface PlanCheck {
  id: string;
  scope: Scope;
  title: string;
  requires: string[];
  availability: "available" | "blocked" | "not-applicable";
  reasonCode?: string;
}
export interface AuditPlan {
  id: string;
  repositoryKey: string;
  ref: string;
  commit: string;
  mode: "quick" | "deep";
  scopes: Scope[];
  dirty: boolean;
  files: number;
  checks: PlanCheck[];
  effectivePolicy: string;
  isolation: "static-only" | "verified-read-only" | "unavailable";
  agent?: { client: string; model: string | null; effort: string | null };
}
export interface Check {
  id: string;
  scope: Scope;
  state: CheckState;
  reasonCode?: string;
  note?: string;
  coverage?: { checked: number; expected: number };
  durationMs?: number;
  cached?: boolean;
}
export type RunState = "planned" | "running" | "completed" | "incomplete" | "failed" | "cancelled";
export interface Run {
  runId: string;
  planId: string;
  ref: string;
  commit: string;
  mode: "quick" | "deep";
  scopes: Scope[];
  state: RunState;
  reasonCode: string | null;
  cancelRequested: boolean;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  checks: Check[];
  counts: Record<string, number>;
  hasReport: boolean;
  /** Whether the ref still names the audited commit. */
  current: boolean;
  refCommit: string | null;
}
export type Severity = "critical" | "high" | "medium" | "low" | "info";
export interface Finding {
  fingerprint: string;
  ruleId: string;
  checkId: string;
  scope: Scope;
  severity: Severity;
  assurance: "deterministic" | "agent-reported" | "confirmed" | "unverified";
  title: string;
  explanation: string;
  evidenceIds: string[];
  remediation: string;
  confidence?: "low" | "medium" | "high";
  advisory?: boolean;
}
export interface Evidence {
  id: string;
  kind: string;
  commit: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  digest: string;
  adapterId: string;
  redacted: boolean;
  excerpt?: string;
}
export interface Report {
  runId: string;
  commit: string;
  state: RunState;
  mode: "quick" | "deep";
  scopes: Scope[];
  startedAt: string;
  endedAt?: string;
  checks: Check[];
  findings: Finding[];
  evidence: Evidence[];
  omitted: number;
  rejected?: Record<string, number>;
  usage?: {
    client: string;
    models: string[];
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    completeness: string;
  };
  limitations: string[];
}
export interface Comparison {
  previousRunId: string;
  currentRunId: string;
  previousCommit: string;
  currentCommit: string;
  comparable: boolean;
  introduced: string[];
  persistent: string[];
  resolved: string[];
  unknown: string[];
  reasons: Record<string, string>;
}

const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];
export const severityLabel = (s: Severity): Label => ({
  text: `${s[0]?.toUpperCase()}${s.slice(1)}`,
  tone: s === "critical" || s === "high" ? "error" : s === "medium" ? "warn" : "neutral",
});
export const ASSURANCE: Record<Finding["assurance"], { label: Label; detail: string }> = {
  deterministic: {
    label: { text: "Verified rule", tone: "ok" },
    detail: "A fixed check found this at the audited commit.",
  },
  confirmed: {
    label: { text: "Confirmed", tone: "ok" },
    detail: "An agent reported it with a verified quote, and a second session confirmed it.",
  },
  "agent-reported": {
    label: { text: "Agent reported", tone: "info" },
    detail: "The quote is in the source. Whether it is a problem is the agent's judgement.",
  },
  unverified: {
    label: { text: "Unverified", tone: "warn" },
    detail: "High risk and not independently confirmed. Check it yourself before acting on it.",
  },
};

export const CHECK_LABEL: Record<CheckState, Label> = {
  pending: { text: "Waiting", tone: "neutral", state: "pending" },
  running: { text: "Running", tone: "info", state: "running" },
  pass: { text: "No finding", tone: "ok" },
  findings: { text: "Findings", tone: "warn" },
  incomplete: { text: "Incomplete", tone: "warn" },
  "not-applicable": { text: "Not applicable", tone: "neutral" },
  "not-checked": { text: "Not checked", tone: "neutral" },
  failed: { text: "Failed", tone: "error", state: "failed" },
  cancelled: { text: "Cancelled", tone: "neutral", state: "cancelled" },
};
export const CHECK_NAMES: Record<string, string> = {
  "documentation.readme": "README",
  "documentation.links": "Links and headings",
  "documentation.commands": "Documented scripts",
  "documentation.decisions": "Decision records",
  "security.tree": "Credentials and permissions",
  "security.change": "Policy against the trusted base",
  "architecture.policy": "Architecture policy",
  "architecture.hygiene": "Hygiene policy",
  "validation.commands": "Validation commands",
  "validation.ci": "Continuous integration",
  "validation.tests": "Tests",
  "validation.tdd": "Test-first policy",
  "agent-readiness.onboarding": "Setup, skills and hooks",
  "agent-readiness.instructions": "Agent instructions",
  "maintainability.indicators": "Configured indicators",
  "performance.budgets": "Declared budgets",
  "deep.investigation": "Agent investigation",
};
export const checkName = (id: string): string => CHECK_NAMES[id] ?? id;

/** Codes in words; a code this build does not know is shown as it is. */
const CODES: Record<string, string> = {
  POLICY_MISSING: "The repository has no policy file for it.",
  POLICY_INVALID: "The policy file at this commit is not valid.",
  CONFIG_MISSING: "The repository has no Comforge configuration.",
  CONFIG_INVALID: "The Comforge configuration at this commit is not valid.",
  NOT_CONFIGURED: "No indicator is configured in comforge.audit.json.",
  NO_BUDGET: "No budget is declared in comforge.audit.json.",
  NO_DOCUMENTS: "There is no Markdown file.",
  NO_PACKAGE_MANIFEST: "There is no package.json.",
  NO_DECISION_RECORDS: "There are no numbered decision records.",
  NO_SOURCE_FILES: "There is no source file.",
  NO_TRUSTED_BASE: "The base branch has not been fetched.",
  SAME_AS_BASE: "This commit is the trusted base itself.",
  POLICY_NOT_ON_BASE: "The security policy is not on the base branch yet.",
  EMPTY_REPOSITORY: "The commit has no file.",
  VALIDATION_PACKAGE_MISSING: "The policy engine is not installed with this application.",
  ENGINE_INCOMPLETE: "The engine could not read every fact, so silence proves nothing.",
  MEASUREMENT_MISSING: "A declared measurement is not in the commit.",
  DISPATCH_PACKAGE_MISSING: "This engine cannot start an agent for an audit.",
  AGENT_NOT_CONFIGURED: "No agent may read this repository: route it under Repositories first.",
  AGENT_UNAVAILABLE: "Claude Code was not found on this computer.",
  AGENT_NOT_SIGNED_IN: "Claude Code is not signed in.",
  AGENT_VERSION_UNSUPPORTED: "The installed Claude Code is too old.",
  AGENT_TIMEOUT: "The agent did not finish in time.",
  AGENT_FAILED: "The agent stopped with an error; its output was not used.",
  AGENT_OUTPUT_INVALID: "The agent's answer did not have the required shape and was not used.",
  ISOLATION_UNAVAILABLE: "No allowed agent can be limited to reading the snapshot.",
  ISOLATION_UNVERIFIED:
    "The agent did not show that it had only the snapshot reader; its answer was not used.",
  INTERRUPTED: "The audit's process ended before it finished.",
  PARTIAL_CLONE: "This is a partial clone, and an audit never downloads what is missing.",
  CANCELLED: "Cancelled.",
};
export const reasonWords = (code: string | null | undefined): string | null =>
  code ? (CODES[code] ?? code) : null;

export interface Category {
  scope: Scope;
  label: Label;
  detail: string;
}
const IDLE: CheckState[] = ["not-applicable", "not-checked"];

/** One category of a run: what its checks and findings say, never more. */
export function category(
  scope: Scope,
  run: (Pick<Run, "checks" | "scopes"> & { hasReport?: boolean }) | null,
  findings: readonly Finding[] | null,
): Category {
  const of = (text: string, tone: Label["tone"], detail: string): Category => ({
    scope,
    label: { text, tone },
    detail,
  });
  if (!run || !run.scopes.includes(scope)) return of("Not checked", "neutral", "Not in this audit");
  const checks = run.checks.filter((c) => c.scope === scope && !c.id.startsWith("deep."));
  const active = checks.filter((c) => c.state === "running" || c.state === "pending");
  const ran = checks.filter((c) => !IDLE.includes(c.state));
  // Finished is what a check did, not that it was meant to: one that waits, runs or was stopped did not.
  const finished = checks.filter((c) => c.state === "pass" || c.state === "findings");
  const parts = `${finished.length} of ${checks.length} check${checks.length === 1 ? "" : "s"} finished`;
  if (active.length > 0) return of("Checking", "info", parts);
  const mine = (findings ?? []).filter((f) => f.scope === scope && f.severity !== "info");
  const broken = checks.filter((c) => ["incomplete", "failed", "cancelled"].includes(c.state));
  if (mine.length > 0) {
    const high = mine.filter((f) => f.severity === "critical" || f.severity === "high").length;
    const rest = broken.length > 0 ? " · incomplete" : "";
    return high > 0
      ? of(`${high} high`, "error", `${mine.length} finding${mine.length === 1 ? "" : "s"}${rest}`)
      : of(`${mine.length} finding${mine.length === 1 ? "" : "s"}`, "warn", `${parts}${rest}`);
  }
  if (broken.length > 0)
    return of(
      broken.every((c) => c.state === "cancelled") ? "Cancelled" : "Incomplete",
      "warn",
      parts,
    );
  if (ran.length === 0) {
    const code = checks.find((c) => c.state === "not-checked")?.reasonCode ?? checks[0]?.reasonCode;
    return checks.some((c) => c.state === "not-checked")
      ? of("Not checked", "neutral", reasonWords(code) ?? "Nothing ran")
      : of("Not applicable", "neutral", reasonWords(code) ?? "Nothing applies");
  }
  if (findings === null)
    return run.hasReport === false
      ? of("No report", "neutral", parts)
      : of("Read the report", "neutral", parts);
  // Nothing found in a part is not a healthy whole: green needs every check, and every file of each.
  const part =
    checks.some((c) => c.state === "not-checked") ||
    checks.some((c) => c.coverage && c.coverage.checked < c.coverage.expected);
  return part ? of("Partly checked", "info", parts) : of("Healthy", "ok", parts);
}

export const RUN_LABEL: Record<RunState, Label> = {
  planned: { text: "Planned", tone: "neutral" },
  running: { text: "In progress", tone: "info", state: "running" },
  completed: { text: "Completed", tone: "ok", state: "complete" },
  incomplete: { text: "Incomplete", tone: "warn" },
  failed: { text: "Failed", tone: "error", state: "failed" },
  cancelled: { text: "Cancelled", tone: "neutral", state: "cancelled" },
};

export interface FindingFilter {
  scope: Scope | "all";
  severity?: Severity | "all";
  query: string;
}
/** How many findings have each severity, worst first; a severity nobody reported is left out. */
export const severities = (findings: readonly Pick<Finding, "severity">[]) =>
  SEVERITY_ORDER.map((severity) => ({
    severity,
    count: findings.filter((f) => f.severity === severity).length,
  })).filter((s) => s.count > 0);
export function filtered(findings: readonly Finding[], f: FindingFilter): Finding[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return findings
    .filter((x) => f.scope === "all" || x.scope === f.scope)
    .filter((x) => !f.severity || f.severity === "all" || x.severity === f.severity)
    .filter((x) => {
      const hay = `${x.title} ${x.explanation} ${x.ruleId}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
}

/** Why a finding cannot be turned into a specification, or null when it can. */
export const notSelectable = (f: Finding): string | null =>
  f.assurance === "unverified" ? "Unverified: confirm it first" : null;

export const place = (e: Evidence | undefined): string | null =>
  e?.path
    ? `${e.path}${e.startLine ? `:${e.startLine}${e.endLine && e.endLine !== e.startLine ? `–${e.endLine}` : ""}` : ""}`
    : null;

/** Stages done of a run, for the progress line: checks that are over, of those it has. */
export function progress(run: Pick<Run, "checks">): { done: number; total: number } {
  const over = run.checks.filter((c) => c.state !== "pending" && c.state !== "running").length;
  return { done: over, total: run.checks.length };
}

/** What a category's checks read, of what they expected to: evidence, never a share of health. */
export function coverage(scope: Scope, run: Pick<Run, "checks"> | null): string | null {
  const read = (run?.checks ?? []).filter((c) => c.scope === scope && c.coverage);
  if (read.length === 0) return null;
  const most = read.reduce((a, b) =>
    (b.coverage?.expected ?? 0) > (a.coverage?.expected ?? 0) ? b : a,
  );
  return `${most.coverage?.checked} of ${most.coverage?.expected} read`;
}

export const compactTokens = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n);
