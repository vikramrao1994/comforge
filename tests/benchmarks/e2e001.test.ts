import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseClaudeStream } from "../../benchmarks/collectors";
import { pairedContrast, type ResultRecord } from "../../benchmarks/experiments/e2e-001/analysis";
import { ARM_IDS, ARMS, configureHost, installProblems, KNOWLEDGE_MODE } from "../../benchmarks/experiments/e2e-001/arms";
import { costPlan, PRICES, perRunCeilingUsd } from "../../benchmarks/experiments/e2e-001/cost";
import { probeHost, schedule, syntheticTranscript } from "../../benchmarks/experiments/e2e-001/runner";
import { TASK_IDS } from "../../benchmarks/types";
import { createRunWorld } from "../../benchmarks/world";

// e2e-001 without a model: the protocol, schedule, cost plan, analysis and collectors, and (when
// the experiment's pinned packages are installed) each arm's preparation and MCP host.
const protocol = JSON.parse(readFileSync(path.join(import.meta.dir, "../../benchmarks/experiments/e2e-001/protocol.json"), "utf8")) as {
  arms: { id: string }[];
  packages: Record<string, string>;
  tasks: { map: { tasks: string[] }[] };
};

describe("the pre-registered protocol", () => {
  test("names exactly the implemented arms, and maps every task to a scenario", () => {
    expect(protocol.arms.map((a) => a.id)).toEqual([...ARM_IDS]);
    const mapped = new Set(protocol.tasks.map.flatMap((m) => m.tasks));
    expect(TASK_IDS.filter((t) => !mapped.has(t))).toEqual([]);
  });

  test("C, D and E differ only in the knowledge mode", () => {
    expect([KNOWLEDGE_MODE["C-mcp"], KNOWLEDGE_MODE["D-lexical"], KNOWLEDGE_MODE["E-hybrid"]]).toEqual(["off", "lexical", "hybrid"]);
  });

  test("schedules are seeded and pilot and confirmatory seeds never coincide", () => {
    expect(schedule("pilot").digest).toBe(schedule("pilot").digest);
    expect(schedule("confirmatory").runs).toHaveLength(ARM_IDS.length * TASK_IDS.length * 2 * 5);
    const pilotSeeds = new Set(schedule("pilot").runs.map((r) => r.fixtureSeed));
    expect(schedule("confirmatory").runs.filter((r) => pilotSeeds.has(r.fixtureSeed))).toEqual([]);
  });
});

test("the cost cap covers every run at its ceilings and books hybrid embeddings separately", () => {
  const p = PRICES["claude-sonnet-5-5"];
  if (!p) throw new Error("no stated price");
  const plan = costPlan({
    model: "claude-sonnet-5-5",
    label: "t",
    corpusChars: 4000,
    items: [
      { arm: "A-vanilla", task: "T1", repos: 1, repetitions: 1, runs: 2 },
      { arm: "E-hybrid", task: "T1", repos: 1, repetitions: 1, runs: 2 },
    ],
  });
  expect(plan.perRunCeilingUsd).toBe(perRunCeilingUsd(p));
  expect(plan.totals.capUsd).toBeCloseTo(4 * plan.perRunCeilingUsd + plan.totals.embeddingUsd, 4);
  expect(plan.rows[0]?.embeddingUsd).toBe(0);
  expect(plan.totals.planningUsd).toBeLessThan(plan.totals.capUsd);
});

test("paired contrasts are deterministic, pair only shared units, and flag small samples", () => {
  const rec = (arm: string, rep: number, cost: number): ResultRecord => ({
    synthetic: true,
    runId: `${arm}-${rep}`,
    repo: "ts-service",
    task: "T1",
    arm,
    repetition: rep,
    firstOfCell: rep === 1,
    success: true,
    violations: 0,
    costUsd: cost,
    tokens: { input: 1, cacheWrite: 1, cacheRead: 1, output: 1 },
    wallMs: 1,
  });
  const records = [rec("a", 1, 1), rec("a", 2, 2), rec("a", 3, 3), rec("b", 1, 2), rec("b", 2, 3)];
  const c = pairedContrast(records, "a", "b", "costUsd", { resamples: 500 });
  expect(c.pairs).toBe(2);
  expect(c.meanDifference).toBe(1);
  expect(c.interval95).toEqual([1, 1]);
  expect(c.exploratory).toBe(true);
  expect(pairedContrast(records, "a", "b", "costUsd", { resamples: 500 })).toEqual(c);
});

test("the stream collector counts usage once per message, repeated reads and compactions", () => {
  const { stream, result } = parseClaudeStream(syntheticTranscript());
  expect(stream.modelTurns).toBe(2);
  expect(stream.repeatedReads).toBe(1);
  expect(stream.compactions).toBe(1);
  expect(stream.toolsAdvertised).toBe(3);
  expect(stream.peakContextTokens).toBe(12 + 1000 + 10_000);
  expect(result.measures.cacheReadTokens).toBe(15_000);
  expect(parseClaudeStream("not json\n").result.ok).toBe(false);
});

const installed = installProblems().length === 0;
describe.skipIf(!installed)("arms over the pinned install (bun run benchmarks:e2e:install)", () => {
  test("every arm prepares, and C/D/E's host serves knowledge tools only with knowledge", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "e2e001-test-"));
    configureHost((ctx) => ({ usageLog: path.join(ctx.runDir, "host-usage.jsonl"), hostEnv: { BENCH_EMBED_SYNTHETIC: "1" } }));
    try {
      const knowledgeTools: Record<string, boolean> = {};
      for (const arm of ARM_IDS) {
        const world = await createRunWorld({ repo: "ts-service", task: "T7", arm: ARMS[arm], seed: "t:ts-service", parentRoot: scratch });
        try {
          expect(world.prepared.status).toBe("ready");
          const server = (world.prepared.mcpConfig?.mcpServers as Record<string, { command: string; args: string[]; env: Record<string, string> }> | undefined)
            ?.comforge;
          if (server) knowledgeTools[arm] = (await probeHost(server, null)).tools.includes("comforge_knowledge_search");
        } finally {
          world.stop();
        }
      }
      expect(knowledgeTools).toEqual({ "C-mcp": false, "D-lexical": true, "E-hybrid": true });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 180_000);
});
