// The integration code: what you put in your own tool, pre-commit hook or CI step. It reads the
// repository and never changes a file.
// #region check
import {
  exitStatus,
  openRepository,
  parseArchitecturePolicy,
  type Report,
  runArchitecture,
} from "@comforge/validation";

/** Validate the whole working tree at `root` against `policyText` (comforge.architecture.json). */
export async function checkArchitecture(root: string, policyText: string): Promise<Report> {
  const loaded = parseArchitecturePolicy(policyText, "comforge.architecture.json");
  return runArchitecture({ repo: openRepository(root), loaded, mode: "validate" });
}

/** One line per error: `<rule id> <path>:<line> <remediation>`. */
export function errors(report: Report): string[] {
  return report.findings
    .filter((f) => f.severity === "error")
    .map((f) => `${f.rule} ${f.path}:${f.line} ${f.remediation ?? f.message}`);
}

export { exitStatus }; // 0 pass, 1 fail, 4 incomplete (an analyzer could not load or parse)
// #endregion check
