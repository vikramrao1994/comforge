/**
 * Builds the engine of examples/verification-consumer, for the tests that ask it:
 *
 *   bun benchmarks/verification/buildExample.ts <blood-0.0.25 archive> <output file>
 *   COMFORGE_VERIFICATION_TEST_MODELS=<output file> bun test --isolate packages/verification/test
 *
 * What `comforge verification build` does in a repository of its own. Nothing is registered.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildModelEngine,
  MODELS_FILE,
  parseModels,
} from "../../packages/verification/src/index.ts";

const [archive, out] = process.argv.slice(2);
if (!archive || !out) throw new Error("an archive and an output file are required");
const checkout = path.join(import.meta.dir, "../../examples/verification-consumer");
const read = parseModels(readFileSync(path.join(checkout, MODELS_FILE), "utf8"));
if (!read.ok) throw new Error(read.problem);
const [pack] = read.packs;
if (!pack) throw new Error("the example has no models");
const built = buildModelEngine({ checkout, pack, archive, out: path.resolve(out) });
if (!built.ok) throw new Error(built.problem);
console.log(JSON.stringify(built.registration, null, 2));
