/**
 * Times every question of the bounded models, and each mutation once:
 *
 *   bun benchmarks/verification/models.ts --engine /absolute/path --out models.csv
 *
 * The first run of a new engine file is left out: a system may inspect a new program before it starts.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  type Bounds,
  INPUT_SCHEMA,
  LimitsSchema,
  type ModelId,
  QUESTIONS,
} from "../../packages/verification/src/index.ts";
import { engineAt } from "./compare.ts";

const GUARDS: Partial<Record<ModelId, number>> = {
  "policy-relaxation/v1": 9,
  "dispatcher-lifecycle/v1": 8,
  "dispatcher-launch/v1": 1,
  "dispatcher-completion/v1": 1,
};

const { values } = parseArgs({ options: { engine: { type: "string" }, out: { type: "string" } } });
if (!values.engine || !values.out) throw new Error("--engine and --out are required");
const { engine, close } = engineAt(path.resolve(values.engine));
const limits = LimitsSchema.parse({});
const ask = (model: ModelId, bounds: Bounds, weaken: number) =>
  engine.verify(
    {
      schema: INPUT_SCHEMA,
      repository: "comforge/benchmark",
      head: "0".repeat(40),
      model,
      bounds,
      weaken,
    },
    limits,
  );
writeFileSync(
  values.out,
  "model,jobs,attempts,guard,sample,elapsedMs,outcome,complete,states,transitions,depth,relevant,property\n",
);
try {
  await engine.inspect();
  for (const q of [...QUESTIONS.policy, ...QUESTIONS.dispatcher]) {
    const run = async (weaken: number, sample: number) => {
      // Two jobs at one time is the only place where the limit on concurrent jobs is met.
      const at = performance.now();
      const r = await ask(q.model, q.bounds, weaken);
      const ms = (performance.now() - at).toFixed(2);
      const about = [q.model, q.bounds.jobs, q.bounds.attempts, r.weakened ?? "", sample, ms];
      const what = [r.outcome, r.complete, r.states, r.transitions, r.depth, r.relevant];
      appendFileSync(values.out as string, `${[...about, ...what, r.property ?? ""].join(",")}\n`);
    };
    for (let i = -3; i < 20; i++)
      if (i < 0) await ask(q.model, q.bounds, 0);
      else await run(0, i);
    for (let g = 1; g <= (GUARDS[q.model] ?? 0); g++) await run(g, 0);
  }
} finally {
  close();
}
