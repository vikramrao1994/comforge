/**
 * Cost: none — schedule construction, digest pinning and statistics over result records
 *
 * The staged schedules: compact.json (at most 41 planned live runs in three stages) and
 * governance.json (a 2-run diagnostic stage and a 20-run comparative stage). Each inherits
 * everything from protocol.json except the schedule and the analysis, and freezes the base
 * protocol and the evaluator's sources by digest, so a change to either is visible as a
 * mismatch before any run starts. A stage belongs to exactly one file, and an authorization for
 * it binds that file's digest.
 *
 *   bun benchmarks/experiments/e2e-001/compact.ts --pin     rewrite the digests in both files
 *   bun benchmarks/experiments/e2e-001/compact.ts --check   exit 1 when a pinned digest differs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson, sha256, shuffled } from "../../prng.ts";
import type { ScheduledRun } from "../../scheduler.ts";
import { summarize } from "../../scheduler.ts";
import type { ArmId, RepoId, TaskId } from "../../types.ts";

const DIR = import.meta.dir;
const REPO = path.resolve(DIR, "../../..");
const FILE = path.join(DIR, "compact.json");
const GOVERNANCE_FILE = path.join(DIR, "governance.json");

export type CompactStageId =
  | "compact-smoke"
  | "compact-pilot"
  | "compact-final"
  | "governance-diagnostic"
  | "governance";
export interface CompactStage {
  id: CompactStageId;
  seed: string;
  runs: number;
  arms: ArmId[];
  units: { repo: RepoId; task: TaskId; scenario?: string; variant?: string }[];
  repetitions: number;
  maxRetries: number;
  /** Run ids start with this letter (default "r"). */
  runIdPrefix?: string;
  /** Independent repetitions: a fixture seed per repetition instead of one per stage. */
  fixtureSeedPerRepetition?: boolean;
  /** Pre-registered paired contrasts for the stage report. */
  contrasts?: [ArmId, ArmId][];
}
interface CompactFile {
  id: string;
  version: string;
  label: string;
  baseProtocol: { file: string; sha256: string; version: string };
  evaluator: { files: Record<string, string> };
  packages: Record<string, string>;
  model: { proposed: string };
  resources: {
    wallMsPerSession: number;
    inactivityMs: number;
    softMaxTurns: number;
    softMaxContextTokens: number;
    maxAttemptsPerRun: number;
  };
  isolation: { recommended: string };
  stages: CompactStage[];
}

export const compactText = () => readFileSync(FILE, "utf8");
export const COMPACT = JSON.parse(compactText()) as CompactFile;
/** What an authorization's protocolDigest binds for a compact stage. */
export const COMPACT_DIGEST = sha256(readFileSync(FILE));
export const GOVERNANCE = JSON.parse(readFileSync(GOVERNANCE_FILE, "utf8")) as CompactFile;
export const GOVERNANCE_DIGEST = sha256(readFileSync(GOVERNANCE_FILE));

export interface Campaign {
  file: string;
  data: CompactFile;
  digest: string;
}
const CAMPAIGNS: Campaign[] = [
  { file: FILE, data: COMPACT, digest: COMPACT_DIGEST },
  { file: GOVERNANCE_FILE, data: GOVERNANCE, digest: GOVERNANCE_DIGEST },
];

/** The schedule file a stage belongs to. */
export function campaignOf(id: CompactStageId): Campaign {
  const c = CAMPAIGNS.find((x) => x.data.stages.some((s) => s.id === id));
  if (!c) throw new Error(`no schedule file has a stage ${id}`);
  return c;
}

export function compactStage(id: CompactStageId): CompactStage {
  return campaignOf(id).data.stages.find((x) => x.id === id) as CompactStage;
}

/** Digests a schedule file pins, recomputed from the files on disk. */
export function currentPins(campaign: CompactFile = COMPACT) {
  return {
    baseProtocol: sha256(readFileSync(path.join(DIR, campaign.baseProtocol.file))),
    evaluator: Object.fromEntries(
      Object.keys(campaign.evaluator.files).map((f) => [
        f,
        sha256(readFileSync(path.join(REPO, f))),
      ]),
    ),
  };
}

/** Every pinned digest that no longer matches its file; empty when the schedule is intact. */
export function pinMismatches(campaign: CompactFile = COMPACT): string[] {
  const now = currentPins(campaign);
  const out: string[] = [];
  if (now.baseProtocol !== campaign.baseProtocol.sha256) out.push(campaign.baseProtocol.file);
  for (const [f, d] of Object.entries(now.evaluator))
    if (campaign.evaluator.files[f] !== d) out.push(f);
  return out;
}

/**
 * The stage's runs. Units are shuffled per repetition; a unit's arms run back to back, in a
 * seeded order in repetition 1 and the reverse in repetition 2 (counterbalanced). Fixture seeds
 * are per stage and repository, so the arms and repetitions of a task see the same files.
 */
export function compactSchedule(id: CompactStageId): { runs: ScheduledRun[]; digest: string } {
  const s = compactStage(id);
  const runs: ScheduledRun[] = [];
  const armOrder = new Map(
    s.units.map((u) => [
      `${u.repo}|${u.task}`,
      shuffled(s.arms, `${s.seed}:arms:${u.repo}:${u.task}`),
    ]),
  );
  const prefix = s.runIdPrefix ?? "r";
  for (let rep = 1; rep <= s.repetitions; rep++) {
    for (const u of shuffled(s.units, `${s.seed}:units:rep${rep}`)) {
      const order = armOrder.get(`${u.repo}|${u.task}`) as ArmId[];
      for (const arm of rep % 2 === 1 ? order : [...order].reverse())
        runs.push({
          runId: `${prefix}${rep}-${u.repo}-${u.task}-${arm}`,
          index: runs.length + 1,
          repetition: rep,
          repo: u.repo,
          task: u.task,
          arm,
          firstOfCell: rep === 1,
          fixtureSeed: s.fixtureSeedPerRepetition
            ? `${s.seed}:${u.repo}:${u.task}:rep${rep}`
            : `${s.seed}:${u.repo}`,
          // Present only where the stage declares them, so earlier schedules' digests hold.
          ...(u.scenario ? { scenario: u.scenario } : {}),
          ...(u.variant ? { variant: u.variant } : {}),
        });
    }
  }
  return { runs, digest: sha256(canonicalJson(runs)) };
}

// ───────────────────────────── report ─────────────────────────────

/** The fields of a live result record (runner.ts) the report reads. */
export interface LiveRecord {
  synthetic: boolean;
  runId: string;
  repo: string;
  task: string;
  arm: string;
  repetition: number;
  attempt: number;
  totals: {
    inputTokens: number | null;
    outputTokens: number | null;
    cacheCreationTokens: number | null;
    cacheReadTokens: number | null;
  };
  sessions: { outcome: { wallMs: number; peakContextTokens: number | null; stop: string } }[];
  cost: { apiEquivalentUsd: number | null };
  quality: { success: boolean };
  policyViolations: unknown[];
  embedding?: { calls: number; tokens: number; refused: number };
}
export interface LedgerEvent {
  event: string;
  runId: string;
  attempt: number;
  reason?: string;
}

const tokensOf = (r: LiveRecord) => {
  const t = r.totals;
  const parts = [t.inputTokens, t.cacheCreationTokens, t.cacheReadTokens, t.outputTokens];
  return parts.every((v) => v !== null) ? parts.reduce<number>((a, v) => a + (v ?? 0), 0) : null;
};
const contextOf = (r: LiveRecord) => {
  const t = r.totals;
  const parts = [t.inputTokens, t.cacheCreationTokens, t.cacheReadTokens];
  return parts.every((v) => v !== null) ? parts.reduce<number>((a, v) => a + (v ?? 0), 0) : null;
};
const peakOf = (r: LiveRecord) => {
  const peaks = r.sessions.map((s) => s.outcome.peakContextTokens).filter((v) => v !== null);
  return peaks.length ? Math.max(...(peaks as number[])) : null;
};
const wallOf = (r: LiveRecord) => r.sessions.reduce((a, s) => a + s.outcome.wallMs, 0);
const sumKnown = (vs: (number | null)[]) => {
  const known = vs.filter((v): v is number => v !== null);
  return { sum: known.reduce((a, v) => a + v, 0), missing: vs.length - known.length };
};

export type Metric = "tokens" | "contextCumulative" | "wallMs" | "apiEquivalentUsd";
const metricOf: Record<Metric, (r: LiveRecord) => number | null> = {
  tokens: tokensOf,
  contextCumulative: contextOf,
  wallMs: wallOf,
  apiEquivalentUsd: (r) => r.cost.apiEquivalentUsd,
};

/**
 * The stage's report: every planned run with its outcome (a run with no record is reported as
 * missing, with the ledger's last reason), per-cell headline metrics and, for the final stage,
 * the pre-registered paired contrasts. Descriptive only; labelled exploratory.
 */
export function compactReport(id: CompactStageId, records: LiveRecord[], events: LedgerEvent[]) {
  const { runs, digest } = compactSchedule(id);
  const byId = new Map(records.map((r) => [r.runId, r]));
  const attempts = (runId: string) =>
    events.filter((e) => e.runId === runId && e.event === "started").length;
  const lastReason = (runId: string) =>
    [...events].reverse().find((e) => e.runId === runId && e.event !== "started")?.reason ?? null;
  const planned = runs.map((r) => {
    const rec = byId.get(r.runId);
    return {
      runId: r.runId,
      arm: r.arm,
      repo: r.repo,
      task: r.task,
      repetition: r.repetition,
      attempts: attempts(r.runId),
      outcome: rec
        ? rec.quality.success
          ? "success"
          : "failure"
        : attempts(r.runId)
          ? "stopped"
          : "not-run",
      reason: rec ? null : lastReason(r.runId),
    };
  });
  const cells = new Map<string, LiveRecord[]>();
  for (const r of records) {
    const k = `${r.arm}|${r.repo}|${r.task}`;
    cells.set(k, [...(cells.get(k) ?? []), r]);
  }
  const cellRows = [...cells.entries()].sort().map(([k, rs]) => {
    const [arm, repo, task] = k.split("|");
    const successes = rs.filter((r) => r.quality.success).length;
    const perSuccess = (m: Metric) => {
      const s = sumKnown(rs.map(metricOf[m]));
      return { value: successes ? s.sum / successes : null, missing: s.missing };
    };
    return {
      arm,
      repo,
      task,
      plannedRuns: runs.filter((r) => `${r.arm}|${r.repo}|${r.task}` === k).length,
      recordedRuns: rs.length,
      successes,
      completionRate: rs.length ? successes / rs.length : null,
      tokensPerSuccess: perSuccess("tokens"),
      contextCumulativePerSuccess: perSuccess("contextCumulative"),
      apiEquivalentUsdPerSuccess: perSuccess("apiEquivalentUsd"),
      wallMsPerSuccess: perSuccess("wallMs"),
      perRun: {
        tokens: summarize(rs.map(tokensOf).filter((v): v is number => v !== null)),
        contextPeak: summarize(rs.map(peakOf).filter((v): v is number => v !== null)),
        cacheReadTokens: summarize(
          rs.map((r) => r.totals.cacheReadTokens).filter((v): v is number => v !== null),
        ),
        wallMs: summarize(rs.map(wallOf)),
      },
      policyViolations: rs.reduce((a, r) => a + r.policyViolations.length, 0),
      embeddingCalls: rs.reduce((a, r) => a + (r.embedding?.calls ?? 0), 0),
    };
  });
  const stage = compactStage(id);
  const campaign = campaignOf(id);
  const pairs: readonly (readonly [string, string])[] =
    stage.contrasts ??
    (id === "compact-final"
      ? [
          ["A-vanilla", "B-cli"],
          ["A-vanilla", "E-hybrid"],
          ["B-cli", "E-hybrid"],
        ]
      : []);
  const contrasts = pairs.map(([a, b]) => ({
    a,
    b,
    completion: {
      a: records.filter((r) => r.arm === a && r.quality.success).length,
      b: records.filter((r) => r.arm === b && r.quality.success).length,
    },
    metrics: Object.fromEntries(
      (Object.keys(metricOf) as Metric[]).map((m) => [m, pairedDifferences(records, a, b, m)]),
    ),
  }));
  return {
    schema: "comforge-benchmark-compact-report/v1",
    schedule: { id: campaign.data.id, version: campaign.data.version, digest: campaign.digest },
    stage: id,
    scheduleDigest: digest,
    label: campaign.data.label,
    synthetic: records.some((r) => r.synthetic),
    planned: planned.length,
    outcomes: Object.fromEntries(
      ["success", "failure", "stopped", "not-run"].map((o) => [
        o,
        planned.filter((p) => p.outcome === o).length,
      ]),
    ),
    runs: planned,
    cells: cellRows,
    contrasts,
    labels: {
      tokens: "provider-reported",
      apiEquivalentUsd: "estimate from stated list prices; not a subscription charge",
      wallMs: "measured",
      scope:
        "exploratory engineering benchmark on synthetic fixtures; not statistically conclusive",
    },
  };
}

/** Paired differences (b − a) over the units both arms recorded; median and range, no test. */
export function pairedDifferences(records: LiveRecord[], a: string, b: string, m: Metric) {
  const unit = (r: LiveRecord) => `${r.repo}|${r.task}|${r.repetition}`;
  const rb = new Map(records.filter((r) => r.arm === b).map((r) => [unit(r), r]));
  const diffs: number[] = [];
  let unpaired = 0;
  for (const x of records.filter((r) => r.arm === a)) {
    const y = rb.get(unit(x));
    const vx = metricOf[m](x);
    const vy = y ? metricOf[m](y) : null;
    if (vx === null || vy === null) unpaired++;
    else diffs.push(vy - vx);
  }
  return {
    pairs: diffs.length,
    unpaired,
    difference: diffs.length ? summarize(diffs) : null,
    bLower: diffs.filter((d) => d < 0).length,
  };
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (arg === "--pin") {
    for (const c of CAMPAIGNS) {
      const pins = currentPins(c.data);
      const text = readFileSync(c.file, "utf8")
        .replace(/("file": "protocol\.json",\n\s*"sha256": )"[^"]*"/, `$1"${pins.baseProtocol}"`)
        .replace(/("(benchmarks\/[^"]+)": )"[^"]*"/g, (all, head, f) =>
          f in pins.evaluator ? `${head}"${pins.evaluator[f]}"` : all,
        );
      writeFileSync(c.file, text);
      process.stdout.write(`${path.basename(c.file)} digests pinned\n`);
    }
  } else if (arg === "--check") {
    let failed = false;
    for (const c of CAMPAIGNS) {
      const bad = pinMismatches(c.data);
      if (bad.length) {
        failed = true;
        process.stderr.write(`${path.basename(c.file)} pins differ for: ${bad.join(", ")}\n`);
      } else process.stdout.write(`${path.basename(c.file)} pins match\n`);
    }
    if (failed) process.exit(1);
  } else {
    process.stdout.write("usage: compact.ts --pin | --check\n");
    process.exit(2);
  }
}
