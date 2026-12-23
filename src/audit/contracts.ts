import { createHash } from "node:crypto";
import { z } from "zod";
import { canonical } from "../json.ts";

/**
 * Repository health audits: the versioned records (issue #216). Pure: no I/O and no clock.
 *
 * A schema name is a compatibility contract: a field is only ever added as optional, a change in
 * meaning is a new `/vN`, and an unknown version is refused, never guessed. An audit is evidence
 * about one exact commit. It authorizes nothing and is never a score.
 */

export const AUDIT_SCOPES = [
  "documentation",
  "architecture",
  "validation",
  "security",
  "agent-readiness",
  "maintainability",
  "performance",
] as const;
export type AuditScope = (typeof AUDIT_SCOPES)[number];
export const AUDIT_MODES = ["quick", "deep"] as const;
export type AuditMode = (typeof AUDIT_MODES)[number];
export const CHECK_STATES = [
  "pending",
  "running",
  "pass",
  "findings",
  "incomplete",
  "not-applicable",
  "not-checked",
  "failed",
  "cancelled",
] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export const RUN_STATES = [
  "planned",
  "running",
  "completed",
  "incomplete",
  "failed",
  "cancelled",
] as const;
export type RunState = (typeof RUN_STATES)[number];
export const ASSURANCES = ["deterministic", "agent-reported", "confirmed", "unverified"] as const;
export type Assurance = (typeof ASSURANCES)[number];
export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type AuditSeverity = (typeof SEVERITIES)[number];

export const AUDIT_SCHEMAS = {
  plan: "comforge-audit-plan/v1",
  run: "comforge-audit-run/v1",
  report: "comforge-audit-report/v1",
  comparison: "comforge-audit-comparison/v1",
  event: "comforge-audit-event/v1",
  config: "comforge-audit-config/v1",
  remediation: "comforge-audit-remediation/v1",
} as const;

export const AUDIT_LIMITS = {
  findings: 500,
  evidence: 1000,
  checks: 32,
  events: 200,
  /** Reports kept per repository; an older report's body is removed, its run record stays. */
  reports: 50,
} as const;

const Sha40 = z.string().regex(/^[0-9a-f]{40}$/, "a full 40-character commit SHA");
const Sha64 = z.string().regex(/^[0-9a-f]{64}$/, "a 64-character SHA-256");
const Iso = z.string().datetime({ offset: true });
const Text = (max: number) => z.string().min(1).max(max);
const Code = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, "an upper-case reason code");
const CheckId = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){1,2}$/, "a check id");
export const PlanId = z.string().regex(/^aud-plan-[0-9a-f]{32}$/, "an audit plan id");
export const RunId = z.string().regex(/^aud-run-[0-9a-f]{32}$/, "an audit run id");
export const FindingFingerprint = Sha64;
/** The key the dispatch configuration (or, without one, the repository's own name) gives it. */
export const RepositoryKey = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "a repository key");

/** A repository-relative path: no parent segment, no absolute path, no control character. */
export function safePath(p: string): boolean {
  return (
    p.length > 0 &&
    p.length <= 1024 &&
    !p.startsWith("/") &&
    !/^[A-Za-z]:/.test(p) &&
    !p.includes("\\") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
    !/[\u0000-\u001f\u007f]/.test(p) &&
    !p.split("/").some((s) => s === ".." || s === "." || s === "")
  );
}
const RelPath = z.string().refine(safePath, "a repository-relative path");
const Line = z.number().int().min(1).max(10_000_000);
const Coverage = z
  .object({ checked: z.number().int().min(0), expected: z.number().int().min(0) })
  .strict()
  .refine((c) => c.checked <= c.expected, "checked is at most expected");

export const AuditPlanSchema = z
  .object({
    schema: z.literal(AUDIT_SCHEMAS.plan),
    id: PlanId,
    repositoryKey: RepositoryKey,
    /** What the caller asked for, and the immutable commit and tree it named then. */
    ref: Text(255),
    commit: Sha40,
    tree: Sha40,
    /** The trusted base a change is judged against, as last fetched; null when there is none. */
    base: Sha40.nullable(),
    configDigest: Sha64,
    mode: z.enum(AUDIT_MODES),
    scopes: z.array(z.enum(AUDIT_SCOPES)).min(1).max(AUDIT_SCOPES.length),
    /** The checkout had uncommitted changes when planned: they are not part of the audit. */
    dirty: z.boolean(),
    files: z.number().int().min(0),
    checks: z
      .array(
        z
          .object({
            id: CheckId,
            scope: z.enum(AUDIT_SCOPES),
            title: Text(200),
            requires: z.array(Text(200)).max(8),
            availability: z.enum(["available", "blocked", "not-applicable"]),
            reasonCode: Code.optional(),
          })
          .strict(),
      )
      .max(AUDIT_LIMITS.checks),
    effectivePolicy: Text(500),
    isolation: z.enum(["static-only", "verified-read-only", "unavailable"]),
    /** Deep only: the client and the requested model (null: the account's default). */
    agent: z
      .object({ client: Text(40), model: Text(80).nullable(), effort: Text(20).nullable() })
      .strict()
      .optional(),
    createdAt: Iso,
  })
  .strict();
export type AuditPlan = z.infer<typeof AuditPlanSchema>;

export const AuditEvidenceSchema = z
  .object({
    id: z.string().regex(/^ev-[0-9a-f]{16}$/),
    kind: z.enum(["file", "check", "knowledge", "review"]),
    commit: Sha40,
    path: RelPath.optional(),
    startLine: Line.optional(),
    endLine: Line.optional(),
    /** SHA-256 of the exact cited lines (file, knowledge) or of the adapter's own result. */
    digest: Sha64,
    adapterId: Text(80),
    toolVersion: Text(80),
    /** The excerpt held a secret-like value that was masked. */
    redacted: z.boolean(),
    excerpt: z.string().max(2000).optional(),
  })
  .strict()
  .refine((e) => (e.endLine ?? e.startLine ?? 1) >= (e.startLine ?? 1), "a line range in order");
export type AuditEvidence = z.infer<typeof AuditEvidenceSchema>;

export const AuditFindingSchema = z
  .object({
    fingerprint: FindingFingerprint,
    ruleId: z.string().regex(/^[a-z][a-z0-9._:/-]{0,159}$/i, "a rule id"),
    checkId: CheckId,
    scope: z.enum(AUDIT_SCOPES),
    severity: z.enum(SEVERITIES),
    assurance: z.enum(ASSURANCES),
    title: Text(300),
    explanation: Text(2000),
    evidenceIds: z.array(z.string()).min(1).max(16),
    remediation: Text(2000),
    confidence: z.enum(["low", "medium", "high"]).optional(),
    /** A heuristic for a person to weigh: never a violation of a policy. */
    advisory: z.boolean().optional(),
  })
  .strict();
export type AuditFinding = z.infer<typeof AuditFindingSchema>;

export const AuditCheckSchema = z
  .object({
    id: CheckId,
    scope: z.enum(AUDIT_SCOPES),
    state: z.enum(CHECK_STATES),
    reasonCode: Code.optional(),
    /** One sentence for a person: why it is incomplete, not applicable or not checked. */
    note: z.string().max(600).optional(),
    coverage: Coverage.optional(),
    /** The adapter and the exact configuration that judged: a comparison needs both equal. */
    adapterVersion: Text(80).optional(),
    configDigest: Sha64.optional(),
    durationMs: z.number().int().min(0).optional(),
    cached: z.boolean().optional(),
  })
  .strict();
export type AuditCheck = z.infer<typeof AuditCheckSchema>;

export const AuditUsageSchema = z
  .object({
    client: Text(40),
    clientVersion: Text(40).nullable(),
    models: z.array(Text(80)).max(8),
    input: z.number().int().min(0).optional(),
    output: z.number().int().min(0).optional(),
    cacheRead: z.number().int().min(0).optional(),
    cacheWrite: z.number().int().min(0).optional(),
    reasoning: z.number().int().min(0).optional(),
    completeness: z.enum(["complete", "lower-bound", "unavailable"]),
  })
  .strict();
export type AuditUsage = z.infer<typeof AuditUsageSchema>;

export const AuditReportSchema = z
  .object({
    schema: z.literal(AUDIT_SCHEMAS.report),
    runId: RunId,
    planId: PlanId,
    repositoryKey: RepositoryKey,
    ref: Text(255),
    commit: Sha40,
    tree: Sha40,
    configDigest: Sha64,
    mode: z.enum(AUDIT_MODES),
    scopes: z.array(z.enum(AUDIT_SCOPES)).min(1),
    state: z.enum(RUN_STATES),
    startedAt: Iso,
    endedAt: Iso.optional(),
    checks: z.array(AuditCheckSchema).max(AUDIT_LIMITS.checks),
    findings: z.array(AuditFindingSchema).max(AUDIT_LIMITS.findings),
    evidence: z.array(AuditEvidenceSchema).max(AUDIT_LIMITS.evidence),
    /** Findings beyond the limit: counted, never silently dropped. */
    omitted: z.number().int().min(0),
    /** Agent claims refused because their evidence did not hold, by reason. */
    rejected: z.record(z.string(), z.number().int().min(0)).optional(),
    usage: AuditUsageSchema.optional(),
    limitations: z.array(Text(500)).max(20),
  })
  .strict()
  .superRefine((r, ctx) => {
    const known = new Set(r.evidence.map((e) => e.id));
    for (const f of r.findings)
      if (f.evidenceIds.some((id) => !known.has(id)))
        ctx.addIssue({ code: "custom", message: "a finding cites evidence the report lacks" });
    if (r.evidence.some((e) => e.commit !== r.commit))
      ctx.addIssue({ code: "custom", message: "evidence of another commit" });
  });
export type AuditReport = z.infer<typeof AuditReportSchema>;

export const AuditComparisonSchema = z
  .object({
    schema: z.literal(AUDIT_SCHEMAS.comparison),
    previousRunId: RunId,
    currentRunId: RunId,
    previousCommit: Sha40,
    currentCommit: Sha40,
    /** Every check of the earlier run completed again under the same rules and configuration. */
    comparable: z.boolean(),
    introduced: z.array(FindingFingerprint),
    persistent: z.array(FindingFingerprint),
    resolved: z.array(FindingFingerprint),
    unknown: z.array(FindingFingerprint),
    /** Why a check could not be compared, by check id. */
    reasons: z.record(z.string(), Code),
  })
  .strict();
export type AuditComparison = z.infer<typeof AuditComparisonSchema>;

export const AUDIT_EVENT_TYPES = [
  "audit.started",
  "check.completed",
  "audit.completed",
  "audit.failed",
  "audit.cancelled",
] as const;
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

/** One journal event: identifiers and counts only, so it may leave the machine. */
export interface AuditEvent {
  schema: typeof AUDIT_SCHEMAS.event;
  /** `<runId>:<sequence>`: unique and stable, so a replay is recognised. */
  eventId: string;
  runId: string;
  repositoryKey: string;
  commit: string;
  sequence: number;
  at: string;
  type: AuditEventType;
  detail: Record<string, string | number | boolean | null>;
}

/** An event as CloudEvents 1.0. It asks for nothing and starts nothing. */
export function auditCloudEvent(e: AuditEvent): Record<string, unknown> {
  return {
    specversion: "1.0",
    id: e.eventId,
    source: `urn:comforge:audit:${e.repositoryKey}`,
    type: `io.comforge.${e.type.startsWith("check.") ? `audit.${e.type}` : e.type}.v1`,
    subject: e.runId,
    time: e.at,
    datacontenttype: "application/json",
    data: { commit: e.commit, sequence: e.sequence, ...e.detail },
  };
}

export const sha256Hex = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

/**
 * A finding's identity across commits: the repository, the rule, where it is and what it is about.
 * Never the commit, a time, a line number or the wording, so a finding that moved is the same one.
 */
export function fingerprintOf(input: {
  repositoryKey: string;
  scope: AuditScope;
  ruleId: string;
  path?: string;
  subject: string;
}): string {
  return sha256Hex(
    canonical({
      repositoryKey: input.repositoryKey,
      scope: input.scope,
      ruleId: input.ruleId,
      location: input.path ?? "",
      subject: input.subject.normalize("NFC").replace(/\s+/g, " ").trim(),
    }),
  );
}

/** States in which a check's silence about a finding means something. */
const CONCLUSIVE: readonly CheckState[] = ["pass", "findings"];

/**
 * What changed between two runs of one repository. A finding is `resolved` only when the check
 * that reported it ran to the end again, under the same adapter version and configuration, and no
 * longer reports it. Anything less is `unknown`: silence from a check that did not finish, or from
 * an agent (whose next look may simply differ), proves nothing.
 */
export function compareReports(previous: AuditReport, current: AuditReport): AuditComparison {
  const reasons: Record<string, string> = {};
  const before = new Map(previous.checks.map((c) => [c.id, c]));
  const after = new Map(current.checks.map((c) => [c.id, c]));
  const why = (id: string): string | null => {
    const a = before.get(id);
    const b = after.get(id);
    if (previous.repositoryKey !== current.repositoryKey) return "REPOSITORY_DIFFERS";
    if (id.startsWith("deep.")) return "NOT_DETERMINISTIC";
    if (!a) return "CHECK_NOT_IN_PREVIOUS";
    if (!b) return "CHECK_NOT_IN_CURRENT";
    if (!CONCLUSIVE.includes(a.state)) return "PREVIOUS_INCOMPLETE";
    if (!CONCLUSIVE.includes(b.state)) return "CURRENT_INCOMPLETE";
    if (a.adapterVersion !== b.adapterVersion) return "RULES_DIFFER";
    if (a.configDigest !== b.configDigest) return "CONFIGURATION_DIFFERS";
    return null;
  };
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    // A check that applied to neither run compares nothing and hides nothing.
    const idle = (c?: AuditCheck) =>
      c === undefined || c.state === "not-applicable" || c.state === "not-checked";
    if (idle(before.get(id)) && idle(after.get(id))) continue;
    const reason = why(id);
    if (reason) reasons[id] = reason;
  }
  const now = new Set(current.findings.map((f) => f.fingerprint));
  const then = new Set(previous.findings.map((f) => f.fingerprint));
  const out = {
    introduced: [] as string[],
    persistent: [] as string[],
    resolved: [] as string[],
    unknown: [] as string[],
  };
  for (const f of current.findings)
    if (then.has(f.fingerprint)) out.persistent.push(f.fingerprint);
    else (reasons[f.checkId] ? out.unknown : out.introduced).push(f.fingerprint);
  // A policy engine words its own findings. When the same rule reports something new in the same
  // file, the old finding may be that one in other words: not called resolved.
  const engineWorded = (f: AuditFinding) => /^(?:architecture|security)\./.test(f.checkId);
  const at = (r: AuditReport, f: AuditFinding) =>
    `${f.ruleId}\n${r.evidence.find((e) => e.id === f.evidenceIds[0])?.path ?? ""}`;
  const reworded = new Set(
    current.findings
      .filter((f) => engineWorded(f) && !then.has(f.fingerprint))
      .map((f) => at(current, f)),
  );
  // A report that dropped findings beyond its limit cannot show that one is gone.
  for (const f of previous.findings)
    if (!now.has(f.fingerprint))
      (reasons[f.checkId] ||
      current.omitted > 0 ||
      (engineWorded(f) && reworded.has(at(previous, f)))
        ? out.unknown
        : out.resolved
      ).push(f.fingerprint);
  for (const list of Object.values(out)) list.sort();
  return AuditComparisonSchema.parse({
    schema: AUDIT_SCHEMAS.comparison,
    previousRunId: previous.runId,
    currentRunId: current.runId,
    previousCommit: previous.commit,
    currentCommit: current.commit,
    comparable:
      Object.keys(reasons).length === 0 && current.omitted === 0 && previous.omitted === 0,
    ...out,
    reasons,
  });
}
