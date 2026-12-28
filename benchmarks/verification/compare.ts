/**
 * Both engines on many random graphs, without a repository or a configuration:
 *
 *   bun benchmarks/verification/compare.ts --engine /absolute/path --seed 232 --cases 1000
 *
 * Ends with 1 at a disagreement or a case that one of them did not judge.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { ArchitecturePolicySchema } from "../../packages/validation/src/policy.ts";
import {
  type Case,
  type Comparison,
  compareReports,
  createEngine,
  generateCase,
  INPUT_SCHEMA,
  LimitsSchema,
  projectGraph,
  QUESTIONS,
  type VerificationEngine,
  type VerificationReport,
} from "../../packages/verification/src/index.ts";
import type { GraphCase } from "./graphs.ts";
import { runTypeScript } from "./tsEngine.ts";

const [QUESTION] = QUESTIONS.graph;
const LIMITS = LimitsSchema.parse({ maxInputBytes: 64 * 1024 * 1024, timeoutMs: 60_000 });

/** An engine for a program that the caller names, with settings of its own for this run. */
export function engineAt(file: string): { engine: VerificationEngine; close: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-verification-settings-"));
  const settingsFile = path.join(dir, "verification.json");
  const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  writeFileSync(
    settingsFile,
    JSON.stringify({ schema: "comforge-verification-engine/v1", path: file, sha256 }),
    { mode: 0o600 },
  );
  return {
    engine: createEngine({ settingsFile, checkout: null }),
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export async function askOracle(
  engine: VerificationEngine,
  c: Case,
): Promise<VerificationReport | { unsupported: readonly string[] }> {
  const p = projectGraph(c.graph, c.policy);
  if (!p.ok || !QUESTION) return { unsupported: p.ok ? [] : p.unsupported };
  return engine.verify(
    {
      schema: INPUT_SCHEMA,
      repository: "comforge/benchmark",
      head: "0".repeat(40),
      model: QUESTION.model,
      bounds: QUESTION.bounds,
      weaken: 0,
      graph: p.input,
    },
    LIMITS,
  );
}

/** What the oracle says of a real graph, beside what the existing engine said of it. */
export async function compareGraph(
  engine: VerificationEngine,
  graph: Case["graph"],
  policy: Case["policy"],
  theirs: Parameters<typeof compareReports>[0],
) {
  const ours = await askOracle(engine, { graph, policy });
  if ("unsupported" in ours) throw new Error(ours.unsupported.join("; "));
  return { ours, comparison: compareReports(theirs, ours).result };
}

export async function compareCase(engine: VerificationEngine, c: Case): Promise<Comparison> {
  const policy = ArchitecturePolicySchema.parse(c.policy);
  const theirs = await runTypeScript({
    graph: c.graph,
    policy: { policy, identity: { path: "generated", digest: "0".repeat(64) } },
  } as Pick<GraphCase, "graph" | "policy">);
  const ours = await askOracle(engine, c);
  return "unsupported" in ours
    ? { result: "not-comparable", why: ours.unsupported.join("; ") }
    : compareReports(theirs, ours);
}

async function main() {
  const { values } = parseArgs({
    options: { engine: { type: "string" }, seed: { type: "string" }, cases: { type: "string" } },
  });
  if (!values.engine) throw new Error("--engine is required");
  const { engine, close } = engineAt(path.resolve(values.engine));
  const tally = { agree: 0, disagree: 0, "not-comparable": 0 };
  try {
    for (let i = 0; i < Number(values.cases ?? 1000); i++) {
      const c = generateCase(Number(values.seed ?? 232), i);
      const r = await compareCase(engine, c);
      tally[r.result]++;
      if (r.result !== "agree") console.log(c.id, JSON.stringify(r).slice(0, 500));
    }
  } finally {
    close();
  }
  console.log(JSON.stringify(tally));
  process.exitCode = tally.disagree + tally["not-comparable"] > 0 ? 1 : 0;
}
if (import.meta.main) await main();
