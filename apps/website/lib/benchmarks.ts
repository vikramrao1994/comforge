/**
 * Per-run rows for the benchmark explorer, derived from the guided-integration-001 evidence.
 * Totals and changes come from the repository's own aggregation (tooling/benchmarks/guided.ts);
 * these rows only expose each run's values under the same metric definitions, and the unit
 * tests check that they sum to that aggregation.
 */
export type Arm = "A" | "B" | "C";

export interface GuidedRun {
  task: string;
  arm: Arm;
  completed: boolean;
  quality: { assessor1: number; assessor2: number };
  citations: { correct: number; checked: number };
  tokens: {
    input: number;
    cacheCreation: number;
    cacheRead: number;
    output: number;
    peakContext?: number;
  };
  wallMs: number;
  clientDurationMs: number;
  clientCostEstimateUsd: number;
  calls: { comforge: number; skills: number };
}

export interface GuidedEvidence {
  schema: string;
  id: string;
  date: string;
  status: string;
  setup: Record<string, unknown> & {
    cost: { inputEquivalentUsdPerMTok: number; outputUsdPerMTok: number };
  };
  provenance: Record<string, unknown>;
  tasks: Record<string, { category: string; question: string }>;
  execution: Record<string, number>;
  runs: GuidedRun[];
}

export interface GuidedRow {
  task: string;
  arm: Arm;
  category: string;
  /** input + cache creation + cache read: counts cached context on every call (not billed tokens). */
  inputEquivalent: number;
  output: number;
  /** Hypothetical cache-neutral cost at the evidence's stated per-MTok prices; not billed. */
  cacheNeutralUsd: number;
  /** Harness wall clock in minutes. */
  minutes: number;
  /** Mean of two blind assessors, 1–5. */
  quality: number;
  citationsCorrect: number;
  citationsChecked: number;
  comforgeCalls: number;
}

export const ARM_LABELS: Record<Arm, string> = { A: "Vanilla", B: "Passive", C: "Guided" };

export function guidedRows(
  e: GuidedEvidence,
  usd: (ie: number, out: number) => number,
): GuidedRow[] {
  return e.runs.map((r) => {
    const inputEquivalent = r.tokens.input + r.tokens.cacheCreation + r.tokens.cacheRead;
    return {
      task: r.task,
      arm: r.arm,
      category: e.tasks[r.task]?.category ?? "",
      inputEquivalent,
      output: r.tokens.output,
      cacheNeutralUsd: usd(inputEquivalent, r.tokens.output),
      minutes: r.wallMs / 60000,
      quality: (r.quality.assessor1 + r.quality.assessor2) / 2,
      citationsCorrect: r.citations.correct,
      citationsChecked: r.citations.checked,
      comforgeCalls: r.calls.comforge,
    };
  });
}

export const METRICS = {
  inputEquivalent: {
    label: "Input-equivalent tokens",
    unit: "tokens",
    lowerIsBetter: true,
    definition:
      "input + cache creation + cache read tokens, summed over the session; counts cached context on every call, so it is neither unique context nor billed tokens",
  },
  cacheNeutralUsd: {
    label: "Cache-neutral cost",
    unit: "USD (hypothetical)",
    lowerIsBetter: true,
    definition:
      "input-equivalent and output tokens at the per-MTok prices the evidence states; a hypothetical price that ignores cache discounts, not a bill",
  },
  minutes: {
    label: "Elapsed time",
    unit: "minutes",
    lowerIsBetter: true,
    definition: "harness wall clock from session start to the accepted answer",
  },
  quality: {
    label: "Blind quality",
    unit: "score 1–5",
    lowerIsBetter: false,
    definition:
      "mean of two blind assessors scoring against an independently written key, Comforge names masked",
  },
} as const;
export type MetricId = keyof typeof METRICS;
