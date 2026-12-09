/**
 * `bun scripts/record-validation.ts [--check]` — records the homepage validation demo's graphs.
 *
 * For each case in data/validation/cases.json, the pinned published @comforge/validation exports
 * the fixture's dependency graph (`comforge architecture graph`) into
 * data/validation/<case>.graph.json. The site build then re-evaluates those graphs with the same
 * engine (lib/validationDemo.ts). Needs the analyzers' peers (devDependencies) and `cargo` for the
 * Rust cases. `--check` re-records in memory and fails when a committed graph differs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCases, recordGraph } from "../lib/validationDemo";

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "validation");
const check = process.argv.includes("--check");
let stale = 0;
for (const spec of loadCases(DATA)) {
  const graph = await recordGraph(path.join(DATA, spec.id));
  const text = `${JSON.stringify(graph, null, 2)}\n`;
  const file = path.join(DATA, `${spec.id}.graph.json`);
  if (check) {
    let current = "";
    try {
      current = readFileSync(file, "utf8");
    } catch {}
    if (current !== text) {
      stale++;
      console.error(
        `record-validation: ${spec.id}.graph.json differs from what the published engine records`,
      );
    }
  } else {
    writeFileSync(file, text);
    console.log(`recorded ${spec.id}: ${graph.files.length} files, ${graph.edges.length} edges`);
  }
}
if (stale > 0) process.exit(1);
