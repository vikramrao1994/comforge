// The adoption regression, sanitized: one summary line per policy, through the SDK.
import { readFileSync } from "node:fs";
import { exitStatus, openRepository, parseArchitecturePolicy, runArchitecture } from "@comforge/validation";

const repo = openRepository(process.cwd());
for (const name of ["comforge.architecture.json", "comforge.architecture.unconfigured.json"]) {
  const report = await runArchitecture({
    repo,
    loaded: parseArchitecturePolicy(readFileSync(name, "utf8"), name),
    mode: "validate",
  });
  const findings = report.findings.map((f) => `${f.rule}@${f.path}:${f.line}`).join(",");
  const coverage = (report.coverage ?? []).map((c) => `${c.analyzer}=${c.status}`).join(",");
  console.log(`${name}: ${report.outcome} exit=${exitStatus(report)} coverage=${coverage} findings=${findings}`);
}
