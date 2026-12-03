/** The security engine's public API, re-exported by the package entry. */
export {
  BASELINE_SCHEMA,
  type Baseline,
  type BaselineEntry,
  BaselineError,
  parseBaseline,
  proposeBaseline,
} from "./baseline.ts";
export { CATALOG, type CodeExplanation, explain, type TypeExplanation } from "./catalog.ts";
export {
  type Binding,
  type Confidence,
  type FindingStatus,
  findingId,
  renderSecurityReport,
  SECURITY_EXIT,
  SECURITY_REPORT_SCHEMA,
  type SecurityCoverage,
  type SecurityFinding,
  type SecurityMode,
  type SecurityOutcome,
  type SecurityReport,
  securityExitStatus,
} from "./contracts.ts";
export { runSecurity, SecurityInputError, type SecurityRunOptions } from "./engine.ts";
export {
  DEFAULT_BASELINE_PATH,
  DEFAULT_BROAD_PERMISSIONS,
  DEFAULT_SECURITY_POLICY_PATH,
  type LoadedSecurityPolicy,
  parseSecurityPolicy,
  SCANNER_NAMES,
  SECURITY_POLICY_SCHEMA,
  type SecurityPolicy,
  SecurityPolicySchema,
  type SecurityRule,
} from "./policy.ts";
export { detectSecrets, redactText, SECRET_KINDS } from "./redact.ts";
export { parseSarif, SarifError } from "./sarif.ts";
export {
  ADAPTERS,
  defaultProcessRunner,
  type ProcessRunner,
  resolveBinary,
  SCANNER_CONFIG_FILES,
  type ScannerHost,
} from "./scanners.ts";
