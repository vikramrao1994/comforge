// The integration code: what you put in your own tool or CI step. It reads Git only and writes
// nothing to the repository.
// #region check
import {
  openRepository,
  runSecurity,
  type SecurityReport,
  securityExitStatus,
} from "@comforge/validation";

/** Judge the commits between `base` and `HEAD` against the policy committed at `base`. */
export async function checkChange(root: string, base: string): Promise<SecurityReport> {
  return runSecurity({
    repo: openRepository(root),
    mode: "check",
    base, // the trusted revision: its policy applies, never the change's own copy
    head: "HEAD",
    requireTrustedPolicy: true, // no policy at the base → `incomplete`, not a silent pass
    scanners: false, // built-in rules only; gitleaks, zizmor and osv-scanner are opt-in
  });
}

/** One line per blocking finding: `<rule id>/<code> <path>`. */
export function blocking(report: SecurityReport): string[] {
  return report.findings.filter((f) => f.blocking).map((f) => `${f.rule}/${f.code} ${f.path}`);
}

export const exitStatus = securityExitStatus; // 0 pass, 1 fail, 4 incomplete
// #endregion check
