/**
 * `bun evaluation/report.ts [--check] [--verify-inputs <commit>]` — evaluation/REPORT.md, generated
 * only from the raw results in evaluation/results/ and the frozen queries. Nothing in the report is
 * typed by hand, so its numbers cannot drift from the measurements.
 *
 *   (no flag)               write REPORT.md
 *   --check                 exit 1 if REPORT.md differs from what the results generate
 *   --verify-inputs <rev>   exit 1 unless the canonical result's input digests equal those of <rev>
 *                           (evaluation/inputs.ts): the evidence is about exactly that revision's
 *                           host code and corpus
 *
 * The canonical result is the newest by `measuredAt` with the current schema; every other result
 * is listed as historical, with its own revision and label, and is never merged into the
 * canonical numbers.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inputDigests } from "./inputs.ts";

const HERE = import.meta.dirname;
export const RESULTS = path.join(HERE, "results");
export const REPORT = path.join(HERE, "REPORT.md");
export const CURRENT_SCHEMA = "comforge-knowledge-mcp-eval-result/v2";

type Summary = { n: number; p50: number; p95: number; p99: number; max: number };
type Ranked = { rank: number; path: string }[] | null;
export interface EvalResult {
  schema: string;
  measuredAt: string;
  environment: { workerRuntime: string; platform: string; bun: string; compatibilityDate: string };
  packages?: Record<string, string>;
  inputs?: { hostInputs: string; hostFiles: number; corpusInputs: string };
  source: {
    repository: string;
    revision: string;
    policyDigest: string;
    logicalDigest: string;
    snapshotSha256: string;
  };
  corpus: { documents: number; sections: number };
  parity: {
    cases: number;
    transportRegressions: string[];
    localContentPasses: number;
    workerContentPasses: number;
    contentFailures: { id: string; observed: string }[];
    rows: {
      id: string;
      transportEqual: boolean;
      localContent: { pass: boolean; observed: string };
      workerContent: { pass: boolean; observed: string };
      localRanked: Ranked;
      workerRanked: Ranked;
    }[];
  };
  sizes: {
    snapshotBytes: number;
    sqliteBundleBytes: number;
    workerScriptBytes: number;
    workerScriptGzipBytes: number;
    snapshotBuildMs: number;
  };
  latencyMs: {
    localSdkFirstPass?: Summary;
    localSdk: Summary;
    workerColdFirstReadWithImport: number;
    workerColdIsolateImportedObject: number;
    workerWarmSearch: Summary;
    workerBurst16: { wallMs: number; statuses: number[] };
    runtimeStartupMs: number;
  };
  notMeasured: string[];
  failures: string[];
}
interface Query {
  id: string;
  kind: string;
  input: Record<string, unknown>;
  expect: { rank?: number; topK?: number; path?: string };
}

export function loadResults(dir = RESULTS): { file: string; result: EvalResult }[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      result: JSON.parse(readFileSync(path.join(dir, file), "utf8")) as EvalResult,
    }));
}

/** Facts a result must agree with itself on; a report is never generated from one that does not. */
export function consistencyProblems(r: EvalResult): string[] {
  const p = r.parity;
  const problems: string[] = [];
  const regressions = p.rows.filter((x) => !x.transportEqual).map((x) => x.id);
  if (p.rows.length !== p.cases) problems.push("cases differs from rows");
  if (JSON.stringify(regressions) !== JSON.stringify(p.transportRegressions))
    problems.push("transportRegressions differs from rows");
  if (p.rows.filter((x) => x.localContent.pass).length !== p.localContentPasses)
    problems.push("localContentPasses differs from rows");
  if (p.rows.filter((x) => x.workerContent.pass).length !== p.workerContentPasses)
    problems.push("workerContentPasses differs from rows");
  const failed = p.rows.filter((x) => !x.localContent.pass).map((x) => x.id);
  if (JSON.stringify(failed) !== JSON.stringify(p.contentFailures.map((f) => f.id)))
    problems.push("contentFailures differs from rows");
  for (const [name, s] of Object.entries(r.latencyMs))
    if (
      s &&
      typeof s === "object" &&
      "p50" in s &&
      !(s.p50 <= s.p95 && s.p95 <= s.p99 && s.p99 <= s.max)
    )
      problems.push(`${name} percentiles are not ordered`);
  if (r.latencyMs.workerBurst16.statuses.length !== 16) problems.push("burst is not 16 requests");
  return problems;
}

const label = (file: string, r: EvalResult) => {
  const suffix = file.replace(/^eval-[0-9a-f]{12}/, "").replace(/\.json$/, "");
  if (suffix.includes("before-parameter-fix"))
    return "historical: before the parameter-limit fix (two transport regressions, kept as found)";
  if (r.schema !== CURRENT_SCHEMA) return "historical: earlier runner (no input digests)";
  return "historical";
};

const short = (s: string) => s.slice(0, 12);
const ms = (s: Summary | undefined) =>
  s ? `${s.n} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max}` : "not recorded | | | |";
const kb = (b: number) => `${(b / 1024).toFixed(0)} KiB`;

function rankOf(ranked: Ranked, wanted: string | undefined): string {
  const i = (ranked ?? []).findIndex((r) => r.path === wanted);
  return i < 0 ? "absent" : String(i + 1);
}

export function renderReport(
  results: { file: string; result: EvalResult }[],
  queries: { cases: Query[] },
): string {
  for (const { file, result } of results) {
    const problems = consistencyProblems(result);
    if (problems.length) throw new Error(`${file} is not self-consistent: ${problems.join("; ")}`);
  }
  const byTime = [...results].sort((a, b) =>
    a.result.measuredAt.localeCompare(b.result.measuredAt),
  );
  const canonical = [...byTime].reverse().find((x) => x.result.schema === CURRENT_SCHEMA);
  if (!canonical) throw new Error(`no result with schema ${CURRENT_SCHEMA}`);
  const r = canonical.result;
  const p = r.parity;
  const L = r.latencyMs;
  const q = new Map(queries.cases.map((c) => [c.id, c]));
  const lines: string[] = [];
  const out = (s = "") => lines.push(s);

  out("# Knowledge MCP host: evaluation report");
  out();
  out(
    "<!-- Generated by `bun evaluation/report.ts` from evaluation/results/*.json. Do not edit. -->",
  );
  out();
  out(`Canonical run: \`results/${canonical.file}\`, measured ${r.measuredAt}.`);
  out();
  out("## What was measured");
  out();
  out("| | |");
  out("|---|---|");
  out(`| Revision measured | \`${r.source.revision}\` |`);
  if (r.inputs) {
    out(`| Host inputs digest | \`${r.inputs.hostInputs}\` (${r.inputs.hostFiles} files) |`);
    out(`| Corpus inputs digest | \`${r.inputs.corpusInputs}\` |`);
  }
  out(`| Repository | \`${r.source.repository}\` |`);
  out(`| Corpus | ${r.corpus.documents} documents, ${r.corpus.sections} sections |`);
  out(`| Corpus policy digest | \`${r.source.policyDigest}\` |`);
  out(`| Logical digest | \`${r.source.logicalDigest}\` |`);
  out(`| Snapshot SHA-256 | \`${r.source.snapshotSha256}\` |`);
  for (const [name, version] of Object.entries(r.packages ?? {}))
    out(`| \`${name}\` | ${version} |`);
  out(`| Worker runtime | ${r.environment.workerRuntime} |`);
  out(
    `| Machine | ${r.environment.platform}, Bun ${r.environment.bun}, compatibility date ${r.environment.compatibilityDate} |`,
  );
  out();
  out(
    "The input digests (evaluation/inputs.ts) cover every committed file of the host except evaluation output, and every committed file the snapshot can read. A later revision with equal digests has exactly these inputs: `bun evaluation/report.ts --verify-inputs <revision>` checks it.",
  );
  out();
  out("## Parity: the published local path and the Worker");
  out();
  out(
    `- Frozen cases: ${p.cases} (evaluation/queries.json, frozen before any output was observed).`,
  );
  out(
    `- Transport regressions (Worker answer differs from the local answer): ${p.transportRegressions.length}${p.transportRegressions.length ? ` (${p.transportRegressions.join(", ")})` : ""}.`,
  );
  const failedBy = (side: "localContent" | "workerContent") =>
    p.rows.filter((x) => !x[side].pass).map((x) => x.id);
  const sameFailures =
    JSON.stringify(failedBy("localContent")) === JSON.stringify(failedBy("workerContent"));
  const allMet = p.localContentPasses === p.cases && p.workerContentPasses === p.cases;
  out(
    `- Content expectations met: local ${p.localContentPasses} of ${p.cases}, Worker ${p.workerContentPasses} of ${p.cases}.${
      allMet
        ? ""
        : sameFailures
          ? " Both paths fail the same cases, so these are retrieval findings shared by both, not host defects. Retrieval quality is not 100%."
          : " The paths fail different cases: a host difference to investigate."
    }`,
  );
  out();
  out("## Sizes");
  out();
  out("| Item | Value |");
  out("|---|---|");
  out(`| Snapshot | ${r.sizes.snapshotBytes} bytes (${kb(r.sizes.snapshotBytes)}) |`);
  out(`| SQLite bundle | ${r.sizes.sqliteBundleBytes} bytes (${kb(r.sizes.sqliteBundleBytes)}) |`);
  out(`| Worker script | ${r.sizes.workerScriptBytes} bytes (${kb(r.sizes.workerScriptBytes)}) |`);
  out(
    `| Worker script, gzip | ${r.sizes.workerScriptGzipBytes} bytes (${kb(r.sizes.workerScriptGzipBytes)}) |`,
  );
  out(`| Snapshot build time | ${r.sizes.snapshotBuildMs} ms |`);
  out();
  out("## Latency (wall time from a client on the same machine, milliseconds)");
  out();
  out("| Path | Samples | p50 | p95 | p99 | max |");
  out("|---|---|---|---|---|---|");
  out(`| Local SDK, first pass over the cases | ${ms(L.localSdkFirstPass)} |`);
  out(`| Local SDK, repeated passes | ${ms(L.localSdk)} |`);
  out(`| Worker, warm search (round-robin over 4 principals) | ${ms(L.workerWarmSearch)} |`);
  out();
  out("| Single measurement | ms |");
  out("|---|---|");
  out(
    `| Worker cold: first read, importing the snapshot into a new Durable Object | ${L.workerColdFirstReadWithImport} |`,
  );
  out(
    `| Worker cold: new isolate, Durable Object already imported | ${L.workerColdIsolateImportedObject} |`,
  );
  out(`| Runtime startup (\`wrangler dev\` until /health answers) | ${L.runtimeStartupMs} |`);
  out(
    `| Burst: 16 searches at once (4 principals × 4 in flight) | ${L.workerBurst16.wallMs} (statuses: ${[...new Set(L.workerBurst16.statuses)].join(", ")}) |`,
  );
  out();
  out("## Not measured");
  out();
  for (const n of r.notMeasured) out(`- ${n}`);
  out(
    "- Cost: not measured. It depends on the account's plan and on CPU time, which only a deployment reports; decision 0009 states why Workers Paid is likely required.",
  );
  out();
  out("## Follow-up: shared retrieval quality (non-blocking)");
  out();
  out(
    "These cases fail identically on both paths. They belong to the published `@comforge/knowledge` ranking, not to this host, and are recorded here unchanged: the frozen set, its thresholds and the host's ranking stay as they are. A retrieval change would audit corpus duplication and relevance, evaluate held-out cases, and keep local and Worker parity.",
  );
  out();
  out(
    "| Case | Query | Expected | Expected document's rank (local / Worker) | Observed first result |",
  );
  out("|---|---|---|---|---|");
  for (const row of p.rows.filter((x) => !x.localContent.pass || !x.workerContent.pass)) {
    const c = q.get(row.id);
    const expected = c?.expect.rank
      ? `\`${c.expect.path}\` at rank 1`
      : c?.expect.topK
        ? `\`${c.expect.path}\` in the top ${c.expect.topK}`
        : "see queries.json";
    out(
      `| \`${row.id}\` | ${JSON.stringify(c?.input.query ?? "")} | ${expected} | ${rankOf(row.localRanked, c?.expect.path)} / ${rankOf(row.workerRanked, c?.expect.path)} | \`${row.localRanked?.[0]?.path ?? "-"}\` |`,
    );
  }
  out();
  out("## All runs");
  out();
  out(
    "| File | Measured | Revision | Corpus | Transport regressions | Content (local / Worker) | Label |",
  );
  out("|---|---|---|---|---|---|---|");
  for (const { file, result: x } of byTime)
    out(
      `| \`${file}\` | ${x.measuredAt} | \`${short(x.source.revision)}\` | ${x.corpus.documents} / ${x.corpus.sections} | ${x.parity.transportRegressions.length} | ${x.parity.localContentPasses} / ${x.parity.workerContentPasses} | ${file === canonical.file ? "**canonical**" : label(file, x)} |`,
    );
  out();
  return `${lines.join("\n")}\n`;
}

export function generate(): string {
  const queries = JSON.parse(readFileSync(path.join(HERE, "queries.json"), "utf8"));
  return renderReport(loadResults(), queries);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const text = generate();
  if (args.includes("--check")) {
    const current = readFileSync(REPORT, "utf8");
    if (current !== text) {
      console.error("evaluation/REPORT.md is stale: run `bun evaluation/report.ts`");
      process.exit(1);
    }
  } else if (args.includes("--verify-inputs")) {
    const rev = args[args.indexOf("--verify-inputs") + 1] ?? "HEAD";
    const canonical = loadResults()
      .filter((x) => x.result.schema === CURRENT_SCHEMA)
      .sort((a, b) => b.result.measuredAt.localeCompare(a.result.measuredAt))[0];
    const now = inputDigests(path.join(HERE, "..", "..", ".."), rev);
    const then = canonical?.result.inputs;
    const same = then?.hostInputs === now.hostInputs && then?.corpusInputs === now.corpusInputs;
    console.log(
      JSON.stringify(
        { revision: rev, measured: canonical?.result.source.revision, then, now, same },
        null,
        2,
      ),
    );
    process.exit(same ? 0 : 1);
  } else writeFileSync(REPORT, text);
}
