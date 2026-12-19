/**
 * `bun tooling/ci/gate.ts` — the one aggregate result of CI (job `gate` in ci.yml).
 *
 * It runs with `always()` and compares what every job did (`CI_NEEDS`, the workflow's `needs`
 * context) with what the impact decision said it should do (`CI_DECISION`). It passes only when
 * each expected job is present and
 *
 * - succeeded, when the decision ran it;
 * - reported the intended no-op (`executed`), or was skipped by its condition, when the decision
 *   routed it off;
 * - did the amount of work the decision asked for (`executed` equals the decided mode).
 *
 * A missing job, an unexpected one, a failure, a cancellation, a skip nobody decided, or a job
 * that did less than decided fails the gate. Without a readable decision every job must have done
 * full work, and the gate still fails, because the classifier itself failed.
 */
import { appendFileSync, existsSync } from "node:fs";
import type { Decision } from "./impact";
import { SCHEMA } from "./impact";

/** The jobs the gate depends on. A change to ci.yml's job set must change this list too. */
export const EXPECTED_JOBS = [
  "impact",
  "checks",
  "test",
  "worker-user",
  "rehearsal",
  "website",
  "knowledge-host",
  "desktop",
  "examples",
  "mcp-view",
] as const;
export type JobId = (typeof EXPECTED_JOBS)[number];

export interface NeedsEntry {
  readonly result?: string;
  readonly outputs?: Readonly<Record<string, string>>;
}
export type Needs = Readonly<Record<string, NeedsEntry>>;

interface Outcome {
  readonly result: string;
  readonly executed?: string;
}

export interface Verdict {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly rows: readonly { job: string; expected: string; actual: string; ok: boolean }[];
}

function parseDecision(raw: string | undefined): Decision | undefined {
  if (!raw) return undefined;
  try {
    const d = JSON.parse(raw) as Decision;
    if (d?.schema !== SCHEMA) return undefined;
    if (!["full", "selected", "none"].includes(d.tests?.mode)) return undefined;
    for (const job of [
      d.jobs?.packageSuites,
      d.jobs?.workerUser,
      d.jobs?.rehearsal,
      d.jobs?.website,
      d.jobs?.knowledgeHost,
      d.jobs?.desktop,
      d.jobs?.examples,
      d.jobs?.mcpView,
    ])
      if (typeof job?.run !== "boolean") return undefined;
    // The desktop job also says how much it does; a mode that contradicts `run` is no decision.
    const mode = d.jobs.desktop.mode;
    if (!["full", "window", "none"].includes(mode)) return undefined;
    if (d.jobs.desktop.run !== (mode !== "none")) return undefined;
    return d;
  } catch {
    return undefined;
  }
}

export function evaluate(needs: Needs, rawDecision: string | undefined): Verdict {
  const problems: string[] = [];
  const rows: Verdict["rows"][number][] = [];
  const decision = parseDecision(rawDecision);
  if (!decision)
    problems.push("the impact decision is missing or unreadable; every job must have run in full");

  for (const job of Object.keys(needs))
    if (!(EXPECTED_JOBS as readonly string[]).includes(job)) problems.push(`unexpected job ${job}`);

  /**
   * The outcomes each job may report. A job the decision runs must succeed and report the work it
   * was given. A routed-off job may be skipped as a job (`skipped`: CI_SKIP_ROUTED_JOBS is set,
   * the live mode) or report the no-op (`success`, executed `none`: its steps were skipped, the
   * rollback mode; docs/contributing/ci.md#required-checks). Nothing else is accepted.
   */
  const routed = (run: boolean, executed: string): Outcome[] =>
    run
      ? [{ result: "success", executed }]
      : [{ result: "success", executed: "none" }, { result: "skipped" }];
  const testMode = decision?.tests.mode ?? "full";
  const expected: Record<JobId, Outcome[]> = {
    impact: [{ result: "success" }],
    checks: [
      {
        result: "success",
        executed: (decision?.jobs.packageSuites.run ?? true) ? "full" : "governance",
      },
    ],
    test: routed(testMode !== "none", testMode),
    "worker-user": routed(decision?.jobs.workerUser.run ?? true, "full"),
    rehearsal: routed(decision?.jobs.rehearsal.run ?? true, "full"),
    // Not a required check: it is skipped as a job instead of as steps.
    website:
      (decision?.jobs.website.run ?? true) ? [{ result: "success" }] : [{ result: "skipped" }],
    // Not a required check either; skipped as a job.
    "knowledge-host":
      (decision?.jobs.knowledgeHost.run ?? true)
        ? [{ result: "success" }]
        : [{ result: "skipped" }],
    // Not a required check either; skipped as a job. Where it runs it reports its mode: every
    // check on every target (`full`), or the window's checks only (`window`).
    desktop:
      (decision?.jobs.desktop.run ?? true)
        ? [{ result: "success", executed: decision?.jobs.desktop.mode ?? "full" }]
        : [{ result: "skipped" }],
    // Not a required check either; skipped as a job.
    examples:
      (decision?.jobs.examples.run ?? true) ? [{ result: "success" }] : [{ result: "skipped" }],
    // Not a required check either; skipped as a job.
    "mcp-view":
      (decision?.jobs.mcpView.run ?? true) ? [{ result: "success" }] : [{ result: "skipped" }],
  };
  const show = (o: Outcome) =>
    o.executed === undefined ? o.result : `${o.result}, executed ${o.executed}`;

  for (const job of EXPECTED_JOBS) {
    const allowed = expected[job];
    const got = needs[job];
    const wanted = allowed.map(show).join(" or ");
    if (!got || typeof got.result !== "string") {
      problems.push(`${job}: no result`);
      rows.push({ job, expected: wanted, actual: "missing", ok: false });
      continue;
    }
    const executed = got.outputs?.executed;
    const reports = allowed.some((o) => o.executed !== undefined);
    const actual =
      reports && got.result !== "skipped"
        ? `${got.result}, executed ${executed || "(not reported)"}`
        : got.result;
    const ok = allowed.some(
      (o) => got.result === o.result && (o.executed === undefined || executed === o.executed),
    );
    if (!ok) problems.push(`${job}: expected ${wanted}; got ${actual}`);
    rows.push({ job, expected: wanted, actual, ok });
  }
  return { ok: problems.length === 0, problems, rows };
}

export function report(v: Verdict): string {
  return [
    `## CI gate: ${v.ok ? "passed" : "failed"}`,
    "",
    "| Job | Expected | Actual | |",
    "|---|---|---|---|",
    ...v.rows.map(
      (r) => `| ${r.job} | ${r.expected} | ${r.actual} | ${r.ok ? "ok" : "**mismatch**"} |`,
    ),
    "",
    ...v.problems.map((p) => `- ${p}`),
    "",
  ].join("\n");
}

if (import.meta.main) {
  let needs: Needs = {};
  try {
    needs = JSON.parse(process.env.CI_NEEDS ?? "") as Needs;
  } catch {
    // An unreadable `needs` context leaves every expected job without a result, which fails.
  }
  const verdict = evaluate(needs, process.env.CI_DECISION);
  const text = report(verdict);
  if (process.env.GITHUB_STEP_SUMMARY && existsSync(process.env.GITHUB_STEP_SUMMARY))
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
  if (!verdict.ok) process.exit(1);
}
