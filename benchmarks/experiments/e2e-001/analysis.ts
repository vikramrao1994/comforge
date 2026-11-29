/**
 * Cost: none — statistics over result records
 *
 * The pre-registered analysis (protocol.json `analysis`): per-cell summaries, cost per
 * successful task with failures included, and paired contrasts with percentile-bootstrap
 * intervals over (repository, task, repetition) units. No p-values.
 */
import { rng } from "../../prng.ts";
import { summarize } from "../../scheduler.ts";

export interface ResultRecord {
  synthetic: boolean;
  runId: string;
  repo: string;
  task: string;
  arm: string;
  repetition: number;
  firstOfCell: boolean;
  success: boolean;
  violations: number;
  costUsd: number;
  tokens: {
    input: number | null;
    cacheWrite: number | null;
    cacheRead: number | null;
    output: number | null;
  };
  wallMs: number;
}

const totalTokens = (r: ResultRecord) =>
  [r.tokens.input, r.tokens.cacheWrite, r.tokens.cacheRead, r.tokens.output].every(
    (v) => v !== null,
  )
    ? (r.tokens.input ?? 0) +
      (r.tokens.cacheWrite ?? 0) +
      (r.tokens.cacheRead ?? 0) +
      (r.tokens.output ?? 0)
    : null;

export function cellSummaries(records: ResultRecord[]) {
  const cells = new Map<string, ResultRecord[]>();
  for (const r of records) {
    const k = `${r.arm}|${r.repo}|${r.task}`;
    cells.set(k, [...(cells.get(k) ?? []), r]);
  }
  return [...cells.entries()].sort().map(([key, rs]) => {
    const [arm, repo, task] = key.split("|") as [string, string, string];
    const successes = rs.filter((r) => r.success).length;
    const cost = rs.reduce((a, r) => a + r.costUsd, 0);
    return {
      arm,
      repo,
      task,
      runs: rs.length,
      successes,
      completionRate: rs.length ? successes / rs.length : null,
      costPerSuccessUsd: successes ? cost / successes : null,
      totalCostUsd: cost,
      violations: rs.reduce((a, r) => a + r.violations, 0),
      cost: summarize(rs.map((r) => r.costUsd)),
      wallMs: summarize(rs.map((r) => r.wallMs)),
      tokens: summarize(rs.map(totalTokens).filter((v): v is number => v !== null)),
      exploratory: rs.length < 5,
    };
  });
}

type Metric = "costUsd" | "wallMs" | "tokens" | "success";
const metricValue = (r: ResultRecord, m: Metric): number | null =>
  m === "success" ? (r.success ? 1 : 0) : m === "tokens" ? totalTokens(r) : r[m];

/** Paired differences (b − a) over units both arms ran, with a seeded percentile bootstrap. */
export function pairedContrast(
  records: ResultRecord[],
  a: string,
  b: string,
  metric: Metric,
  o: { resamples?: number; seed?: string } = {},
) {
  const unit = (r: ResultRecord) => `${r.repo}|${r.task}|${r.repetition}`;
  const byArm = (arm: string) =>
    new Map(records.filter((r) => r.arm === arm).map((r) => [unit(r), r]));
  const ra = byArm(a);
  const rb = byArm(b);
  const diffs: number[] = [];
  for (const [u, x] of ra) {
    const y = rb.get(u);
    const vx = metricValue(x, metric);
    const vy = y ? metricValue(y, metric) : null;
    if (vx !== null && vy !== null) diffs.push(vy - vx);
  }
  const n = diffs.length;
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
  if (n === 0)
    return { a, b, metric, pairs: 0, meanDifference: null, interval95: null, exploratory: true };
  const next = rng(o.seed ?? "e2e-001/bootstrap");
  const means: number[] = [];
  for (let i = 0; i < (o.resamples ?? 10_000); i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += diffs[Math.floor(next() * n)] as number;
    means.push(s / n);
  }
  means.sort((x, y) => x - y);
  const q = (p: number) =>
    means[Math.min(means.length - 1, Math.floor(p * means.length))] as number;
  const baseline = mean(
    [...ra.values()].map((r) => metricValue(r, metric)).filter((v): v is number => v !== null),
  );
  return {
    a,
    b,
    metric,
    pairs: n,
    meanDifference: mean(diffs),
    relativeToA: baseline ? mean(diffs) / baseline : null,
    interval95: [q(0.025), q(0.975)] as [number, number],
    exploratory: n < 5,
  };
}
