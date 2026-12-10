/**
 * `bun tooling/benchmarks/guided.ts [--check]` — the guided-integration-001 tables.
 *
 * Every aggregate on docs/benchmarks/guided-integration-001.md (and the headline the README
 * repeats) is computed here from the per-run evidence, never typed by hand: per-arm sums, means
 * and percentage changes come from unrounded values and are rounded only for display. Between
 * the page's `<!-- guided:begin -->` and `<!-- guided:end -->` markers the text is generated;
 * `--check` (and `bun run validate benchmarks`) fails when it differs, when the evidence is
 * internally inconsistent, or when the README's headline numbers differ from the computed ones.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// import.meta.url rather than Bun's import.meta.dir: the website's Vitest suite also imports this.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const GUIDED_EVIDENCE = "evidence/benchmarks/guided-integration-001/results.json";
export const GUIDED_PAGE = "docs/benchmarks/guided-integration-001.md";
const BEGIN = "<!-- guided:begin -->";
const END = "<!-- guided:end -->";

type Arm = "A" | "B" | "C";
type Run = {
  task: string;
  arm: Arm;
  completed: boolean;
  quality: { assessor1: number; assessor2: number };
  citations: { correct: number; checked: number };
  trapsRecorded: number;
  tokens: {
    input: number;
    cacheCreation: number;
    cacheRead: number;
    output: number;
    peakContext: number;
  };
  wallMs: number;
  clientDurationMs: number;
  clientCostEstimateUsd: number;
  calls: { comforge: number; skills: number };
};
type Evidence = {
  schema: string;
  setup: { cost: { inputEquivalentUsdPerMTok: number; outputUsdPerMTok: number } };
  tasks: Record<string, { category: string; question: string }>;
  execution: {
    starts: number;
    completed: number;
    invalid: number;
    retries: number;
    embeddingCalls: number;
  };
  runs: Run[];
};

const ARMS: Arm[] = ["A", "B", "C"];
const NAMES: Record<Arm, string> = { A: "A vanilla", B: "B passive", C: "C guided" };

export function loadGuided(): Evidence {
  return JSON.parse(readFileSync(path.join(REPO, GUIDED_EVIDENCE), "utf8")) as Evidence;
}

const inputEquivalent = (r: Run) => r.tokens.input + r.tokens.cacheCreation + r.tokens.cacheRead;
const quality = (r: Run) => (r.quality.assessor1 + r.quality.assessor2) / 2;

export function aggregate(e: Evidence) {
  const usd = (ie: number, out: number) =>
    (ie * e.setup.cost.inputEquivalentUsdPerMTok + out * e.setup.cost.outputUsdPerMTok) / 1e6;
  const arm = (a: Arm) => {
    const rs = e.runs.filter((r) => r.arm === a);
    const sum = (f: (r: Run) => number) => rs.reduce((s, r) => s + f(r), 0);
    const ie = sum(inputEquivalent);
    const out = sum((r) => r.tokens.output);
    return {
      runs: rs.length,
      completed: rs.filter((r) => r.completed).length,
      quality: sum(quality) / rs.length,
      inputEquivalent: ie,
      output: out,
      cacheNeutralUsd: usd(ie, out),
      wallMs: sum((r) => r.wallMs),
      clientDurationMs: sum((r) => r.clientDurationMs),
      clientCostEstimateUsd: sum((r) => r.clientCostEstimateUsd),
      citationsCorrect: sum((r) => r.citations.correct),
      citationsChecked: sum((r) => r.citations.checked),
      traps: sum((r) => r.trapsRecorded),
      comforgeCalls: sum((r) => r.calls.comforge),
      skills: sum((r) => r.calls.skills),
    };
  };
  const arms = { A: arm("A"), B: arm("B"), C: arm("C") };
  const change = (from: number, to: number) => (100 * (to - from)) / from;
  const vs = (a: Arm) => ({
    inputEquivalent: change(arms.A.inputEquivalent, arms[a].inputEquivalent),
    cacheNeutralUsd: change(arms.A.cacheNeutralUsd, arms[a].cacheNeutralUsd),
    wallMs: change(arms.A.wallMs, arms[a].wallMs),
    clientDurationMs: change(arms.A.clientDurationMs, arms[a].clientDurationMs),
    output: change(arms.A.output, arms[a].output),
  });
  return { arms, guidedVsVanilla: vs("C"), passiveVsVanilla: vs("B"), usd };
}

/** The README's headline, generated from the same numbers so the two cannot disagree. */
export function headline(e: Evidence = loadGuided()): string[] {
  const { arms, guidedVsVanilla: g } = aggregate(e);
  const p = (x: number) => `${Math.abs(x).toFixed(1)}%`;
  return [
    `${p(g.inputEquivalent)} fewer input-equivalent tokens`,
    `${p(g.cacheNeutralUsd)} lower hypothetical cache-neutral cost`,
    `${p(g.wallMs)} less elapsed time`,
    `blind quality ${arms.C.quality.toFixed(2)} vs ${arms.A.quality.toFixed(2)} / 5`,
  ];
}

export function guidedInconsistencies(e: Evidence = loadGuided()): string[] {
  const problems: string[] = [];
  if (e.schema !== "comforge-guided-integration-results/v1")
    problems.push(`${GUIDED_EVIDENCE}: unknown schema ${e.schema}`);
  const tasks = Object.keys(e.tasks);
  for (const t of tasks)
    for (const a of ARMS)
      if (e.runs.filter((r) => r.task === t && r.arm === a).length !== 1)
        problems.push(`${GUIDED_EVIDENCE}: ${t} ${a} must have exactly one run`);
  if (
    e.runs.length !== e.execution.starts ||
    e.runs.filter((r) => r.completed).length !== e.execution.completed
  )
    problems.push(`${GUIDED_EVIDENCE}: execution counts disagree with the runs`);
  for (const r of e.runs) {
    for (const s of [r.quality.assessor1, r.quality.assessor2])
      if (!Number.isInteger(s) || s < 1 || s > 5)
        problems.push(`${GUIDED_EVIDENCE}: ${r.task} ${r.arm} score ${s} outside 1-5`);
    if (Math.abs(r.quality.assessor1 - r.quality.assessor2) > 2)
      problems.push(`${GUIDED_EVIDENCE}: ${r.task} ${r.arm} needs a third assessor`);
    if (r.citations.correct > r.citations.checked || r.citations.checked > 16)
      problems.push(`${GUIDED_EVIDENCE}: ${r.task} ${r.arm} citation counts are impossible`);
  }
  return problems;
}

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const k = (x: number) => `${(x / 1000).toLocaleString("en-US", { maximumFractionDigits: 0 })}k`;
const min = (ms: number) => (ms / 60000).toFixed(1);
const pct = (x: number) => `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;

export function renderGuided(e: Evidence = loadGuided()): string {
  const { arms, guidedVsVanilla: g, passiveVsVanilla: b, usd } = aggregate(e);
  const lines: string[] = [];
  const row = (cells: (string | number)[]) => lines.push(`| ${cells.join(" | ")} |`);
  lines.push("### Per configuration (sums over the six tasks)", "");
  row(["", NAMES.A, NAMES.B, NAMES.C]);
  row(["---", "---", "---", "---"]);
  row(["Completed", ...ARMS.map((a) => `${arms[a].completed} / ${arms[a].runs}`)]);
  row([
    "Mean blind quality (1–5)",
    ...ARMS.map((a) =>
      a === "C" ? `**${arms[a].quality.toFixed(2)}**` : arms[a].quality.toFixed(2),
    ),
  ]);
  row(["Input-equivalent tokens", ...ARMS.map((a) => n(arms[a].inputEquivalent))]);
  row(["Output tokens", ...ARMS.map((a) => n(arms[a].output))]);
  row([
    "Cache-neutral cost (hypothetical)",
    ...ARMS.map((a) => `$${arms[a].cacheNeutralUsd.toFixed(2)}`),
  ]);
  row(["Elapsed, harness wall clock (min)", ...ARMS.map((a) => min(arms[a].wallMs))]);
  row([
    "Client's cache-adjusted estimate (order-confounded)",
    ...ARMS.map((a) => `$${arms[a].clientCostEstimateUsd.toFixed(2)}`),
  ]);
  row([
    "Citations correct / checked",
    ...ARMS.map((a) => `${arms[a].citationsCorrect} / ${arms[a].citationsChecked}`),
  ]);
  row([
    "Superseded claims repeated as current (assessor notes)",
    ...ARMS.map((a) => arms[a].traps),
  ]);
  row([
    "Comforge tool calls / skill invocations",
    ...ARMS.map((a) => `${arms[a].comforgeCalls} / ${arms[a].skills}`),
  ]);
  lines.push("");
  lines.push("### Change against vanilla (computed from unrounded totals)", "");
  row(["Measure", "B passive", "C guided"]);
  row(["---", "---", "---"]);
  row(["Input-equivalent tokens", pct(b.inputEquivalent), `**${pct(g.inputEquivalent)}**`]);
  row(["Cache-neutral cost", pct(b.cacheNeutralUsd), `**${pct(g.cacheNeutralUsd)}**`]);
  row(["Elapsed, harness wall clock", pct(b.wallMs), `**${pct(g.wallMs)}**`]);
  row(["Elapsed, client-reported duration", pct(b.clientDurationMs), pct(g.clientDurationMs)]);
  row(["Output tokens", pct(b.output), pct(g.output)]);
  lines.push("");
  lines.push("### Per task", "");
  row([
    "Task",
    "Category",
    "Quality A / B / C",
    "Input-equivalent A / B / C",
    "Cost A / B / C",
    "Comforge calls A / B / C",
  ]);
  row(["---", "---", "---", "---", "---", "---"]);
  for (const [t, meta] of Object.entries(e.tasks)) {
    const rs = ARMS.map((a) => e.runs.find((r) => r.task === t && r.arm === a) as Run);
    const q = rs.map(quality);
    const best = Math.max(...q);
    row([
      t,
      meta.category,
      q.map((x) => (x === best ? `**${x.toFixed(1)}**` : x.toFixed(1))).join(" / "),
      rs.map((r) => k(inputEquivalent(r))).join(" / "),
      rs.map((r) => `$${usd(inputEquivalent(r), r.tokens.output).toFixed(2)}`).join(" / "),
      rs.map((r) => r.calls.comforge).join(" / "),
    ]);
  }
  lines.push("");
  // Thousands of input-equivalent tokens per task and arm: the bars, and the same values in words
  // for the chart's accessible description.
  const bars = Object.keys(e.tasks).map((t) => ({
    task: t,
    values: ARMS.map((a) =>
      Math.round(inputEquivalent(e.runs.find((r) => r.task === t && r.arm === a) as Run) / 1000),
    ),
  }));
  lines.push(
    "```mermaid",
    "xychart-beta",
    "  accTitle: Input-equivalent tokens per task, by configuration",
    `  accDescr: Thousands of input-equivalent tokens for vanilla (A), passive (B) and guided (C). ${bars
      .map((b) => `${b.task}: ${ARMS.map((a, i) => `${a} ${b.values[i]}`).join(", ")}.`)
      .join(" ")}`,
    '  title "Input-equivalent tokens per task (thousands): A vanilla, B passive, C guided"',
    `  x-axis [${bars.flatMap((b) => ARMS.map((a) => `"${b.task} ${a}"`)).join(", ")}]`,
    // Bars start at zero, or their heights overstate the differences (Mermaid auto-ranges).
    `  y-axis "thousand tokens" 0 --> ${Math.ceil(Math.max(...bars.flatMap((b) => b.values)) / 500) * 500}`,
    `  bar [${bars.flatMap((b) => b.values).join(", ")}]`,
    "```",
  );
  return lines.join("\n");
}

function splice(page: string, body: string): string | null {
  const i = page.indexOf(BEGIN);
  const j = page.indexOf(END);
  if (i < 0 || j < i) return null;
  return `${page.slice(0, i + BEGIN.length)}\n${body}\n${page.slice(j)}`;
}

export function guidedProblems(): string[] {
  const e = loadGuided();
  const problems = guidedInconsistencies(e);
  const page = readFileSync(path.join(REPO, GUIDED_PAGE), "utf8");
  const expected = splice(page, renderGuided(e));
  if (expected === null) problems.push(`${GUIDED_PAGE} has no ${BEGIN} … ${END} block`);
  else if (expected !== page)
    problems.push(
      `${GUIDED_PAGE} does not match the evidence: run bun tooling/benchmarks/guided.ts`,
    );
  const readme = readFileSync(path.join(REPO, "README.md"), "utf8");
  for (const h of headline(e))
    if (!readme.includes(h)) problems.push(`README.md does not state "${h}"`);
  return problems;
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const problems = guidedProblems();
    for (const p of problems) console.error(p);
    process.exit(problems.length ? 1 : 0);
  }
  const file = path.join(REPO, GUIDED_PAGE);
  const next = splice(readFileSync(file, "utf8"), renderGuided());
  if (next === null) throw new Error(`${GUIDED_PAGE} has no ${BEGIN} … ${END} block`);
  writeFileSync(file, next);
  console.log(headline().join("; "));
}
