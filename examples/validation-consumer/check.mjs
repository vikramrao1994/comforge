// A programmatic consumer of @comforge/validation: validates this repository with both policies
// and prints one summary line per engine. Plain JavaScript, so any supported runtime runs it.
import { readFileSync } from "node:fs";
import {
  exitStatus,
  openRepository,
  parseArchitecturePolicy,
  parseHygienePolicy,
  runArchitecture,
  runHygiene,
} from "@comforge/validation";

const repo = openRepository(process.cwd());
const read = (name) => readFileSync(`.comforge/${name}.json`, "utf8");
const architecture = await runArchitecture({
  repo,
  loaded: parseArchitecturePolicy(read("architecture"), ".comforge/architecture.json"),
  mode: "validate",
});
const hygiene = await runHygiene({ repo, loaded: parseHygienePolicy(read("hygiene"), ".comforge/hygiene.json"), mode: "validate" });
for (const report of [architecture, hygiene]) {
  const coverage = (report.coverage ?? []).map((c) => `${c.analyzer}=${c.status}`).join(",");
  const findings = report.findings.map((f) => `${f.rule}@${f.path}`).join(",");
  console.log(`${report.engine}: ${report.outcome} errors=${report.summary.errors} warnings=${report.summary.warnings} coverage=${coverage} findings=${findings}`);
}
process.exitCode = Math.max(exitStatus(architecture), exitStatus(hygiene));
