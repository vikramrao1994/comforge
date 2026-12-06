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
] as const;
export type JobId = (typeof EXPECTED_JOBS)[number];

export interface NeedsEntry {
  readonly result?: string;
  readonly outputs?: Readonly<Record<string, string>>;
}
export type Needs = Readonly<Record<string, NeedsEntry>>;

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
    for (const job of [d.jobs?.workerUser, d.jobs?.rehearsal, d.jobs?.website])
      if (typeof job?.run !== "boolean") return undefined;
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

  /** What each job must report: its result and, where it has one, its `executed` output. */
  const expected: Record<JobId, { result: string; executed?: string }> = {
    impact: { result: "success" },
    checks: { result: "success" },
    test: { result: "success", executed: decision?.tests.mode ?? "full" },
    "worker-user": {
      result: "success",
      executed: (decision?.jobs.workerUser.run ?? true) ? "full" : "none",
    },
    rehearsal: {
      result: "success",
      executed: (decision?.jobs.rehearsal.run ?? true) ? "full" : "none",
    },
    // Not a required check, so it is skipped as a job instead of as steps.
    website: { result: (decision?.jobs.website.run ?? true) ? "success" : "skipped" },
  };

  for (const job of EXPECTED_JOBS) {
    const want = expected[job];
    const got = needs[job];
    const wanted = want.executed ? `${want.result}, executed ${want.executed}` : want.result;
    if (!got || typeof got.result !== "string") {
      problems.push(`${job}: no result`);
      rows.push({ job, expected: wanted, actual: "missing", ok: false });
      continue;
    }
    const executed = got.outputs?.executed;
    const actual = want.executed
      ? `${got.result}, executed ${executed || "(not reported)"}`
      : got.result;
    const ok =
      got.result === want.result && (want.executed === undefined || executed === want.executed);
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
