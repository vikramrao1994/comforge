/**
 * Issue #208 §4: a job's evidence, by what each item is worth. Pure, tested as a truth table
 * (ui/test/evidence.test.ts).
 *
 * - verified: the dispatcher's own verification at a recorded head; required checks complete and
 *   passing at the delivered head; a tool record kept by the broker under another OS identity.
 * - deferred / pending: not run yet, still running, required checks not all reported, not observed.
 * - failed / stale: checks failed; checks for a head that is not the delivered one.
 * - telemetry: a tool record the agent's own user could have interfered with (same-user or older).
 * - unobserved: nothing recorded the tool use (no broker), or no record at all.
 * - agent-reported: what the agent's attempt says of itself.
 * Green is used only for "verified" and protected observation.
 */
import type { AttemptRecord, ExecutionRecord } from "./execution.ts";
import type { Label } from "./model.ts";
import { toolUseOf } from "./toolUse.ts";
import type { JobSummary } from "./types.ts";

export type EvidenceKind =
  | "verified"
  | "observed"
  | "pending"
  | "deferred"
  | "failed"
  | "stale"
  | "telemetry"
  | "unobserved"
  | "agent-reported";
export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  title: string;
  label: Label;
  detail: string;
  source: string;
}
export const KIND_LABELS: Record<EvidenceKind, string> = {
  verified: "Verified",
  observed: "Observed",
  pending: "Not yet",
  deferred: "Not run or incomplete",
  failed: "Failed",
  stale: "Out of date",
  telemetry: "Telemetry",
  unobserved: "Not observed",
  "agent-reported": "Agent-reported",
};

const short = (h: string | null | undefined) => (h ? h.slice(0, 7) : "?");
const AFTER_VERIFY = new Set(["delivering", "completed"]);

export function evidenceOf(
  job: JobSummary,
  record: (ExecutionRecord & { attempts?: (AttemptRecord & { tools?: unknown })[] }) | null,
): { items: EvidenceItem[]; counts: Record<EvidenceKind, number> } {
  const items: EvidenceItem[] = [];
  const delivered = record?.verifiedHead ?? record?.head ?? null;

  // The dispatcher's own verification.
  if (record?.verifiedHead)
    items.push({
      id: "verification",
      kind: "verified",
      title: "Validation",
      label: { text: `Verified at ${short(record.verifiedHead)}`, tone: "ok" },
      detail:
        "The repository's validation commands passed at this exact head, run by the dispatcher.",
      source: "Job record",
    });
  else if (AFTER_VERIFY.has(job.state) || job.pullRequest)
    items.push({
      id: "verification",
      kind: "deferred",
      title: "Validation",
      label: { text: "Not recorded", tone: "warn" },
      detail: "The record names no verified head for this delivery.",
      source: "Job record",
    });
  else
    items.push({
      id: "verification",
      kind: "pending",
      title: "Validation",
      label: { text: "Not yet", tone: "neutral" },
      detail: "Validation runs after the agent's attempt.",
      source: "Job record",
    });

  // Checks on the pull request, only once there is one.
  if (job.pullRequest) {
    const c = job.ci ?? null;
    if (!c)
      items.push({
        id: "checks",
        kind: "deferred",
        title: "Checks",
        label: { text: "Not observed", tone: "neutral" },
        detail:
          "The dispatcher does not watch this pull request's checks (follow-up off, or an older engine). Look on GitHub.",
        source: "Pull request",
      });
    else if (delivered && c.head && c.head !== delivered)
      items.push({
        id: "checks",
        kind: "stale",
        title: "Checks",
        label: { text: "Another head", tone: "warn" },
        detail: `The checks read are for ${short(c.head)}; the delivered head is ${short(delivered)}.`,
        source: "Pull request",
      });
    else if (c.verdict === "failing")
      items.push({
        id: "checks",
        kind: "failed",
        title: "Checks",
        label: { text: "Failing", tone: "error" },
        detail: c.actionable.length
          ? `Failed: ${c.actionable.join(", ")}.`
          : "A required check failed.",
        source: `Pull request · ${short(c.head)}`,
      });
    else if (c.verdict === "passing" && c.complete)
      items.push({
        id: "checks",
        kind: "verified",
        title: "Checks",
        label: { text: `Passing at ${short(c.head)}`, tone: "ok" },
        detail: "Every required check reported and passed at the delivered head.",
        source: `Pull request · ${short(c.head)}`,
      });
    else if (c.verdict === "passing")
      items.push({
        id: "checks",
        kind: "deferred",
        title: "Checks",
        label: { text: "Passing so far", tone: "info" },
        detail: "Not every required check has reported: not ready to judge.",
        source: `Pull request · ${short(c.head)}`,
      });
    else if (c.verdict === "infrastructure" || c.verdict === "unknown")
      items.push({
        id: "checks",
        kind: "deferred",
        title: "Checks",
        label: {
          text: c.verdict === "infrastructure" ? "Did not finish" : "Cannot be judged",
          tone: "warn",
        },
        detail: c.infrastructure.length
          ? `Did not run to the end: ${c.infrastructure.join(", ")}.`
          : "The checks' statuses could not be classified.",
        source: `Pull request · ${short(c.head)}`,
      });
    else
      items.push({
        id: "checks",
        kind: "pending",
        title: "Checks",
        label: { text: c.verdict === "pending" ? "Running" : "None reported yet", tone: "neutral" },
        detail: "Waiting for the pull request's checks.",
        source: `Pull request · ${short(c.head)}`,
      });
  }

  // Tool use, per attempt (dispatch 0.8.0+).
  const attempts = record?.attempts ?? [];
  for (const a of attempts) {
    const n = a.n ?? 0;
    const view = toolUseOf(a.tools);
    if (!view) {
      items.push({
        id: `tools-${n}`,
        kind: "unobserved",
        title: `Tool use · attempt ${n}`,
        label: { text: "None recorded", tone: "neutral" },
        detail:
          "No MCP server was behind the dispatcher's broker for this attempt, or it ran before dispatch 0.8.0. Whether a tool was used is unknown.",
        source: "Attempt record",
      });
      continue;
    }
    const observed = view.servers.some((s) => s.coverage.text === "Mediated");
    const calls = view.servers.flatMap((s) => s.tools).filter((t) => t.counts).length;
    const protectedRecord = view.assurance.text === "Protected record";
    items.push({
      id: `tools-${n}`,
      kind: !observed ? "unobserved" : protectedRecord ? "observed" : "telemetry",
      title: `Tool use · attempt ${n}`,
      label: !observed
        ? { text: "Not observed", tone: "neutral" }
        : protectedRecord
          ? { text: "Protected record", tone: "ok" }
          : { text: view.assurance.text.split(" · ")[0] ?? "Telemetry", tone: "warn" },
      detail: `${calls} tool${calls === 1 ? "" : "s"} called across ${view.servers.length} server${view.servers.length === 1 ? "" : "s"}. ${view.assurance.why}`,
      source: "Broker record",
    });
  }

  // What each attempt says of itself.
  for (const a of attempts) {
    const status = typeof a.outcome === "string" ? a.outcome : a.outcome?.status;
    if (status)
      items.push({
        id: `agent-${a.n ?? 0}`,
        kind: "agent-reported",
        title: `The agent's own report · attempt ${a.n ?? 0}`,
        label: { text: status, tone: "neutral" },
        detail: "What the agent said of its attempt: a claim, not evidence.",
        source: "Agent",
      });
  }

  const counts = Object.fromEntries(
    Object.keys(KIND_LABELS).map((k) => [k, items.filter((i) => i.kind === k).length]),
  ) as Record<EvidenceKind, number>;
  return { items, counts };
}
