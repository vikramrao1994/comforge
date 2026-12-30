/**
 * Times the models that a repository brings itself, each with all of its guards:
 *
 *   bun benchmarks/verification/own.ts --checkout <dir> --engines <owner's file> --out own.csv [--samples 20]
 *
 * Models are written by their number, so that the evidence names nothing of a private repository. Three runs
 * before the first sample are left out: a system may inspect a new program before it starts.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  createModelEngine,
  LimitsSchema,
  MODELS_FILE,
  parseModels,
} from "../../packages/verification/src/index.ts";

const { values } = parseArgs({
  options: {
    checkout: { type: "string" },
    engines: { type: "string" },
    out: { type: "string" },
    samples: { type: "string" },
  },
});
const { checkout, engines, out } = values;
if (!checkout || !engines || !out) throw new Error("--checkout, --engines and --out are required");
const read = parseModels(readFileSync(path.join(checkout, MODELS_FILE), "utf8"));
if (!read.ok) throw new Error(read.problem);
const engine = createModelEngine({ checkout, enginesFile: path.resolve(engines) });
const limits = LimitsSchema.parse({ maxStates: 2_000_000 });
writeFileSync(
  out,
  "model,sample,elapsedMs,totalMs,peakMiB,outcome,states,transitions,needed,redundant,open,reportBytes\n",
);
let n = 0;
for (const pack of read.packs)
  for (const model of pack.models) {
    n++;
    for (let i = -3; i < Number(values.samples ?? 20); i++) {
      const r = await engine.verify(
        { repository: "acme/widgets", head: "0".repeat(40), pack, model: model.id },
        limits,
      );
      if (i < 0) continue;
      const redundant = r.guards.filter((g) => g.ok && g.expected === "redundant").length;
      const held = r.guards.filter((g) => g.ok).length;
      const cells = [n, i, r.resources.elapsedMs, r.resources.totalMs, r.resources.peakMiB ?? ""]
        .concat([r.outcome, r.states, r.transitions, held - redundant, redundant])
        .concat([r.guards.length - held, JSON.stringify(r).length]);
      appendFileSync(out, `${cells.join(",")}\n`);
    }
  }
