import {
  AUDIT_MODES,
  AUDIT_SCOPES,
  type AuditMode,
  type AuditScope,
  PlanId,
  RunId,
} from "../audit/contracts.ts";
import { loadDispatch } from "../audit/deep.ts";
import { type AuditOptions, openAudits } from "../audit/engine.ts";
import { draftRemediation } from "../audit/remediation.ts";
import { EXIT, fail } from "../errors.ts";
import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";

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
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ACTION_FLAGS: Readonly<Record<AuditAction, readonly string[]>> = {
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
export const AUDIT_COMMON_FLAGS = ["--config", "--repository"] as const;

export interface AuditCommandOptions {
  action: AuditAction;
  config?: string;
  repository?: string;
  scopes?: string[];
  ref?: string;
  mode?: string;
  model?: string;
  effort?: string;
  planId?: string;
  runId?: string;
  from?: string;
  to?: string;
  limit?: number;
  since?: string;
  format?: string;
  findings?: string[];
  client?: string;
  execute?: boolean;
}

export async function audit(
  rt: Runtime,
  o: AuditCommandOptions,
  engine: AuditOptions = {},
): Promise<CommandResult> {
  const id = (value: string | undefined, flag: string, schema: typeof RunId): string => {
    const r = schema.safeParse(value);
    return r.success ? r.data : fail("usage", `audit ${o.action} needs ${flag}`, { flag });
  };
  // Arguments first: a usage error opens nothing.
  const scopes = o.scopes?.map((s) =>
    (AUDIT_SCOPES as readonly string[]).includes(s)
      ? (s as AuditScope)
      : fail("usage", `--scopes takes ${AUDIT_SCOPES.join(", ")}`, { unknown: s }),
  );
  if (o.mode !== undefined && !(AUDIT_MODES as readonly string[]).includes(o.mode))
    fail("usage", `--mode is ${AUDIT_MODES.join(" or ")}`);
  if (o.format !== undefined && !["journal", "cloudevents"].includes(o.format))
    fail("usage", "--format is journal or cloudevents");
  const since = o.since === undefined ? undefined : Number(o.since);
  if (since !== undefined && (!Number.isSafeInteger(since) || since < 0))
    fail("usage", "--since is the sequence number of the last event you have");
  const audits = await openAudits(
    rt,
    { ...engine, ...(o.config ? { configFile: o.config } : {}) },
    o.repository,
  );
  const result = (value: Record<string, unknown>, exit?: CommandResult["exit"]): CommandResult => ({
    result: { action: o.action, ...value },
    ...(exit === undefined ? {} : { exit }),
  });
  switch (o.action) {
    case "plan":
      return result({
        plan: await audits.plan({
          ...(o.ref !== undefined ? { ref: o.ref } : {}),
          ...(scopes ? { scopes } : {}),
          ...(o.mode ? { mode: o.mode as AuditMode } : {}),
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
      return result(
        await audits.events(id(o.runId, "--run-id", RunId), {
          ...(since !== undefined ? { since } : {}),
          ...(o.format ? { format: o.format } : {}),
        }),
      );
    case "draft": {
      const r = await audits.report(id(o.runId, "--run-id", RunId));
      return result({ draft: draftRemediation(r.report, o.findings ?? []), current: r.current });
    }
    case "handoff": {
      const r = await audits.report(id(o.runId, "--run-id", RunId));
      const d = await loadDispatch();
      if (!d) return fail("usage", "a handoff needs @comforge/dispatch 0.9.0 or later");
      const client = (d.HANDOFF_CLIENTS as readonly string[]).includes(o.client ?? "generic")
        ? ((o.client ?? "generic") as (typeof d.HANDOFF_CLIENTS)[number])
        : fail("usage", `--client is ${d.HANDOFF_CLIENTS.join(", ")}`);
      const facts = {
        schema: d.HANDOFF_SCHEMA as typeof d.HANDOFF_SCHEMA,
        repositoryKey: audits.key,
        auditRunId: r.report.runId,
        baseSha: r.report.commit,
        candidateSha: r.report.commit,
        checkout: audits.repo.root,
        checkpoint: `audit-${r.report.state}`,
        reasonCode: r.report.state,
        dirtySummary: { tracked: 0, untracked: 0, paths: [] },
        validation: { status: "not-run" as const },
        artifactRefs: [],
        knowledgeRefs: [],
        excerpts: r.report.findings.slice(0, 20).map((f) => {
          const e = r.report.evidence.find((x) => x.id === f.evidenceIds[0]);
          return d.handoffText(
            `[${f.severity}, ${f.assurance}] ${f.title}${e?.path ? ` (${e.path}${e.startLine ? `:${e.startLine}` : ""})` : ""}`,
          );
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
export function renderAudit(result: Record<string, unknown>): string {
  const lines: string[] = [];
  type Row = Record<string, unknown>;
  const short = (sha: unknown) => String(sha).slice(0, 12);
  if (result.plan) {
    const p = result.plan as Row;
    lines.push(
      `audit plan ${p.id}`,
      `  ${p.repositoryKey} at ${p.ref} (${short(p.commit)}), ${p.mode}, ${p.files} files${p.dirty ? "; uncommitted changes are not included" : ""}`,
      `  ${p.effectivePolicy}`,
    );
    for (const c of p.checks as Row[])
      lines.push(
        `  ${String(c.availability).padEnd(14)} ${c.id}${c.reasonCode ? ` (${c.reasonCode})` : ""}`,
      );
    lines.push(
      `run it: comforge audit run --plan-id ${p.id}${p.mode === "deep" ? " --execute" : ""}`,
    );
  } else if (result.run) {
    const r = result.run as Row;
    lines.push(
      `audit ${r.runId}: ${r.state}${r.reasonCode ? ` (${r.reasonCode})` : ""} at ${short(r.commit)}${r.current === false ? ", which the ref no longer names" : ""}`,
    );
    for (const c of r.checks as Row[]) {
      const v = c.coverage as { checked: number; expected: number } | undefined;
      lines.push(
        `  ${String(c.state).padEnd(14)} ${c.id}${v ? ` ${v.checked}/${v.expected}` : ""}${c.reasonCode ? ` (${c.reasonCode})` : ""}`,
      );
    }
    const counts = Object.entries(r.counts as Record<string, number>);
    lines.push(
      `findings: ${counts.length > 0 ? counts.map(([k, n]) => `${n} ${k}`).join(", ") : "none reported"} (comforge audit report --run-id ${r.runId})`,
    );
  } else if (result.report) {
    const r = result.report as Row;
    lines.push(`audit report ${r.runId}: ${r.state} at ${short(r.commit)}`);
    const evidence = new Map((r.evidence as Row[]).map((e) => [e.id, e]));
    for (const f of r.findings as Row[]) {
      const e = evidence.get((f.evidenceIds as string[])[0] ?? "");
      lines.push(
        `${String(f.severity).toUpperCase()} ${f.title} [${f.assurance}]`,
        `  ${e?.path ?? f.checkId}${e?.startLine ? `:${e.startLine}` : ""}  ${String(f.fingerprint).slice(0, 12)}`,
        `  fix: ${f.remediation}`,
      );
    }
    for (const l of r.limitations as string[]) lines.push(`note: ${l}`);
  } else if (result.comparison) {
    const c = result.comparison as Record<string, string[]>;
    const titles = result.findings as Record<string, Row>;
    lines.push(
      `audit comparison ${short(c.previousCommit)} → ${short(c.currentCommit)}${c.comparable ? "" : " (not every check is comparable)"}`,
    );
    for (const k of ["introduced", "persistent", "resolved", "unknown"])
      for (const f of c[k] ?? []) lines.push(`  ${k.padEnd(10)} ${titles[f]?.title ?? f}`);
  } else if (result.draft) return `${(result.draft as { body: string }).body}`;
  else if (typeof result.prompt === "string") return result.prompt;
  else if (Array.isArray(result.runs)) {
    lines.push(`${result.repositoryKey}: ${result.total} audit(s)`);
    for (const r of result.runs as Row[])
      lines.push(
        `  ${r.runId} ${String(r.state).padEnd(10)} ${short(r.commit)} ${r.mode} ${r.startedAt}`,
      );
  } else return `${JSON.stringify(result, null, 2)}\n`;
  return `${lines.join("\n")}\n`;
}
