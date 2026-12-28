/**
 * Measures the existing architecture engine and, later, the optional verification engine over the
 * same generated graphs (issue #232). Every sample is a line of the CSV; nothing is averaged here.
 *
 *   bun benchmarks/verification/measure.ts --phase baseline-ts-only --out samples.csv
 *   bun benchmarks/verification/measure.ts --phase candidate-enabled --engine /absolute/path --out samples.csv
 *
 * Cold: a new process for each sample, timed from its start to its end; its peak memory is what the
 * system reports for that process. With an engine, the sample is the whole way: reading the graph, the
 * projection, the engine's process and its answer; the engine's own peak is a column of its own. Warm: repeated in one process that has run three times before.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  type Case,
  type PolicyFacts,
  projectGraph,
  type VerificationEngine,
} from "../../packages/verification/src/index.ts";
import { askOracle, engineAt } from "./compare.ts";
import { type GraphCase, makeCase, PROFILES, SIZES } from "./graphs.ts";
import { runTypeScript } from "./tsEngine.ts";

const WARMUPS = 3;
const SAMPLES = 20;
export const COLUMNS =
  "phase,commit,fixture,fixtureSha256,cache,sample,elapsedMs,peakRssMiB,engineRssMiB,exitCode,outcome,findings,notes";

/** One evaluation in this process: what a cold sample's child does. */
async function one(
  c: GraphCase,
  engine: VerificationEngine | null,
): Promise<{ outcome: string; findings: number }> {
  if (engine) {
    const r = await askOracle(engine, { graph: c.graph, policy: c.policy.policy } as Case);
    if ("unsupported" in r) return { outcome: "unsupported", findings: -1 };
    return { outcome: r.outcome, findings: r.imports.length + r.circles.length };
  }
  const r = await runTypeScript(c);
  return { outcome: r.outcome, findings: r.summary.errors };
}

/** The engine's own peak for the same question, in a process of its own; empty without an engine. */
function engineRss(c: GraphCase, engine: string | undefined): string {
  if (!engine) return "";
  const p = projectGraph(c.graph, c.policy.policy as unknown as PolicyFacts);
  if (!p.ok) return "";
  const bounds = {
    max_states: 1000,
    candidates: 1,
    jobs: 1,
    workers: 1,
    attempts: 1,
    concurrent: 1,
  };
  const model = "graph-policy/v1";
  const request = JSON.stringify({
    protocol: 1,
    id: "rss",
    model,
    weaken: 0,
    bounds,
    graph: p.input,
  });
  const run = Bun.spawnSync([engine], { stdin: Buffer.from(request), env: {} });
  return ((run.resourceUsage?.maxRSS ?? 0) / 1048576).toFixed(1);
}

async function main() {
  const { values } = parseArgs({
    options: {
      phase: { type: "string" },
      out: { type: "string" },
      one: { type: "string" },
      engine: { type: "string" },
      nodes: { type: "string" },
    },
  });
  if (values.one) {
    const c = JSON.parse(readFileSync(values.one, "utf8")) as GraphCase;
    const at = values.engine ? engineAt(values.engine) : null;
    process.stdout.write(JSON.stringify(await one(c, at?.engine ?? null)));
    at?.close();
    return;
  }
  const { phase, out } = values;
  if (!phase || !out) throw new Error("--phase and --out are required");
  const commit = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  if (!existsSync(out)) writeFileSync(out, `${COLUMNS}\n`);
  const row = (...cells: (string | number)[]) => appendFileSync(out, `${cells.join(",")}\n`);
  const warm = values.engine ? engineAt(values.engine) : null;
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-verification-"));
  try {
    for (const { nodes, seed } of SIZES) {
      if (values.nodes && Number(values.nodes) !== nodes) continue;
      for (const profile of PROFILES) {
        const c = makeCase(nodes, seed, profile);
        const file = path.join(dir, `${c.id}.json`);
        const text = JSON.stringify(c);
        writeFileSync(file, text);
        const digest = createHash("sha256").update(text).digest("hex").slice(0, 16);
        for (let i = -WARMUPS; i < SAMPLES; i++) {
          const at = performance.now();
          const child = Bun.spawnSync([
            process.execPath,
            import.meta.path,
            "--one",
            file,
            ...(values.engine ? ["--engine", values.engine] : []),
          ]);
          const elapsed = performance.now() - at;
          if (i < 0) continue;
          const r = JSON.parse(child.stdout.toString() || '{"outcome":"none","findings":-1}');
          row(
            phase,
            commit,
            c.id,
            digest,
            "cold",
            i,
            elapsed.toFixed(2),
            ((child.resourceUsage?.maxRSS ?? 0) / 1048576).toFixed(1),
            engineRss(c, values.engine),
            child.exitCode,
            r.outcome,
            r.findings,
            "",
          );
        }
        for (let i = -WARMUPS; i < SAMPLES; i++) {
          const at = performance.now();
          const r = await one(c, warm?.engine ?? null);
          const elapsed = performance.now() - at;
          if (i >= 0)
            row(
              phase,
              commit,
              c.id,
              digest,
              "warm",
              i,
              elapsed.toFixed(2),
              "",
              "",
              0,
              r.outcome,
              r.findings,
              "",
            );
        }
      }
    }
  } finally {
    warm?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) await main();
